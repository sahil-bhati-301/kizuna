// W06-1 AC1 (cheap checks): migration 0008_identity_*, identity tables, RLS on user_settings and
// the roles of Q2a. Spec: account.md §7.4 (RLS on user-owned tables), §7.5 (identity schema).
// Q1a: Better Auth's user model is identity.user; session, account and verification live in
// identity. Q2a: a `kizuna_auth` login role with DML only on identity.session, identity.account,
// identity.verification and SELECT/INSERT/UPDATE on identity.user; no RLS on those four tables,
// no access to other schemas. user_settings keeps RLS under kizuna_app.
//
// Expected new API: `AUTH_ROLE` ('kizuna_auth') and `setAuthRolePassword(pool, password)` from
// `@kizuna/persistence` (src/index.ts), like APP_ROLE / setAppRolePassword.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { withUserTx } from '@kizuna/kernel/db';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as persistence from '../src/index.js';
import { APP_ROLE, migrationsFolder } from '../src/index.js';
import { skipReason, startTestDatabase, type TestDatabase } from './harness.js';

const AUTH = 'kizuna_auth';
const AUTH_TABLES = ['identity.session', 'identity.account', 'identity.verification'] as const;
const A = '0190a000-0000-7000-8000-0000000000a1';
const B = '0190a000-0000-7000-8000-0000000000b1';

describe('identity migration files (W06-1 AC1)', () => {
  it('adds one 0008_identity_* migration after 0007 in the journal', () => {
    const files = readdirSync(migrationsFolder).filter((f) => /^0008_identity_.*\.sql$/.test(f));
    expect(files).toHaveLength(1);
    const journal = JSON.parse(
      readFileSync(join(migrationsFolder, 'meta', '_journal.json'), 'utf8'),
    ) as { entries: { idx: number; tag: string }[] };
    const tags = journal.entries.map((e) => e.tag);
    expect(tags.indexOf(files[0]!.replace(/\.sql$/, ''))).toBe(
      tags.indexOf('0007_kernel_job_queue') + 1,
    );
  });

  it('exports AUTH_ROLE and setAuthRolePassword', () => {
    expect((persistence as Record<string, unknown>).AUTH_ROLE).toBe(AUTH);
    expect(typeof (persistence as Record<string, unknown>).setAuthRolePassword).toBe('function');
  });
});

const reason = skipReason();
if (reason) console.warn(`[persistence] skipping identity schema test: ${reason}`);

