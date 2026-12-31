// W09-1 AC3: the learner's own answer times, and migration 0014 that stores the input of an answer.
import { randomUUID } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withUserTx, type UserTx } from '@kizuna/kernel/db';
import { getAnswerSpeeds, reviewEventRepo, type AnswerSpeed } from '@kizuna/memory';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrationsFolder } from '../src/index.js';
import { skipReason, startTestDatabase, type TestDatabase } from './harness.js';

const reason = skipReason();
if (reason) console.warn(`[persistence] skipping answer speeds test: ${reason}`);

const T0 = new Date('2026-12-10T09:00:00.000Z');
type Mode = AnswerSpeed['mode'];
type Latency = number | null;
const times = (n: number, ms: Latency) => Array<Latency>(n).fill(ms);

describe.skipIf(reason !== undefined)('answer speeds (W09-1)', () => {
  let db: TestDatabase;
  let app: pg.Pool;
  const as = <T>(userId: string, fn: (tx: UserTx) => Promise<T>) => withUserTx(app, { userId }, fn);

  /** Stores answers, the newest first: the i-th one was given `from + i` minutes before T0. */
  const answered = (
    userId: string,
    exerciseType: string,
    mode: Mode,
    latencies: readonly Latency[],
    from = 0,
  ) =>
    db.pool.query(
      `INSERT INTO memory.review_event
         (id, received_at, user_id, trace_id, session_id, occurred_at, exercise_type, mode,
          exercise_spec_hash, correct, grade, latency_ms, counts_for_scheduling,
          engine_version_set_id, idempotency_key)
       SELECT gen_random_uuid(), $2, $1, gen_random_uuid(), gen_random_uuid(),
              $2::timestamptz - ($6 + i) * interval '1 minute', $3, $4, '\\x01', true, 'good', ms,
              $4 = 'typed', gen_random_uuid(), gen_random_uuid()::text
         FROM unnest($5::int[]) WITH ORDINALITY AS l(ms, i)`,
      [userId, T0, exerciseType, mode, latencies, from],
    );
  const byKind = (a: AnswerSpeed, b: AnswerSpeed) =>
    a.exerciseType + a.mode < b.exerciseType + b.mode ? -1 : 1;

  beforeAll(async () => {
    db = await startTestDatabase();
    app = db.createAppPool({ max: 2 });
  });
  afterAll(async () => {
    await db?.stop();
  });

  it('one median per exercise type and input, from 20 usable answers on, in one query', async () => {
    const u = randomUUID();
    await answered(u, 'E1', 'typed', [
      ...times(5, null),
      ...times(5, 60_001),
      ...times(10, 5000),
      ...times(10, 8000),
    ]);
    // 60 seconds still count: without that answer there would be 19.
    await answered(u, 'E1', 'mc', [60_000, ...times(19, 3000)]);
    await answered(u, 'E5', 'typed', [...times(19, 4000), null, 60_001]);
    const { speeds, sent } = await as(u, async (tx) => {
      const sent: { text: string; values: readonly unknown[] }[] = [];
      const recording = {
        query: (text: string, values: readonly unknown[] = []) => {
          sent.push({ text, values });
          return tx.query(text, values);
        },
      } as unknown as UserTx;
      return { speeds: await getAnswerSpeeds(recording), sent };
    });
    expect([...speeds].sort(byKind)).toEqual([
      { exerciseType: 'E1', mode: 'mc', seconds: 3 },
      { exerciseType: 'E1', mode: 'typed', seconds: 6.5 },
    ]);
    expect(sent).toHaveLength(1);

    // It can use the index on user and time.
    const plan = await as(u, async (tx) => {
      await tx.query('SET LOCAL enable_seqscan = off');
      const { rows } = await tx.query<{ 'QUERY PLAN': string }>(
        `EXPLAIN ${sent[0]!.text}`,
        sent[0]!.values,
      );
      return rows.map((r) => r['QUERY PLAN']).join('\n');
    });
    expect(plan).toMatch(/Index.* Scan.* using \S*user_id_occurred_at_idx/);
    expect(plan).not.toMatch(/drills/);
  });

  it('takes the last 100 of a kind, and looks at the last 2,000 answers', async () => {
    const u = randomUUID();
    // Stored first, but given last.
    await answered(u, 'E1', 'typed', [...times(100, 4000), ...times(101, 9000)]);
    expect(await as(u, getAnswerSpeeds)).toEqual([
      { exerciseType: 'E1', mode: 'typed', seconds: 4 },
    ]);

    const v = randomUUID();
    await answered(v, 'E1', 'typed', times(1980, 4000));
    await answered(v, 'E4', 'typed', times(21, 9000), 1980);
    expect((await as(v, getAnswerSpeeds)).map((s) => s.exerciseType).sort()).toEqual(['E1', 'E4']);
    // One more recent answer, and only 19 of the others are left among the 2,000.
    await answered(v, 'E1', 'mc', [1000], -10);
    expect((await as(v, getAnswerSpeeds)).map((s) => s.exerciseType)).toEqual(['E1']);
  });

  it('recentLatencies: newest first; unusable answers fill the scan, not the kind', async () => {
    const u = randomUUID();
    await answered(u, 'E1', 'typed', [1000, null, 2000, 3000, 4000]);
    const recent = (perKind: number, scan: number) =>
      as(u, (tx) => reviewEventRepo.recentLatencies(tx, { maxMs: 60_000, perKind, scan }));
    const kind = { exerciseType: 'E1', mode: 'typed' };
    expect(await recent(10, 4)).toEqual([{ ...kind, latenciesMs: [1000, 2000, 3000] }]);
    expect(await recent(2, 5)).toEqual([{ ...kind, latenciesMs: [1000, 2000] }]);
  });
});

