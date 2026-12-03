// The isolation harness (W05-3 AC6, account §7.4): cross-user access attempts against every
// repository method in `isolationRegistry`. Q3(a): the fixture table lives in test_fixture and is
// created here, never by a migration. W06/W07 add their repository methods to the registry.
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { withUserTx, type UserTx } from '@kizuna/kernel/db';
import type pg from 'pg';
import { APP_ROLE } from '../src/index.js';
import type { TestDatabase } from './harness.js';

export type RepoMethod<S> = (tx: UserTx, seeded: S) => Promise<unknown>;
export type Setup<S> = (tx: UserTx) => Promise<S>;

export interface IsolationEntry<S = unknown> {
  /** Unique, e.g. `fixture.note.getById`. */
  name: string;
  /** Seeds rows as the owning user (runs in that user's `withUserTx`). */
  setup: Setup<S>;
  /** The repository method under test, called as another user with what `setup` returned. */
  method: RepoMethod<S>;
}

/** Creates `test_fixture.note` with `kernel.enable_user_rls` and DML grants for the app role. */
export async function createFixtureTable(db: TestDatabase): Promise<void> {
  await db.pool.query('CREATE SCHEMA IF NOT EXISTS test_fixture');
  await db.pool.query(
    `CREATE TABLE IF NOT EXISTS test_fixture.note (
       id uuid PRIMARY KEY DEFAULT kernel.uuid_v7(),
       user_id uuid NOT NULL,
       body text NOT NULL
     )`,
  );
  await db.pool.query(`SELECT kernel.enable_user_rls('test_fixture.note'::regclass)`);
  await db.pool.query(`GRANT USAGE ON SCHEMA test_fixture TO ${APP_ROLE}`);
  await db.pool.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON test_fixture.note TO ${APP_ROLE}`);
}

/** A fixture repository written the way W06/W07 repositories will be: every method takes UserTx. */
export const noteRepo = {
  async create(tx: UserTx, body: string): Promise<{ id: string }> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO test_fixture.note (user_id, body)
       VALUES (current_setting('app.user_id')::uuid, $1) RETURNING id`,
      [body],
    );
    return { id: rows[0]!.id };
  },
  async getById(tx: UserTx, id: string) {
    return (await tx.query('SELECT * FROM test_fixture.note WHERE id = $1', [id])).rows[0];
  },
  async list(tx: UserTx) {
    return (await tx.query('SELECT * FROM test_fixture.note ORDER BY id')).rows;
  },
  async rename(tx: UserTx, id: string, body: string) {
    return (
      await tx.query('UPDATE test_fixture.note SET body = $2 WHERE id = $1 RETURNING *', [id, body])
    ).rows;
  },
  async remove(tx: UserTx, id: string) {
    return (await tx.query('DELETE FROM test_fixture.note WHERE id = $1 RETURNING *', [id])).rows;
  },
};

const entry = <S>(e: IsolationEntry<S>): IsolationEntry => e as unknown as IsolationEntry;
const seedNote: Setup<{ id: string }> = (tx) => noteRepo.create(tx, 'secret');

/** Every repository method over user-owned data. Add new methods here (W06 identity, W07 memory). */
export const isolationRegistry: readonly IsolationEntry[] = [
  entry({
    name: 'fixture.note.getById',
    setup: seedNote,
    method: (tx, s) => noteRepo.getById(tx, s.id),
  }),
  entry({ name: 'fixture.note.list', setup: seedNote, method: (tx) => noteRepo.list(tx) }),
  entry({
    name: 'fixture.note.rename',
    setup: seedNote,
    method: (tx, s) => noteRepo.rename(tx, s.id, 'renamed'),
  }),
  entry({
    name: 'fixture.note.remove',
    setup: seedNote,
    method: (tx, s) => noteRepo.remove(tx, s.id),
  }),
];

/** One RLS-enabled table with a user_id column, as `schema.table` identifiers. */
interface UserTable {
  schema: string;
  table: string;
}

async function userTables(pool: pg.Pool): Promise<UserTable[]> {
  const { rows } = await pool.query<UserTable>(
    `SELECT n.nspname AS schema, c.relname AS "table"
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'user_id' AND NOT a.attisdropped
      WHERE c.relkind IN ('r', 'p') AND c.relrowsecurity
      ORDER BY 1, 2`,
  );
  return rows;
}

/** Every row of `userId` across user-owned tables, read as the owner (RLS bypassed), as JSON. */
async function snapshot(pool: pg.Pool, tables: UserTable[], userId: string) {
  const out: Record<string, string[]> = {};
  for (const t of tables) {
    const { rows: q } = await pool.query<{ sql: string }>(
      `SELECT format('SELECT row_to_json(t)::text AS j FROM %I.%I t WHERE user_id = $1 ORDER BY 1', $1::text, $2::text) AS sql`,
      [t.schema, t.table],
    );
    const { rows } = await pool.query<{ j: string }>(q[0]!.sql, [userId]);
    out[`${t.schema}.${t.table}`] = rows.map((r) => r.j);
  }
  return out;
}

/** Strings reachable from a method's result (a pg Result contributes only its rows). */
function strings(value: unknown, seen = new Set<unknown>(), out = new Set<string>()): Set<string> {
  if (typeof value === 'string') out.add(value);
  else if (value instanceof Date || value === null || typeof value !== 'object') return out;
  else if (!seen.has(value)) {
    seen.add(value);
    const v = value as Record<string, unknown>;
    const items =
      Array.isArray(v.rows) && typeof v.command === 'string' ? [v.rows] : Object.values(v);
    for (const item of items) strings(item, seen, out);
  }
  return out;
}

const appPools = new WeakMap<TestDatabase, pg.Pool>();
function appPool(db: TestDatabase): pg.Pool {
  let pool = appPools.get(db);
  if (!pool || pool.ended) {
    pool = db.createAppPool({ max: 2 });
    appPools.set(db, pool);
  }
  return pool;
}

/**
 * Seeds data as a fresh user A (`setup`), calls `repoMethod` as a fresh user B, and throws if any
 * of A's rows (in any RLS-enabled table) was returned, changed or deleted, or if A gained rows.
 */
export async function assertIsolated<S>(
  repoMethod: RepoMethod<S>,
  setup: Setup<S>,
  db: TestDatabase,
): Promise<void> {
  const app = appPool(db);
  const userA = randomUUID();
  const userB = randomUUID();
  const seeded = await withUserTx(app, { userId: userA }, setup);
  const tables = await userTables(db.pool);
  const before = await snapshot(db.pool, tables, userA);
  const aIds = new Set<string>([userA]);
  for (const rows of Object.values(before)) {
    for (const j of rows) {
      const row = JSON.parse(j) as Record<string, unknown>;
      if (typeof row.id === 'string') aIds.add(row.id);
    }
  }
  if (aIds.size === 1) throw new Error('assertIsolated: setup seeded no rows for user A');

  const result = await withUserTx(app, { userId: userB }, (tx) => repoMethod(tx, seeded));

  const leaked = [...strings(result)].filter((s) => aIds.has(s));
  if (leaked.length > 0) {
    throw new Error(`isolation breach: user B received user A data (${leaked.join(', ')})`);
  }
  const after = await snapshot(db.pool, tables, userA);
  if (!isDeepStrictEqual(before, after)) {
    throw new Error(
      `isolation breach: user A rows changed, deleted or added while acting as user B\n` +
        `before: ${JSON.stringify(before)}\nafter: ${JSON.stringify(after)}`,
    );
  }
}
