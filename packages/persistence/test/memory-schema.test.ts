// W07-1: the memory schema, its partitions, grants and RLS, the repositories' behaviour and
// getOrCreateEngineVersionSet. Spec: memory.md §4.7, §7.5. Isolation is in isolation.ts.
import { randomUUID } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { getOrCreateEngineVersionSet, withUserTx, type UserTx } from '@kizuna/kernel/db';
import {
  exposureRepo,
  reviewEventRepo,
  reviewIdempotencyRepo,
  traceRepo,
  type ReviewEventRecord,
  type TraceRecord,
} from '@kizuna/memory';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrationsFolder } from '../src/index.js';
import { skipReason, startTestDatabase, type TestDatabase } from './harness.js';

const TABLES = [
  'memory_trace',
  'review_event',
  'review_idempotency',
  'exposure_event',
  'scheduler_params',
] as const;
const APPEND_ONLY = ['review_event', 'review_idempotency', 'exposure_event'] as const;

const at = new Date('2026-12-10T08:00:00.123Z');

const trace = (over: Partial<TraceRecord> = {}): TraceRecord => ({
  id: randomUUID(),
  itemType: 'kanji',
  itemId: randomUUID(),
  facet: 'meaning',
  state: 'learning',
  stability: null,
  difficulty: null,
  lastReviewAt: null,
  dueAt: at,
  reps: 0,
  lapses: 0,
  nEff: 0,
  nEffAt: null,
  priorP: null,
  learningStep: 'mc',
  cameBack: false,
  source: 'lesson',
  initialState: { state: 'learning' },
  schedulerVersion: 'v1',
  createdAt: at,
  replayedAt: null,
  updatedAt: at,
  ...over,
});

const event = (over: Partial<ReviewEventRecord> = {}): ReviewEventRecord => ({
  id: randomUUID(),
  receivedAt: at,
  traceId: randomUUID(),
  sessionId: randomUUID(),
  occurredAt: at,
  exerciseType: 'E1',
  mode: 'typed',
  exerciseSpecHash: new Uint8Array([0, 255, 7]),
  responseRaw: 'sea',
  responseNorm: 'sea',
  correct: true,
  grade: 'good',
  latencyMs: 1200,
  hints: 0,
  errorClasses: ['R_ALT_VALID'],
  confusedWith: [{ item: 'x' }],
  countsForScheduling: true,
  preS: null,
  preD: null,
  preR: null,
  postS: 2.5,
  postD: 5,
  engineVersionSetId: randomUUID(),
  experimentArm: null,
  idempotencyKey: randomUUID(),
  ...over,
});

const reason = skipReason();
if (reason) console.warn(`[persistence] skipping memory schema test: ${reason}`);

describe('memory migration file (W07-1 AC1)', () => {
  it('is exactly one memory_* migration', () => {
    const files = readdirSync(migrationsFolder).filter((f) => /^\d{4}_memory_.*\.sql$/.test(f));
    expect(files).toEqual(['0011_memory_schema.sql']);
  });
});