describe.skipIf(reason !== undefined)('migration 0014 review_event_mode (W09-1 AC3)', () => {
  let container: StartedPostgreSqlContainer;
  let pool: pg.Pool;
  let tmp: string;
  const [TYPED, CHOICE] = [randomUUID(), randomUUID()];

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start();
    pool = new pg.Pool({ connectionString: container.getConnectionUri() });
    tmp = mkdtempSync(join(tmpdir(), 'kizuna-mig-'));
    cpSync(migrationsFolder, tmp, { recursive: true });
    const journalPath = join(tmp, 'meta', '_journal.json');
    const full = readFileSync(journalPath, 'utf8');
    const journal = JSON.parse(full) as { entries: { tag: string }[] };
    const cut = journal.entries.findIndex((e) => e.tag === '0014_review_event_mode');
    if (cut < 0) throw new Error('0014_review_event_mode is not in the journal');
    writeFileSync(
      journalPath,
      JSON.stringify({ ...journal, entries: journal.entries.slice(0, cut) }),
    );
    await migrate(drizzle(pool), { migrationsFolder: tmp });
    // One row in a month's partition, one in the default partition.
    for (const [id, receivedAt, counts] of [
      [TYPED, 'now', true],
      [CHOICE, '2001-01-01T00:00:00Z', false],
    ] as const) {
      await pool.query(
        `INSERT INTO memory.review_event
           (id, received_at, user_id, trace_id, session_id, occurred_at, exercise_type,
            exercise_spec_hash, correct, grade, counts_for_scheduling, engine_version_set_id,
            idempotency_key)
         VALUES ($1, $2, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), $2, 'E1', '\\x01',
                 true, 'good', $3, gen_random_uuid(), 'k')`,
        [id, receivedAt, counts],
      );
    }

    // The hosted database's owner is no superuser, and RLS is forced: it sees none of the rows.
    // Only 0014 runs as this role; the journal ends there, whatever comes later.
    await pool.query(`
      CREATE ROLE table_owner LOGIN PASSWORD 'test' NOSUPERUSER NOBYPASSRLS;
      GRANT CREATE ON DATABASE ${container.getDatabase()} TO table_owner;
      GRANT USAGE, CREATE ON SCHEMA memory, drizzle TO table_owner;
      GRANT USAGE ON SCHEMA kernel TO table_owner;
      GRANT ALL ON ALL TABLES IN SCHEMA drizzle TO table_owner;
      GRANT ALL ON ALL SEQUENCES IN SCHEMA drizzle TO table_owner;
      DO $$
      DECLARE t regclass;
      BEGIN
        FOR t IN SELECT oid FROM pg_class
                  WHERE relnamespace = 'memory'::regnamespace AND relkind IN ('r', 'p')
        LOOP EXECUTE format('ALTER TABLE %s OWNER TO table_owner', t); END LOOP;
      END $$;`);
    writeFileSync(
      journalPath,
      JSON.stringify({ ...journal, entries: journal.entries.slice(0, cut + 1) }),
    );
    const uri = new URL(container.getConnectionUri());
    uri.username = 'table_owner';
    uri.password = 'test';
    const owner = new pg.Pool({ connectionString: uri.toString() });
    try {
      expect((await owner.query('SELECT 1 FROM memory.review_event')).rows).toEqual([]);
      await migrate(drizzle(owner), { migrationsFolder: tmp });
    } finally {
      await owner.end();
    }
  }, 180_000);
  afterAll(async () => {
    await pool?.end();
    await container?.stop();
    if (tmp) rmSync(tmp, { recursive: true, force: true });
  });

  it('fills the old rows from counts_for_scheduling, also as an owner under RLS', async () => {
    const { rows } = await pool.query<{ id: string; mode: string }>(
      'SELECT id, mode FROM memory.review_event',
    );
    expect(new Map(rows.map((r) => [r.id, r.mode]))).toEqual(
      new Map([
        [TYPED, 'typed'],
        [CHOICE, 'mc'],
      ]),
    );
  });

  it('must be named by every writer: not null and no default', async () => {
    const { rows } = await pool.query(
      `SELECT is_nullable, column_default FROM information_schema.columns
        WHERE table_schema = 'memory' AND table_name = 'review_event' AND column_name = 'mode'`,
    );
    expect(rows).toEqual([{ is_nullable: 'NO', column_default: null }]);
  });
});