describe.skipIf(reason !== undefined)('identity schema (W06-1 AC1, Testcontainers)', () => {
  let db: TestDatabase;
  let app: pg.Pool;

  const q = async <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    (await db.pool.query<T>(sql, values)).rows;
  const priv = async (role: string, table: string, p: string) =>
    (await q<{ ok: boolean }>('SELECT has_table_privilege($1, $2, $3) AS ok', [role, table, p]))[0]!
      .ok;

  /** Inserts a user as owner, filling any further NOT NULL column without a default by type. */
  async function insertUser(id: string, email: string): Promise<void> {
    const cols = await q<{ column_name: string; data_type: string }>(
      `SELECT column_name, data_type FROM information_schema.columns
        WHERE table_schema = 'identity' AND table_name = 'user'
          AND is_nullable = 'NO' AND column_default IS NULL
          AND column_name NOT IN ('id', 'email', 'timezone', 'day_start_hour')`,
    );
    const filler = (t: string): unknown =>
      t === 'boolean' ? false : t.startsWith('timestamp') ? new Date() : t === 'integer' ? 0 : 'x';
    const names = ['id', 'email', 'timezone', 'day_start_hour', ...cols.map((c) => c.column_name)];
    const values = [id, email, 'UTC', 4, ...cols.map((c) => filler(c.data_type))];
    await db.pool.query(
      `INSERT INTO identity."user" (${names.map((n) => `"${n}"`).join(', ')})
       VALUES (${values.map((_, i) => `$${i + 1}`).join(', ')})`,
      values,
    );
  }

  beforeAll(async () => {
    db = await startTestDatabase();
    app = db.createAppPool({ max: 2 });
  });
  afterAll(async () => {
    await db?.stop();
  });

  it('creates identity.user with the spec columns and a unique email', async () => {
    const cols = (
      await q<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns
          WHERE table_schema = 'identity' AND table_name = 'user'`,
      )
    ).map((r) => r.column_name);
    for (const c of [
      'id',
      'email',
      'display_name',
      'locale',
      'timezone',
      'day_start_hour',
      'created_at',
      'deleted_at',
    ]) {
      expect(cols, c).toContain(c);
    }
    const unique = await q(
      `SELECT 1 FROM pg_index i
         JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
        WHERE i.indrelid = 'identity."user"'::regclass AND i.indisunique
          AND i.indnatts = 1 AND a.attname = 'email'`,
    );
    expect(unique.length).toBeGreaterThan(0);
  });

  it('creates identity.user_settings with the spec columns', async () => {
    const cols = (
      await q<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns
          WHERE table_schema = 'identity' AND table_name = 'user_settings'`,
      )
    ).map((r) => r.column_name);
    for (const c of [
      'user_id',
      'daily_goal_minutes',
      'desired_retention',
      'new_per_day_max',
      'track',
      'reminders',
      'ui',
      'experiments_opt_out',
    ]) {
      expect(cols, c).toContain(c);
    }
  });

  it('places the Better Auth tables in identity (Q1a)', async () => {
    for (const t of AUTH_TABLES) {
      const rows = await q<{ r: string | null }>('SELECT to_regclass($1)::text AS r', [t]);
      expect(rows[0]!.r, t).not.toBeNull();
    }
  });

  it('enables and forces RLS on user_settings with the user_isolation policy', async () => {
    const rows = await q<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      `SELECT relrowsecurity, relforcerowsecurity FROM pg_class
        WHERE oid = 'identity.user_settings'::regclass`,
    );
    expect(rows[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
    const pol = await q(
      `SELECT 1 FROM pg_policies
        WHERE schemaname = 'identity' AND tablename = 'user_settings' AND policyname = 'user_isolation'`,
    );
    expect(pol).toHaveLength(1);
  });

  it('grants kizuna_app DML on user_settings and nothing on the auth tables (Q2a)', async () => {
    for (const p of ['SELECT', 'INSERT', 'UPDATE']) {
      expect(await priv(APP_ROLE, 'identity.user_settings', p), p).toBe(true);
    }
    for (const t of AUTH_TABLES) {
      for (const p of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
        expect(await priv(APP_ROLE, t, p), `${t} ${p}`).toBe(false);
      }
    }
  });

  it('creates kizuna_auth: login, no superuser, no BYPASSRLS (Q2a)', async () => {
    const rows = await q<{ rolcanlogin: boolean; rolsuper: boolean; rolbypassrls: boolean }>(
      'SELECT rolcanlogin, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = $1',
      [AUTH],
    );
    expect(rows).toEqual([{ rolcanlogin: true, rolsuper: false, rolbypassrls: false }]);
  });

  it('gives kizuna_auth DML on session/account/verification and SELECT/INSERT/UPDATE on user only', async () => {
    for (const t of AUTH_TABLES) {
      for (const p of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
        expect(await priv(AUTH, t, p), `${t} ${p}`).toBe(true);
      }
    }
    for (const p of ['SELECT', 'INSERT', 'UPDATE']) {
      expect(await priv(AUTH, 'identity.user', p), p).toBe(true);
    }
    expect(await priv(AUTH, 'identity.user', 'DELETE')).toBe(false);
  });

  // Q5a (answered after this file was written): kizuna_auth gets USAGE on kernel for one right,
  // INSERT on kernel.outbox, so sign-up writes UserRegistered in its transaction.
  it('leaves kizuna_auth without access to other schemas (Q2a, Q5a)', async () => {
    for (const s of ['content', 'pgboss']) {
      const rows = await q<{ ok: boolean }>(`SELECT has_schema_privilege($1, $2, 'USAGE') AS ok`, [
        AUTH,
        s,
      ]);
      expect(rows[0]!.ok, s).toBe(false);
    }
    expect(await priv(AUTH, 'kernel.outbox', 'SELECT')).toBe(false);
    expect(await priv(AUTH, 'kernel.outbox', 'INSERT')).toBe(true);
    for (const t of ['kernel.processed_event', 'kernel.audit_log', 'kernel.engine_version_set']) {
      for (const p of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
        expect(await priv(AUTH, t, p), `${t} ${p}`).toBe(false);
      }
    }
  });

  it('keeps the four auth tables free of RLS (Q2a)', async () => {
    for (const t of [...AUTH_TABLES, 'identity.user']) {
      const rows = await q<{ relrowsecurity: boolean }>(
        'SELECT relrowsecurity FROM pg_class WHERE oid = $1::regclass',
        [t],
      );
      expect(rows[0]!.relrowsecurity, t).toBe(false);
    }
  });

  it('isolates user_settings rows per user under kizuna_app', async () => {
    for (const [id, email] of [
      [A, 'rls-a@example.test'],
      [B, 'rls-b@example.test'],
    ] as const) {
      await insertUser(id, email);
      await withUserTx(app, { userId: id }, (tx) =>
        tx.query('INSERT INTO identity.user_settings (user_id) VALUES ($1)', [id]),
      );
    }
    const seenByA = await withUserTx(
      app,
      { userId: A },
      async (tx) =>
        (await tx.query<{ user_id: string }>('SELECT user_id FROM identity.user_settings')).rows,
    );
    expect(seenByA.map((r) => r.user_id)).toEqual([A]);
    const updated = await withUserTx(
      app,
      { userId: A },
      async (tx) =>
        (
          await tx.query(
            `UPDATE identity.user_settings SET track = 'jlpt' WHERE user_id = $1 RETURNING user_id`,
            [B],
          )
        ).rowCount,
    );
    expect(updated).toBe(0);
    await expect(
      withUserTx(app, { userId: A }, (tx) =>
        tx.query('INSERT INTO identity.user_settings (user_id) VALUES ($1)', [B]),
      ),
    ).rejects.toThrow();
    const anon = await app.query('SELECT count(*)::int AS n FROM identity.user_settings');
    expect(anon.rows[0].n).toBe(0);
  });
});