describe.skipIf(reason !== undefined)('memory schema (W07-1, Testcontainers)', () => {
  let db: TestDatabase;
  let app: pg.Pool;
  let worker: pg.Pool;

  const q = async <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    (await db.pool.query<T>(sql, values)).rows;
  const as = <T>(userId: string, fn: (tx: UserTx) => Promise<T>) => withUserTx(app, { userId }, fn);
  const partitions = async () =>
    (
      await q<{ name: string }>(
        `SELECT c.relname AS name FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
          WHERE i.inhparent = 'memory.review_event'::regclass ORDER BY 1`,
      )
    ).map((r) => r.name);
  const partitionOf = async (id: string) =>
    (
      await q<{ p: string }>(
        'SELECT tableoid::regclass::text AS p FROM memory.review_event WHERE id = $1',
        [id],
      )
    )[0]!.p;
  const monthName = (d: Date) =>
    `review_event_y${d.getUTCFullYear()}m${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  /** First instant of the UTC month `n` months after the database's current one. */
  const monthStart = async (n: number) => {
    const now = (await q<{ now: Date }>('SELECT now() AS now'))[0]!.now;
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + n, 1));
  };

  beforeAll(async () => {
    db = await startTestDatabase();
    app = db.createAppPool({ max: 4 });
    worker = db.createWorkerPool({ max: 2 });
  });
  afterAll(async () => {
    await db?.stop();
  });

  describe('AC1: shape', () => {
    it('creates the five tables with the §7.5 columns and the Q1 additions', async () => {
      const cols = async (t: string) =>
        (
          await q<{ c: string }>(
            `SELECT column_name AS c FROM information_schema.columns
              WHERE table_schema = 'memory' AND table_name = $1 ORDER BY 1`,
            [t],
          )
        ).map((r) => r.c);
      const expected: Record<(typeof TABLES)[number], string> = {
        memory_trace: `id user_id item_type item_id facet state stability difficulty last_review_at
          due_at reps lapses n_eff prior_p source initial_state scheduler_version created_at
          replayed_at updated_at learning_step came_back n_eff_at`,
        review_event: `id received_at user_id trace_id session_id occurred_at exercise_type
          exercise_spec_hash response_raw response_norm correct grade latency_ms hints
          error_classes confused_with counts_for_scheduling pre_s pre_d pre_r post_s post_d
          engine_version_set_id experiment_arm idempotency_key mode`,
        review_idempotency: 'idempotency_key user_id review_event_id received_at',
        exposure_event: 'id user_id item_type item_id kind session_id occurred_at',
        scheduler_params: `id user_id facet_family version params n_reviews log_loss fitted_at
          active`,
      };
      for (const t of TABLES) {
        expect(await cols(t), t).toEqual(expected[t].split(/\s+/).sort());
      }
    });

    it('uses the required column types', async () => {
      const type = async (t: string, c: string) =>
        (
          await q<{ t: string }>(
            `SELECT udt_name AS t FROM information_schema.columns
              WHERE table_schema = 'memory' AND table_name = $1 AND column_name = $2`,
            [t, c],
          )
        )[0]!.t;
      for (const c of ['stability', 'difficulty', 'n_eff']) {
        expect(await type('memory_trace', c), c).toBe('float8');
      }
      for (const c of ['pre_s', 'pre_d', 'pre_r', 'post_s', 'post_d']) {
        expect(await type('review_event', c), c).toBe('float4');
      }
      expect(await type('review_event', 'engine_version_set_id')).toBe('uuid');
    });

    it('has the keys and indexes of §7.5 and no foreign key', async () => {
      const defs = (
        await q<{ d: string }>(
          `SELECT indexdef AS d FROM pg_indexes WHERE schemaname = 'memory'
             AND tablename = ANY($1)`,
          [[...TABLES]],
        )
      ).map((r) => r.d.replace(/^.* USING btree /, '') + (r.d.includes('UNIQUE') ? ' U' : ''));
      for (const d of [
        '(user_id, item_type, item_id, facet) U',
        '(user_id, due_at)',
        '(user_id, state)',
        '(id, received_at) U',
        '(user_id, occurred_at)',
        '(trace_id, occurred_at)',
        '(user_id, idempotency_key) U',
        '(received_at)',
      ]) {
        expect(defs, d).toContain(d);
      }
      const fks = await q(
        `SELECT 1 FROM pg_constraint WHERE contype = 'f'
           AND connamespace = 'memory'::regnamespace`,
      );
      expect(fks).toEqual([]);
    });

    it('refuses values outside the check constraints', async () => {
      const u = randomUUID();
      const bad = <K extends string>(over: Record<K, string>) =>
        expect(
          as(u, (tx) => traceRepo.insertNew(tx, trace(over as Partial<TraceRecord>))),
        ).rejects.toThrow(/check constraint/);
      await bad({ state: 'graduated' });
      await bad({ source: 'guess' });
      await bad({ facet: 'writing' });
      await bad({ itemType: 'radical' });
      await expect(
        as(u, (tx) => reviewEventRepo.insert(tx, event({ grade: 'hard' as 'good' }))),
      ).rejects.toThrow(/check constraint/);
      await expect(
        as(u, (tx) => reviewEventRepo.insert(tx, event({ mode: 'choice' as 'mc' }))),
      ).rejects.toThrow(/check constraint/);
      await expect(
        as(u, (tx) =>
          exposureRepo.insert(tx, {
            id: randomUUID(),
            itemType: 'kanji',
            itemId: 'x',
            kind: 'glance' as 'lookup',
            sessionId: null,
            occurredAt: at,
          }),
        ),
      ).rejects.toThrow(/check constraint/);
      await expect(
        as(randomUUID(), (tx) =>
          exposureRepo.insert(tx, {
            id: randomUUID(),
            itemType: 'radical' as 'kanji',
            itemId: 'x',
            kind: 'lesson',
            sessionId: null,
            occurredAt: at,
          }),
        ),
      ).rejects.toThrow(/check constraint/);
    });
  });

  describe('AC2: partitions', () => {
    it('has the current month, the next 24 and a default partition', async () => {
      const expected = ['review_event_default'];
      for (let n = 0; n <= 24; n++) expected.push(monthName(await monthStart(n)));
      expect(await partitions()).toEqual(expected.sort());
    });

    it('routes rows either side of a UTC month boundary', async () => {
      const boundary = await monthStart(2);
      const before = event({ receivedAt: new Date(boundary.getTime() - 1) });
      const after = event({ receivedAt: boundary });
      const u = randomUUID();
      await as(u, async (tx) => {
        await reviewEventRepo.insert(tx, before);
        await reviewEventRepo.insert(tx, after);
      });
      expect(await partitionOf(before.id)).toBe(`memory.${monthName(await monthStart(1))}`);
      expect(await partitionOf(after.id)).toBe(`memory.${monthName(boundary)}`);
    });

    it('takes a row outside every month into the default partition', async () => {
      const e = event({ receivedAt: new Date('2001-01-01T00:00:00Z') });
      await as(randomUUID(), (tx) => reviewEventRepo.insert(tx, e));
      expect(await partitionOf(e.id)).toBe('memory.review_event_default');
    });

    it('creates only missing months, with UTC bounds whatever the session time zone', async () => {
      const client = await db.pool.connect();
      try {
        await client.query(`SET TIME ZONE 'Pacific/Auckland'`);
        const create = async () =>
          (
            await client.query<{ n: number }>(
              `SELECT memory.ensure_review_event_partitions('2019-12-31T23:30:00Z', 1) AS n`,
            )
          ).rows[0]!.n;
        expect(await create()).toBe(2);
        expect(await create()).toBe(0);
        await client.query(`SET TIME ZONE 'UTC'`);
        const bound = await client.query<{ b: string }>(
          `SELECT pg_get_expr(relpartbound, oid) AS b FROM pg_class
            WHERE oid = 'memory.review_event_y2019m12'::regclass`,
        );
        expect(bound.rows[0]!.b).toBe(
          `FOR VALUES FROM ('2019-12-01 00:00:00+00') TO ('2020-01-01 00:00:00+00')`,
        );
      } finally {
        client.release(true);
      }
      expect(await partitions()).toContain('review_event_y2020m01');
    });

    it('skips older partitions for a received_at lower bound (EXPLAIN)', async () => {
      const since = await monthStart(3);
      const plan = await as(randomUUID(), async (tx) =>
        (
          await tx.query<{ 'QUERY PLAN': string }>(
            `EXPLAIN SELECT * FROM memory.review_event WHERE received_at >= '${since.toISOString()}'`,
          )
        ).rows
          .map((r) => r['QUERY PLAN'])
          .join('\n'),
      );
      expect(plan).toContain(monthName(since));
      for (let n = 0; n < 3; n++) expect(plan).not.toContain(monthName(await monthStart(n)));
    });
  });

  describe('AC3: RLS and privileges', () => {
    it('forces RLS on every table and partition of the schema', async () => {
      const off = await q(
        `SELECT relname FROM pg_class WHERE relnamespace = 'memory'::regnamespace
           AND relkind IN ('r', 'p') AND NOT (relrowsecurity AND relforcerowsecurity)`,
      );
      expect(off).toEqual([]);
    });

    // Raw SQL with no user_id filter, so only the policy can hide or refuse a row.
    it('lets the policies alone keep one learner out of another’s rows', async () => {
      const [a, b] = [randomUUID(), randomUUID()];
      const e = event();
      await as(a, async (tx) => {
        await traceRepo.insertNew(tx, trace());
        await reviewEventRepo.insert(tx, e);
        await reviewIdempotencyRepo.claim(tx, {
          idempotencyKey: e.idempotencyKey,
          reviewEventId: e.id,
          receivedAt: at,
        });
        await exposureRepo.insert(tx, {
          id: randomUUID(),
          itemType: 'kanji',
          itemId: 'x',
          kind: 'lesson',
          sessionId: null,
          occurredAt: at,
        });
      });
      for (const t of ['memory_trace', ...APPEND_ONLY]) {
        const count = (userId: string) =>
          as(userId, async (tx) => (await tx.query(`SELECT 1 FROM memory.${t}`)).rows.length);
        expect(await count(a), t).toBe(1);
        expect(await count(b), t).toBe(0);
        // A copy of A's row, written by B under A's user_id, with fresh keys where the table has them.
        const { rows } = await db.pool.query<{ r: Record<string, unknown> }>(
          `SELECT to_jsonb(x) AS r FROM memory.${t} x WHERE user_id = $1`,
          [a],
        );
        const forged = { ...rows[0]!.r, id: randomUUID(), idempotency_key: randomUUID() };
        await expect(
          as(b, (tx) =>
            tx.query(
              `INSERT INTO memory.${t} SELECT * FROM jsonb_populate_record(NULL::memory.${t}, $1)`,
              [JSON.stringify(forged)],
            ),
          ),
          t,
        ).rejects.toThrow(/row-level security/);
      }
      const touched = await as(
        b,
        async (tx) => (await tx.query('UPDATE memory.memory_trace SET reps = 9')).rowCount,
      );
      expect(touched).toBe(0);
    });

    it.each(['app', 'worker'] as const)('refuses the %s role what it may not do', async (role) => {
      const pool = role === 'app' ? app : worker;
      await q(`SELECT memory.ensure_review_event_partitions('2018-05-01T00:00:00Z', 0)`);
      expect(await partitions()).toContain('review_event_y2018m05');
      const refused = (sql: string) =>
        expect(
          withUserTx(pool, { userId: randomUUID() }, (tx) => tx.query(sql)),
          sql,
        ).rejects.toThrow(/permission denied/);
      await refused('DELETE FROM memory.memory_trace');
      for (const t of APPEND_ONLY) {
        await refused(`UPDATE memory.${t} SET user_id = user_id`);
        await refused(`DELETE FROM memory.${t}`);
        await refused(`TRUNCATE memory.${t}`);
      }
      await refused(
        `INSERT INTO memory.scheduler_params (facet_family, version, params, n_reviews, fitted_at)
         VALUES ('meaning', 'x', '{1}', 0, now())`,
      );
      await refused(`UPDATE memory.scheduler_params SET active = true`);
      await refused(`DELETE FROM memory.scheduler_params`);
      await refused(`SELECT memory.ensure_review_event_partitions(now(), 1)`);
      // Includes the month created above, after the migration.
      for (const p of await partitions()) {
        await refused(`SELECT * FROM memory.${p}`);
        await refused(`INSERT INTO memory.${p} SELECT * FROM memory.review_event`);
        await refused(`UPDATE memory.${p} SET user_id = user_id`);
        await refused(`DELETE FROM memory.${p}`);
      }
    });

    it('lets a learner read their own and the population parameters only', async () => {
      const [a, b] = [randomUUID(), randomUUID()];
      const add = (userId: string | null, version: string) =>
        db.pool.query(
          `INSERT INTO memory.scheduler_params
             (user_id, facet_family, version, params, n_reviews, fitted_at)
           VALUES ($1, 'meaning', $2, '{1.5}', 10, now())`,
          [userId, version],
        );
      await add(null, 'pop');
      await add(a, 'own-a');
      await add(b, 'own-b');
      const seen = await as(a, async (tx) =>
        (await tx.query('SELECT version FROM memory.scheduler_params ORDER BY version')).rows.map(
          (r) => r.version as string,
        ),
      );
      expect(seen).toEqual(['own-a', 'pop']);
      await expect(add(null, 'pop')).rejects.toThrow(/unique/);
    });
  });

  describe('AC4: repositories', () => {
    it('insertNew is idempotent on the unique key and keeps the first row', async () => {
      const u = randomUUID();
      const t = trace();
      expect(await as(u, (tx) => traceRepo.insertNew(tx, t))).toBe(true);
      const again = { ...t, id: randomUUID(), state: 'review' as const };
      expect(await as(u, (tx) => traceRepo.insertNew(tx, again))).toBe(false);
      expect(await as(u, (tx) => traceRepo.listForUser(tx))).toEqual([t]);
    });

    it('round-trips doubles exactly, through update and lockByIds in ID order', async () => {
      const u = randomUUID();
      const ids = [randomUUID(), randomUUID(), randomUUID()].sort();
      const made = ids.map((id) => trace({ id }));
      const next = trace({
        ...made[0],
        state: 'review',
        stability: 0.1 + 0.2,
        difficulty: Math.PI,
        nEff: 1 / 3,
        priorP: 2 / 3,
        lastReviewAt: at,
        reps: 1,
      });
      const locked = await as(u, async (tx) => {
        for (const t of [...made].reverse()) await traceRepo.insertNew(tx, t);
        expect(await traceRepo.update(tx, next.id, next)).toBe(true);
        expect(await traceRepo.update(tx, randomUUID(), next)).toBe(false);
        return traceRepo.lockByIds(tx, [ids[2]!, ids[0]!, randomUUID()]);
      });
      expect(locked).toEqual([next, made[2]]);
    });

    it('lockByIds holds the rows until the transaction ends', async () => {
      const u = randomUUID();
      const t = trace();
      await as(u, (tx) => traceRepo.insertNew(tx, t));
      await as(u, async (tx) => {
        await traceRepo.lockByIds(tx, [t.id]);
        await expect(
          db.pool.query('SELECT 1 FROM memory.memory_trace WHERE id = $1 FOR UPDATE NOWAIT', [
            t.id,
          ]),
        ).rejects.toThrow(/could not obtain lock/);
      });
    });

    it('stores an event and reads it back by reference', async () => {
      const u = randomUUID();
      // The input is stored as given, not worked out from `countsForScheduling`.
      const e = event({ mode: 'mc' });
      const read = await as(u, async (tx) => {
        await reviewEventRepo.insert(tx, e);
        return reviewEventRepo.getByRef(tx, { reviewEventId: e.id, receivedAt: e.receivedAt });
      });
      expect(read).toEqual({ ...e, exerciseSpecHash: Buffer.from(e.exerciseSpecHash) });
    });

    it('lists scheduling events from the bound, by occurred_at, received_at, then id', async () => {
      const u = randomUUID();
      const traceId = randomUUID();
      const t = (s: number) => new Date(at.getTime() + s * 1000);
      const [low, high] = [randomUUID(), randomUUID()].sort();
      const make = (id: string, occurred: number, received: number, counts = true) =>
        event({
          id,
          traceId,
          occurredAt: t(occurred),
          receivedAt: t(received),
          countsForScheduling: counts,
        });
      const first = make(randomUUID(), -5, 3);
      const second = make(randomUUID(), 1, 1);
      const third = make(low!, 1, 2);
      const fourth = make(high!, 1, 2);
      const atBound = make(randomUUID(), 2, 0);
      const tooEarly = make(randomUUID(), 0, -1);
      const notCounted = make(randomUUID(), 1, 1, false);
      const rows = await as(u, async (tx) => {
        for (const e of [fourth, atBound, notCounted, third, second, tooEarly, first]) {
          await reviewEventRepo.insert(tx, e);
        }
        return reviewEventRepo.listSchedulingEvents(tx, traceId, t(0));
      });
      expect(rows.map((r) => r.id)).toEqual(
        [first, second, third, fourth, atBound].map((e) => e.id),
      );
    });

    it('claim returns the earlier reference for a repeated key', async () => {
      const u = randomUUID();
      const first = { idempotencyKey: 'k1', reviewEventId: randomUUID(), receivedAt: at };
      expect(await as(u, (tx) => reviewIdempotencyRepo.claim(tx, first))).toEqual({
        claimed: true,
      });
      const retry = { ...first, reviewEventId: randomUUID(), receivedAt: new Date() };
      expect(await as(u, (tx) => reviewIdempotencyRepo.claim(tx, retry))).toEqual({
        claimed: false,
        reviewEventId: first.reviewEventId,
        receivedAt: at,
      });
    });

    it.each(['commit', 'rollback'] as const)(
      'claim waits for a concurrent claim of the same key, which ends in %s',
      async (end) => {
        const u = randomUUID();
        const c = () => ({ idempotencyKey: 'k2', reviewEventId: randomUUID(), receivedAt: at });
        const [first, second] = [c(), c()];
        const loser = await overlap(
          u,
          (tx) => reviewIdempotencyRepo.claim(tx, first),
          (tx) => reviewIdempotencyRepo.claim(tx, second),
          end,
        );
        expect(loser).toEqual(
          end === 'commit'
            ? { claimed: false, reviewEventId: first.reviewEventId, receivedAt: at }
            : { claimed: true },
        );
      },
    );
  });

  describe('AC5: getOrCreateEngineVersionSet', () => {
    it('returns one ID for equal versions, in any key order', async () => {
      const u = randomUUID();
      const a = await as(u, (tx) => getOrCreateEngineVersionSet(tx, { fsrs: '1', grading: '2' }));
      const b = await as(u, (tx) => getOrCreateEngineVersionSet(tx, { grading: '2', fsrs: '1' }));
      const c = await as(u, (tx) => getOrCreateEngineVersionSet(tx, { fsrs: '2', grading: '2' }));
      expect(b).toBe(a);
      expect(c).not.toBe(a);
    });

    it('returns one ID to two transactions calling it at once', async () => {
      const u = randomUUID();
      let first = '';
      const second = await overlap(
        u,
        async (tx) => {
          first = await getOrCreateEngineVersionSet(tx, { fsrs: 'race' });
        },
        (tx) => getOrCreateEngineVersionSet(tx, { fsrs: 'race' }),
        'commit',
      );
      expect(second).toBe(first);
    });
  });

  /**
   * Runs `winner`, starts `loser` in a second transaction, waits until the loser is blocked on a
   * lock, then ends the winner's transaction with `end`. Returns the loser's result.
   */
  async function overlap<T>(
    userId: string,
    winner: (tx: UserTx) => Promise<unknown>,
    loser: (tx: UserTx) => Promise<T>,
    end: 'commit' | 'rollback',
  ): Promise<T> {
    let pending: Promise<T> | undefined;
    const rollback = new Error('rollback');
    await as(userId, async (tx) => {
      await winner(tx);
      pending = as(userId, loser);
      await expect
        .poll(async () => (await q(`SELECT 1 FROM pg_locks WHERE NOT granted`)).length)
        .toBeGreaterThan(0);
      if (end === 'rollback') throw rollback;
    }).catch((error: unknown) => {
      if (error !== rollback) throw error;
    });
    return pending!;
  }
});
