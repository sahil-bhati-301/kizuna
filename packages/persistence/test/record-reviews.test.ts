// W07-2: `startTraces` and `recordReviews` against Postgres as kizuna_app. Spec: memory.md §4.3,
// §4.7, §7.5 (partitioning and uniqueness, concurrency). Expected values come from the spec
// formulas and the pure Learning flow (W04-1). Isolation of the methods is in isolation.ts.
import { randomUUID } from 'node:crypto';
import { parseEvent } from '@kizuna/contracts';
import {
  ConflictError,
  createFakeClock,
  createIdGenerator,
  createSeededRng,
  noopLogger,
  type DomainEvent,
} from '@kizuna/kernel';
import {
  getOrCreateEngineVersionSet,
  runCommand,
  toEnvelope,
  withUserTx,
  type UserTx,
} from '@kizuna/kernel/db';
import {
  applyAnswer,
  FACET_FAMILIES,
  FAMILY_PARAMS,
  OutOfOrderAnswerError,
  recordReviews,
  reviewEventRepo,
  SCHEDULER_VERSION,
  startTrace,
  startTraces,
  traceRepo,
  type Facet,
  type LearningDay,
  type LessonItem,
  type MemoryDeps,
  type ReviewAnswer,
  type ReviewBatch,
  type ReviewEventRecord,
  type ReviewOutcome,
  type Trace,
  type TraceRecord,
} from '@kizuna/memory';
import fc from 'fast-check';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { skipReason, startTestDatabase, type TestDatabase } from './harness.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** The lesson. Learning days start at 04:00 UTC here, so the next one is LD1. */
const T0 = new Date('2026-12-10T09:00:00.000Z');
const LD1 = new Date('2026-12-11T04:00:00.000Z');
const learningDay: LearningDay = (from, n) => {
  const s = new Date(from.getTime() - 4 * HOUR);
  return new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate() + n, 4));
};
const after = (ms: number) => new Date(T0.getTime() + ms);

const clock = createFakeClock(T0);
const newId = createIdGenerator({ clock, rng: createSeededRng(72) });
const versions = { grader: 'grader-test-1' };
const deps: MemoryDeps = { clock, newId, engineVersions: versions };
const learner = (userId: string, retention?: number) => ({ userId, retention, learningDay });

const answer = (traceId: string, over: Partial<ReviewAnswer> = {}): ReviewAnswer => ({
  idempotencyKey: randomUUID(),
  traceId,
  mode: 'typed',
  occurredAt: after(10 * MIN),
  exerciseType: 'E1',
  exerciseSpecHash: new Uint8Array([0, 255, 7]),
  result: 'correct',
  attempt: 1,
  hints: 0,
  responseRaw: 'Sea ',
  responseNorm: 'sea',
  latencyMs: 1200,
  errorClasses: [],
  confusedWith: null,
  experimentArm: null,
  ...over,
});

/** Spec §4.6: Learning while not graduated or S < 1; then [1, 7), [7, 30), [30, 90), [90, ∞). */
const specStage = (t: Trace) => {
  const s = t.memory?.stability ?? 0;
  if (t.state === 'learning' || s < 1) return 'learning';
  return s < 7 ? 'young' : s < 30 ? 'mature' : s < 90 ? 'strong' : 'mastered';
};

/** Spec §4.2: R(t) = (1 + f·t/S)^(−d), f = 0.9^(−1/d) − 1; d is the 21st FSRS-6 weight. */
const specR = (days: number, s: number, facet: Facet) => {
  const d = FAMILY_PARAMS[facet].w[20]!;
  return (1 + ((0.9 ** (-1 / d) - 1) * days) / s) ** -d;
};

/** `real` columns: compare in single precision. */
const f32 = (x: number | null) => (x === null ? null : Math.fround(x));

class Injected extends Error {}

/** Runs `then` after every statement of `tx` that matches. */
const afterStatement = (tx: UserTx, matching: RegExp, then: () => Promise<void> | void) =>
  ({
    query: async (text: string, values?: readonly unknown[]) => {
      const result = await tx.query(text, values);
      if (matching.test(text)) await then();
      return result;
    },
  }) as unknown as UserTx;

/** Fails after the nth call. */
const failAt = (nth: number) => {
  let seen = 0;
  return () => {
    if (++seen === nth) throw new Injected(`injected at ${nth}`);
  };
};

/** Pauses after each statement, so two transactions started together really interleave. */
const slowly = (tx: UserTx) =>
  afterStatement(tx, /./, () => new Promise<void>((resolve) => setTimeout(resolve, 25)));

const statuses = (outcomes: readonly ReviewOutcome[]) => outcomes.map((o) => o.status);
const known = (o: ReviewOutcome | undefined) => {
  if (!o || o.status === 'unknown_trace') throw new Error(`expected a saved answer: ${o?.status}`);
  return o;
};
const ofType = (events: readonly DomainEvent[], type: string) =>
  events.filter((e) => e.type === type).map((e) => e.payload as Record<string, unknown>);

const reason = skipReason();
if (reason) console.warn(`[persistence] skipping record-reviews test: ${reason}`);

describe.skipIf(reason !== undefined)('startTraces and recordReviews (W07-2)', () => {
  let db: TestDatabase;
  let app: pg.Pool;

  const q = async <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    (await db.pool.query<T>(sql, values)).rows;
  const as = <T>(userId: string, fn: (tx: UserTx) => Promise<T>) => withUserTx(app, { userId }, fn);

  const tracesOf = (userId: string) => as(userId, (tx) => traceRepo.listForUser(tx));
  const traceOf = async (userId: string, id: string): Promise<TraceRecord> =>
    (await tracesOf(userId)).find((t) => t.id === id)!;
  /** The user's events in `occurred_at` order. */
  const eventsOf = (userId: string) =>
    as(userId, async (tx) => {
      const { rows } = await tx.query<{ id: string; received_at: Date }>(
        'SELECT id, received_at FROM memory.review_event ORDER BY occurred_at, id',
      );
      const events: ReviewEventRecord[] = [];
      for (const r of rows) {
        events.push(
          (await reviewEventRepo.getByRef(tx, { reviewEventId: r.id, receivedAt: r.received_at }))!,
        );
      }
      return events;
    });
  const keysOf = async (userId: string) =>
    (
      await q<{ k: string }>(
        'SELECT idempotency_key AS k FROM memory.review_idempotency WHERE user_id = $1 ORDER BY 1',
        [userId],
      )
    ).map((r) => r.k);
  const exposuresOf = (userId: string) =>
    q(
      `SELECT item_type, item_id, kind, session_id, occurred_at
         FROM memory.exposure_event WHERE user_id = $1 ORDER BY item_id`,
      [userId],
    );
  /** Every row this WP may write for a user, as text. */
  const snapshot = async (userId: string) => {
    const out: Record<string, string[]> = {};
    for (const [table, owner] of [
      ['memory.memory_trace', 'user_id::text'],
      ['memory.review_event', 'user_id::text'],
      ['memory.review_idempotency', 'user_id::text'],
      ['memory.exposure_event', 'user_id::text'],
      ['kernel.outbox', `payload->'payload'->>'userId'`],
    ] as const) {
      const rows = await q<{ j: string }>(
        `SELECT to_jsonb(t)::text AS j FROM ${table} t WHERE ${owner} = $1 ORDER BY 1`,
        [userId],
      );
      out[table] = rows.map((r) => r.j);
    }
    return out;
  };

  /** Starts `n` kanji meaning traces at T0; IDs in ascending order. */
  const lesson = async (userId: string, n = 1, facet: Facet = 'meaning') => {
    clock.set(T0);
    const items = Array.from({ length: n }, (): LessonItem => ({
      itemType: 'kanji',
      itemId: randomUUID(),
      facet,
    }));
    const { created } = await as(userId, (tx) => startTraces(tx, deps, learner(userId), items));
    return created.map((c) => c.id).sort();
  };
  const batchOf = (
    answers: readonly ReviewAnswer[],
    over: Partial<ReviewBatch> = {},
  ): ReviewBatch => ({ sessionId: newId(), sessionStartedAt: T0, answers, ...over });
  /** Records one batch in its own transaction, received at `receivedAt`. */
  const review = (
    userId: string,
    answers: readonly ReviewAnswer[],
    receivedAt = after(HOUR),
    over: Partial<ReviewBatch> = {},
  ) => {
    clock.set(receivedAt);
    return as(userId, (tx) => recordReviews(tx, deps, learner(userId), batchOf(answers, over)));
  };

  /**
   * Runs `winner`, starts `loser` in a second transaction, waits until the loser is blocked on a
   * lock, then ends the winner's transaction. Returns both results.
   */
  async function overlap<A, B>(
    userId: string,
    winner: (tx: UserTx) => Promise<A>,
    loser: (tx: UserTx) => Promise<B>,
  ): Promise<[A, B]> {
    let pending: Promise<B> | undefined;
    const first = await as(userId, async (tx) => {
      const result = await winner(tx);
      pending = as(userId, loser);
      pending.catch(() => undefined);
      await expect
        .poll(async () => (await q('SELECT 1 FROM pg_locks WHERE NOT granted')).length)
        .toBeGreaterThan(0);
      return result;
    });
    return [first, await pending!];
  }

  beforeAll(async () => {
    db = await startTestDatabase();
    app = db.createAppPool({ max: 6 });
    // The version set exists already, so its unique index never serialises the concurrency tests.
    await as(randomUUID(), (tx) =>
      getOrCreateEngineVersionSet(tx, { ...versions, scheduler: SCHEDULER_VERSION }),
    );
  });
  beforeEach(() => clock.set(T0));
  afterAll(async () => {
    await db?.stop();
  });

  describe('AC1: startTraces', () => {
    it('creates one trace per item and facet, and one lesson exposure per item', async () => {
      const u = randomUUID();
      const sessionId = newId();
      const items: LessonItem[] = [
        { itemType: 'word', itemId: 'b-word', facet: 'word_meaning' },
        { itemType: 'kanji', itemId: 'a-kanji', facet: 'meaning' },
        { itemType: 'word', itemId: 'b-word', facet: 'context' },
      ];
      const { created } = await as(u, (tx) =>
        startTraces(tx, deps, learner(u), items, { sessionId }),
      );
      expect(created).toEqual(
        items.map((i) => ({ ...i, id: expect.any(String) as string, dueAt: LD1 })),
      );
      const rows = await tracesOf(u);
      expect(rows).toHaveLength(3);
      for (const c of created) {
        const row = rows.find((r) => r.id === c.id)!;
        expect(row).toMatchObject({
          itemType: c.itemType,
          itemId: c.itemId,
          facet: c.facet,
          state: 'learning',
          stability: null,
          difficulty: null,
          lastReviewAt: null,
          dueAt: LD1,
          reps: 0,
          lapses: 0,
          learningStep: 'mc',
          cameBack: false,
          source: 'lesson',
          schedulerVersion: SCHEDULER_VERSION,
          createdAt: T0,
        });
        // What a replay needs: the state and the rule-based due date the lesson gave.
        expect(row.initialState).toMatchObject({ state: 'learning', dueAt: LD1.toISOString() });
      }
      const exposure = { kind: 'lesson', session_id: sessionId, occurred_at: T0 };
      expect(await exposuresOf(u)).toEqual([
        { ...exposure, item_type: 'kanji', item_id: 'a-kanji' },
        { ...exposure, item_type: 'word', item_id: 'b-word' },
      ]);
    });

    it('creates nothing and changes nothing on a repeat, even after an answer', async () => {
      const u = randomUUID();
      const items: LessonItem[] = [{ itemType: 'kanji', itemId: 'k', facet: 'meaning' }];
      const start = () => as(u, (tx) => startTraces(tx, deps, learner(u), items));
      const { created } = await start();
      expect(await exposuresOf(u)).toMatchObject([{ session_id: null }]);
      await review(u, [answer(created[0]!.id)]);
      const before = await snapshot(u);
      clock.set(after(2 * DAY));
      expect(await start()).toEqual({ created: [] });
      expect(await snapshot(u)).toEqual(before);
    });

    it('creates only what is missing, and an item named twice only once', async () => {
      const u = randomUUID();
      const one: LessonItem = { itemType: 'word', itemId: 'w', facet: 'word_meaning' };
      const two: LessonItem = { ...one, facet: 'context' };
      await as(u, (tx) => startTraces(tx, deps, learner(u), [one]));
      const { created } = await as(u, (tx) => startTraces(tx, deps, learner(u), [one, two, two]));
      expect(created).toMatchObject([two]);
      expect(await tracesOf(u)).toHaveLength(2);
      expect(await exposuresOf(u)).toHaveLength(2);
    });

    it('two lessons at once, items in opposite order, neither deadlock nor create twice', async () => {
      for (let round = 0; round < 3; round++) {
        const u = randomUUID();
        const items = ['a', 'b'].map((itemId): LessonItem => ({
          itemType: 'kanji',
          itemId,
          facet: 'meaning',
        }));
        const start = (order: LessonItem[]) =>
          as(u, (tx) => startTraces(slowly(tx), deps, learner(u), order));
        const results = await Promise.all([start(items), start([...items].reverse())]);
        expect(results.map((r) => r.created.length).sort()).toEqual([0, 2]);
        expect(await tracesOf(u)).toHaveLength(2);
        expect(await exposuresOf(u)).toHaveLength(2);
      }
    });
  });

  describe('AC2: one answer', () => {
    it('stores the event as sent, with the grade, the engine versions and the key', async () => {
      const u = randomUUID();
      const [id] = await lesson(u);
      const a = answer(id!, {
        result: 'wrong',
        attempt: 2,
        hints: 1,
        errorClasses: ['R_ALT_VALID', 'M_NEAR'],
        confusedWith: [{ item: 'kanji:湖' }],
        experimentArm: 'arm-b',
      });
      const batch = batchOf([a]);
      clock.set(after(HOUR));
      const { outcomes } = await as(u, (tx) => recordReviews(tx, deps, learner(u), batch));
      const [stored, ...rest] = await eventsOf(u);
      expect(rest).toEqual([]);
      expect(stored).toMatchObject({
        idempotencyKey: a.idempotencyKey,
        traceId: id,
        occurredAt: a.occurredAt,
        exerciseType: 'E1',
        exerciseSpecHash: Buffer.from([0, 255, 7]),
        responseRaw: 'Sea ',
        responseNorm: 'sea',
        latencyMs: 1200,
        hints: 1,
        errorClasses: ['R_ALT_VALID', 'M_NEAR'],
        confusedWith: [{ item: 'kanji:湖' }],
        experimentArm: 'arm-b',
        id: known(outcomes[0]).reviewEventId,
        sessionId: batch.sessionId,
        receivedAt: after(HOUR),
        correct: false,
        grade: 'again',
        countsForScheduling: true,
      });
      expect(await keysOf(u)).toEqual([a.idempotencyKey]);
      const sets = await q<{ versions: unknown }>(
        'SELECT versions FROM kernel.engine_version_set WHERE id = $1',
        [stored!.engineVersionSetId],
      );
      expect(sets).toEqual([{ versions: { ...versions, scheduler: SCHEDULER_VERSION } }]);
      expect((await traceOf(u, id!)).schedulerVersion).toBe(SCHEDULER_VERSION);
    });

    // Spec §4.3: help or a second try gives Again; the answer itself was still correct.
    it.each([
      ['correct, first try, no help', { result: 'correct' }, true, 'good'],
      ['correct with a hint', { result: 'correct', hints: 1 }, true, 'again'],
      ['correct on the second try', { result: 'correct', attempt: 2 }, true, 'again'],
      ['wrong', { result: 'wrong' }, false, 'again'],
      ['I don’t know', { result: 'dont_know' }, false, 'again'],
    ] as const)('grades: %s', async (_name, over, correct, grade) => {
      const u = randomUUID();
      const [id] = await lesson(u);
      const { outcomes, events } = await review(u, [answer(id!, over)]);
      expect(outcomes).toMatchObject([{ status: 'recorded', correct, grade }]);
      expect(await eventsOf(u)).toMatchObject([{ correct, grade }]);
      expect(ofType(events, 'ReviewRecorded')).toMatchObject([{ correct, grade }]);
    });

    it('stores S, D and R before and after by the FSRS formulas', async () => {
      const u = randomUUID();
      const [id] = await lesson(u);
      const w = FAMILY_PARAMS.meaning.w;
      // FSRS-6 first rating Good (G = 3): S = w[2], D = w[4] − e^(w[5]·(G − 1)) + 1.
      const s1 = w[2]!;
      const d1 = w[4]! - Math.exp(w[5]! * 2) + 1;
      const first = after(10 * MIN);
      const days = 3.5; // fractional days since the last review
      const second = new Date(first.getTime() + days * DAY);
      const over = { sessionStartedAt: after(3 * DAY) };
      await review(u, [answer(id!, { occurredAt: first })]);
      await review(u, [answer(id!, { occurredAt: second })], after(4 * DAY), over);
      const [e1, e2] = await eventsOf(u);

      expect(e1).toMatchObject({ preS: null, preD: null, preR: null });
      expect(e1!.postS).toBeCloseTo(s1, 5);
      expect(e1!.postD).toBeCloseTo(d1, 5);
      expect(e2!.preS).toBe(e1!.postS);
      expect(e2!.preD).toBe(e1!.postD);
      expect(e2!.preR).toBeCloseTo(specR(days, s1, 'meaning'), 6);
      const now = await traceOf(u, id!);
      expect(f32(e2!.postS)).toBe(f32(now.stability));
      expect(f32(e2!.postD)).toBe(f32(now.difficulty));
      expect(now).toMatchObject({ state: 'review', reps: 2, lapses: 0, lastReviewAt: second });
    });

    it('an empty batch writes nothing', async () => {
      const u = randomUUID();
      expect(await review(u, [])).toEqual({ outcomes: [], events: [] });
      expect(Object.values(await snapshot(u)).flat()).toEqual([]);
    });
  });

  describe('AC2: all or nothing', () => {
    type Step = 'key' | 'event' | 'trace' | 'outbox';
    const PATTERN: Record<Exclude<Step, 'outbox'>, RegExp> = {
      key: /insert\s+into\s+memory\.review_idempotency\b/i,
      event: /insert\s+into\s+memory\.review_event\b/i,
      trace: /update\s+memory\.memory_trace\b/i,
    };
    const cases = (['key', 'event', 'trace', 'outbox'] as const).flatMap((step) =>
      [1, 2].map((nth) => [step, nth] as const),
    );

    it.each(cases)('a failure after %s write %i leaves nothing', async (step, nth) => {
      const u = randomUUID();
      const ids = await lesson(u, 2);
      const before = await snapshot(u);
      const batch = batchOf(ids.map((id) => answer(id)));
      const dispatched: DomainEvent[] = [];
      const command = (fail: () => void) =>
        runCommand(
          {
            pool: app,
            logger: noopLogger,
            dispatcher: {
              dispatch: async (events) => {
                dispatched.push(...events);
              },
            },
          },
          { userId: u },
          async (tx, emit) => {
            const inner = step === 'outbox' ? tx : afterStatement(tx, PATTERN[step], fail);
            const result = await recordReviews(inner, deps, learner(u), batch);
            for (const event of result.events) {
              await emit(event);
              if (step === 'outbox') fail();
            }
            return result;
          },
        );

      clock.set(after(HOUR));
      await expect(command(failAt(nth))).rejects.toBeInstanceOf(Injected);
      expect(await snapshot(u)).toEqual(before);
      expect(dispatched).toEqual([]);

      // The same batch then saves in full: the failure left no key behind.
      const { outcomes, events } = await command(() => undefined);
      expect(statuses(outcomes)).toEqual(['recorded', 'recorded']);
      expect(dispatched).toEqual(events);
      const now = await snapshot(u);
      expect(now['memory.review_event']).toHaveLength(2);
      expect(now['memory.review_idempotency']).toHaveLength(2);
      expect(now['kernel.outbox']).toHaveLength(events.length);
    });
  });

  describe('AC3: duplicates', () => {
    it('a later batch gets the earlier confirmation and changes nothing', async () => {
      const u = randomUUID();
      const [id] = await lesson(u);
      const a = answer(id!);
      const first = await review(u, [a]);
      const before = await snapshot(u);
      // Even when the retry now claims something else, the stored event answers.
      const retry = await review(u, [{ ...a, result: 'wrong', hints: 3 }], after(2 * HOUR));
      expect(retry.events).toEqual([]);
      expect(retry.outcomes).toEqual([{ ...first.outcomes[0], status: 'duplicate' }]);
      expect(await snapshot(u)).toEqual(before);
    });

    it('a retry shows the stage and due date the trace has now', async () => {
      const u = randomUUID();
      const [id] = await lesson(u);
      const a = answer(id!);
      await review(u, [a]);
      const later = answer(id!, { occurredAt: after(3 * DAY) });
      const next = known(
        (await review(u, [later], after(3 * DAY), { sessionStartedAt: after(3 * DAY) }))
          .outcomes[0],
      );
      const { outcomes } = await review(u, [a], after(4 * DAY));
      expect(outcomes).toMatchObject([
        { status: 'duplicate', grade: 'good', stage: next.stage, dueAt: next.dueAt },
      ]);
      expect(next.dueAt).toEqual((await traceOf(u, id!)).dueAt);
    });

    it('a key sent twice in one batch: the one that applies first is recorded', async () => {
      const u = randomUUID();
      const [id] = await lesson(u);
      const late = answer(id!, { occurredAt: after(20 * MIN), result: 'wrong' });
      const early = { ...late, occurredAt: after(5 * MIN), result: 'correct' as const };
      const { outcomes, events } = await review(u, [late, early]);
      expect(outcomes).toMatchObject([
        { status: 'duplicate', correct: true, grade: 'good' },
        { status: 'recorded', correct: true, grade: 'good' },
      ]);
      expect(known(outcomes[0]).reviewEventId).toBe(known(outcomes[1]).reviewEventId);
      expect(ofType(events, 'ReviewRecorded')).toHaveLength(1);
      expect(await eventsOf(u)).toMatchObject([{ occurredAt: early.occurredAt }]);
      expect((await traceOf(u, id!)).reps).toBe(1);
    });

    it('a key reused for another trace returns the stored event, with that trace as it is now', async () => {
      const u = randomUUID();
      const [one, two] = await lesson(u, 2);
      const a = answer(one!);
      const first = known((await review(u, [a])).outcomes[0]);
      const before = await traceOf(u, two!);

      const alone = await review(u, [{ ...a, traceId: two! }], after(2 * HOUR));
      expect(alone).toEqual({ outcomes: [{ ...first, status: 'duplicate' }], events: [] });
      expect(await traceOf(u, two!)).toEqual(before);

      // The stored event's trace also moves in this batch: the state is the one after the batch.
      const answers = [
        { ...a, traceId: two!, occurredAt: after(3 * DAY) },
        answer(one!, { occurredAt: after(3 * DAY) }),
      ];
      const { outcomes } = await review(u, answers, after(3 * DAY), {
        sessionStartedAt: after(3 * DAY),
      });
      const now = await traceOf(u, one!);
      expect(now.reps).toBe(2);
      expect(outcomes).toMatchObject([
        {
          status: 'duplicate',
          traceId: one,
          reviewEventId: first.reviewEventId,
          dueAt: now.dueAt,
        },
        { status: 'recorded', traceId: one, dueAt: now.dueAt },
      ]);
    });

    it.each(['the same trace', 'another trace'])(
      'two transactions at once with the same key, on %s: one records, the other gets its answer',
      async (where) => {
        const u = randomUUID();
        const [one, two] = await lesson(u, 2);
        const a = answer(one!);
        const b = where === 'the same trace' ? a : { ...a, traceId: two! };
        clock.set(after(HOUR));
        const send = (x: ReviewAnswer) => (tx: UserTx) =>
          recordReviews(tx, deps, learner(u), batchOf([x]));
        const [first, second] = await overlap(u, send(a), send(b));
        expect(statuses(first.outcomes)).toEqual(['recorded']);
        expect(second).toEqual({
          outcomes: [{ ...first.outcomes[0], status: 'duplicate' }],
          events: [],
        });
        expect(await eventsOf(u)).toHaveLength(1);
        expect(await keysOf(u)).toEqual([a.idempotencyKey]);
        expect((await traceOf(u, one!)).reps).toBe(1);
        expect((await traceOf(u, two!)).reps).toBe(0);
      },
    );
  });

  describe('AC4: multiple choice never schedules', () => {
    const scheduling = (t: TraceRecord) => ({
      state: t.state,
      stability: t.stability,
      difficulty: t.difficulty,
      dueAt: t.dueAt,
      reps: t.reps,
      lapses: t.lapses,
      lastReviewAt: t.lastReviewAt,
    });

    it.each(['correct', 'wrong'] as const)('in Learning, %s', async (result) => {
      const u = randomUUID();
      const [id] = await lesson(u);
      const before = await traceOf(u, id!);
      const { outcomes } = await review(u, [answer(id!, { mode: 'mc', result })]);
      expect(outcomes).toMatchObject([{ status: 'recorded', stage: 'learning', dueAt: LD1 }]);
      const now = await traceOf(u, id!);
      expect(scheduling(now)).toEqual(scheduling(before));
      expect(now.learningStep).toBe(result === 'correct' ? 'typed' : 'mc');
      expect(await eventsOf(u)).toMatchObject([
        {
          countsForScheduling: false,
          preS: null,
          preD: null,
          preR: null,
          postS: null,
          postD: null,
        },
      ]);
    });

    it.each(['correct', 'wrong'] as const)('after graduation, %s', async (result) => {
      const u = randomUUID();
      const [id] = await lesson(u);
      await review(u, [answer(id!, { occurredAt: after(0) })]);
      const before = await traceOf(u, id!);
      const mc = answer(id!, { mode: 'mc', result, occurredAt: after(36 * HOUR) });
      await review(u, [mc], after(2 * DAY), { sessionStartedAt: after(DAY) });
      expect(scheduling(await traceOf(u, id!))).toEqual(scheduling(before));
      const [typed, stored] = await eventsOf(u);
      expect(typed!.countsForScheduling).toBe(true);
      expect(stored).toMatchObject({
        countsForScheduling: false,
        preS: typed!.postS,
        preD: typed!.postD,
        postS: typed!.postS,
        postD: typed!.postD,
      });
      expect(stored!.preR).toBeCloseTo(specR(1.5, before.stability!, 'meaning'), 6);
    });
  });

  describe('AC5: clamping, order and locks', () => {
    // Session start − 24 h, and the receive time. One millisecond either side of each edge.
    const start = after(DAY);
    const received = after(DAY + HOUR);
    const lower = T0.getTime();
    const upper = received.getTime();
    it.each([
      ['1 ms before the lower edge', lower - 1, lower],
      ['at the lower edge', lower, lower],
      ['1 ms after the lower edge', lower + 1, lower + 1],
      ['1 ms before the upper edge', upper - 1, upper - 1],
      ['at the upper edge', upper, upper],
      ['1 ms after the upper edge', upper + 1, upper],
    ])('stores the clamped time: %s', async (_name, sent, expected) => {
      const u = randomUUID();
      const [id] = await lesson(u);
      const a = answer(id!, { occurredAt: new Date(sent) });
      const { events } = await review(u, [a], received, { sessionStartedAt: start });
      const at = new Date(expected);
      expect(await eventsOf(u)).toMatchObject([{ occurredAt: at, receivedAt: received }]);
      expect((await traceOf(u, id!)).lastReviewAt).toEqual(at);
      expect(events.map((e) => (e.payload as { occurredAt: string }).occurredAt)).toEqual(
        events.map(() => at.toISOString()),
      );
    });

    it('reads one receive time for the whole batch', async () => {
      const u = randomUUID();
      const ids = await lesson(u, 3);
      clock.set(after(HOUR));
      // A clock that moves on with every reading.
      const ticking = {
        now: () => {
          clock.advance(1);
          return clock.now();
        },
      };
      const answers = ids.map((id) => answer(id));
      const { outcomes } = await as(u, (tx) =>
        recordReviews(tx, { ...deps, clock: ticking }, learner(u), batchOf(answers)),
      );
      expect(statuses(outcomes)).toEqual(['recorded', 'recorded', 'recorded']);
      const times = (await eventsOf(u)).map((e) => e.receivedAt.getTime());
      expect(new Set(times).size).toBe(1);
    });

    it('applies answers by time, whatever their order in the batch', async () => {
      const u = randomUUID();
      const [id] = await lesson(u);
      const good = answer(id!, { occurredAt: after(20 * MIN) });
      const miss = answer(id!, { occurredAt: after(10 * MIN), result: 'wrong' });
      const { outcomes, events } = await review(u, [good, miss]);
      expect(outcomes.map((o) => o.idempotencyKey)).toEqual([
        good.idempotencyKey,
        miss.idempotencyKey,
      ]);
      const ctx = { family: 'meaning' as const, learningDay };
      const one = applyAnswer(
        startTrace(T0, { learningDay }),
        { mode: 'typed', grade: 'again', at: miss.occurredAt },
        ctx,
      ).trace;
      const two = applyAnswer(
        one,
        { mode: 'typed', grade: 'good', at: good.occurredAt },
        ctx,
      ).trace;
      expect(await traceOf(u, id!)).toMatchObject({
        state: 'review',
        stability: two.memory!.stability,
        difficulty: two.memory!.difficulty,
        dueAt: two.dueAt,
        reps: 2,
        lastReviewAt: good.occurredAt,
      });
      // Both outcomes show the trace after the whole batch; events come in apply order.
      expect(outcomes).toMatchObject([
        { grade: 'good', stage: specStage(two), dueAt: two.dueAt },
        { grade: 'again', stage: specStage(two), dueAt: two.dueAt },
      ]);
      expect(ofType(events, 'ReviewRecorded').map((p) => p.reviewEventId)).toEqual([
        known(outcomes[1]).reviewEventId,
        known(outcomes[0]).reviewEventId,
      ]);
    });

    it('answers with equal clamped times apply in batch order', async () => {
      const u = randomUUID();
      const ids = await lesson(u, 2);
      // Both are in the future, so both are clamped to the receive time: the raw times no longer
      // count. The higher trace ID comes first, so neither ID nor raw order gives this result.
      const answers = [
        answer(ids[1]!, { occurredAt: after(5 * HOUR) }),
        answer(ids[0]!, { occurredAt: after(4 * HOUR) }),
      ];
      const { events } = await review(u, answers);
      expect(ofType(events, 'ReviewRecorded').map((p) => p.traceId)).toEqual([ids[1], ids[0]]);
    });

    it('event IDs ascend in apply order, whatever the keys (W07-3 breaks ties by event ID)', async () => {
      const u = randomUUID();
      const [id] = await lesson(u);
      const answers = ['c', 'b', 'a'].map((idempotencyKey) =>
        answer(id!, { idempotencyKey, mode: 'mc', occurredAt: after(5 * HOUR) }),
      );
      const { outcomes } = await review(u, answers);
      const ids = outcomes.map((o) => known(o).reviewEventId);
      expect(ids).toEqual([...ids].sort());
    });

    it('two typed answers clamped to one time on one trace are out of order until W07-3', async () => {
      const u = randomUUID();
      const [id] = await lesson(u);
      const before = await snapshot(u);
      const answers = [4, 5].map((h) => answer(id!, { occurredAt: after(h * HOUR) }));
      await expect(review(u, answers)).rejects.toBeInstanceOf(OutOfOrderAnswerError);
      expect(await snapshot(u)).toEqual(before);
    });

    it('overlapping batches in opposite trace order do not deadlock', async () => {
      for (let round = 0; round < 3; round++) {
        const u = randomUUID();
        const [one, two] = await lesson(u, 2);
        clock.set(after(HOUR));
        const send = (order: string[]) => {
          const answers = order.map((id, i) =>
            answer(id, { mode: 'mc', occurredAt: after((i + 1) * MIN) }),
          );
          return as(u, (tx) => recordReviews(slowly(tx), deps, learner(u), batchOf(answers)));
        };
        const results = await Promise.all([send([one!, two!]), send([two!, one!])]);
        expect(results.flatMap((r) => statuses(r.outcomes))).toEqual(Array(4).fill('recorded'));
        expect(await eventsOf(u)).toHaveLength(4);
      }
    });

    it('batches with the same keys in opposite order do not deadlock', async () => {
      for (let round = 0; round < 3; round++) {
        const u = randomUUID();
        const ids = await lesson(u, 4);
        clock.set(after(HOUR));
        // Four different traces, so only the keys can block.
        const send = (traces: string[], keys: string[]) => {
          const answers = traces.map((id, i) =>
            answer(id, { idempotencyKey: keys[i]!, occurredAt: after((i + 1) * MIN) }),
          );
          return as(u, (tx) => recordReviews(slowly(tx), deps, learner(u), batchOf(answers)));
        };
        const results = await Promise.all([
          send([ids[0]!, ids[1]!], ['k1', 'k2']),
          send([ids[2]!, ids[3]!], ['k2', 'k1']),
        ]);
        expect(results.map((r) => statuses(r.outcomes).join()).sort()).toEqual([
          'duplicate,duplicate',
          'recorded,recorded',
        ]);
        expect(await eventsOf(u)).toHaveLength(2);
        expect(await keysOf(u)).toEqual(['k1', 'k2']);
      }
    });

    it('a second batch on a locked trace waits, then builds on the first', async () => {
      const u = randomUUID();
      const [id] = await lesson(u);
      clock.set(after(HOUR));
      const send = (over: Partial<ReviewAnswer>) => (tx: UserTx) =>
        recordReviews(tx, deps, learner(u), batchOf([answer(id!, over)]));
      await overlap(
        u,
        send({ occurredAt: after(10 * MIN), result: 'wrong' }),
        send({ occurredAt: after(20 * MIN) }),
      );
      expect((await traceOf(u, id!)).reps).toBe(2);
      const [first, second] = await eventsOf(u);
      expect(second!.preS).toBe(first!.postS);
    });
  });

  describe('AC6: domain events', () => {
    it('one ReviewRecorded per answer, TraceStageChanged when the stage moves', async () => {
      const u = randomUUID();
      const [id] = await lesson(u);
      const row = await traceOf(u, id!);
      const sessionId = newId();
      const answers = [
        answer(id!, { mode: 'mc', occurredAt: after(5 * MIN), exerciseType: 'E1-mc' }),
        answer(id!, { occurredAt: after(10 * MIN) }),
        answer(id!, { occurredAt: after(3 * DAY) }),
      ];
      const receivedAt = after(3 * DAY + HOUR);
      const { outcomes, events } = await review(u, answers, receivedAt, { sessionId });

      // Expected stages, from S of the pure flow and the §4.6 bands.
      const ctx = { family: 'meaning' as const, learningDay };
      let trace = startTrace(T0, { learningDay });
      const stages = answers.map((a) => {
        trace = applyAnswer(trace, { mode: a.mode, grade: 'good', at: a.occurredAt }, ctx).trace;
        return specStage(trace);
      });
      expect(stages).toEqual(['learning', 'young', 'mature']);

      const base = (i: number) => ({
        userId: u,
        reviewEventId: known(outcomes[i]).reviewEventId,
        traceId: id,
        itemType: 'kanji',
        itemId: row.itemId,
        facet: 'meaning',
        occurredAt: answers[i]!.occurredAt.toISOString(),
      });
      expect(ofType(events, 'ReviewRecorded')).toEqual(
        answers.map((a, i) => ({
          ...base(i),
          sessionId,
          exerciseType: a.exerciseType,
          correct: true,
          grade: 'good',
          countsForScheduling: a.mode === 'typed',
          receivedAt: receivedAt.toISOString(),
        })),
      );
      expect(ofType(events, 'TraceStageChanged')).toEqual([
        { ...base(1), from: 'learning', to: 'young' },
        { ...base(2), from: 'young', to: 'mature' },
      ]);
      expect(events).toHaveLength(5);
      expect(new Set(events.map((e) => e.id)).size).toBe(5);
      for (const e of events) {
        const envelope = { ...toEnvelope(e), schemaVersion: 1 };
        expect(parseEvent(envelope).payload).toEqual(e.payload);
      }
    });

    it('an answer that keeps the stage yields no TraceStageChanged', async () => {
      const u = randomUUID();
      const [id] = await lesson(u);
      const { events } = await review(u, [answer(id!, { result: 'wrong' })]);
      expect(events.map((e) => e.type)).toEqual(['ReviewRecorded']);
    });

    it('a trace of another user, or none, is unknown_trace; the rest is saved', async () => {
      const [owner, u] = [randomUUID(), randomUUID()];
      const [theirs] = await lesson(owner);
      const [mine] = await lesson(u);
      const before = await snapshot(owner);
      const answers = [answer(theirs!), answer(mine!), answer(randomUUID())];
      const { outcomes, events } = await review(u, answers);
      expect(outcomes).toEqual([
        { status: 'unknown_trace', idempotencyKey: answers[0]!.idempotencyKey },
        expect.objectContaining({ status: 'recorded', traceId: mine }),
        { status: 'unknown_trace', idempotencyKey: answers[2]!.idempotencyKey },
      ]);
      expect(ofType(events, 'ReviewRecorded')).toMatchObject([{ traceId: mine }]);
      expect(await keysOf(u)).toEqual([answers[1]!.idempotencyKey]);
      expect(await eventsOf(u)).toHaveLength(1);
      expect(await snapshot(owner)).toEqual(before);
    });

    it('an unknown trace is reported before its key is looked at', async () => {
      const u = randomUUID();
      const [id] = await lesson(u);
      const a = answer(id!);
      const stray = { ...a, traceId: randomUUID(), occurredAt: after(MIN) };
      // In one batch: the stray answer comes first but does not take the key.
      expect(statuses((await review(u, [stray, a])).outcomes)).toEqual([
        'unknown_trace',
        'recorded',
      ]);
      expect(statuses((await review(u, [stray])).outcomes)).toEqual(['unknown_trace']);
    });
  });

  describe('out-of-order answers (replaced by the rebuild in W07-3)', () => {
    it.each([
      ['older than', -1],
      ['at the same time as', 0],
    ])('a typed answer %s the last typed one throws and saves nothing', async (_name, ms) => {
      const u = randomUUID();
      const [one, two] = await lesson(u, 2);
      await review(u, [answer(one!, { occurredAt: after(10 * MIN) })]);
      const before = await snapshot(u);
      const late = answer(one!, { occurredAt: after(10 * MIN + ms) });
      const error = await review(u, [answer(two!, { occurredAt: after(MIN) }), late]).catch(
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(OutOfOrderAnswerError);
      expect(error).toBeInstanceOf(ConflictError);
      expect(error).toMatchObject({ code: 'CONFLICT', details: { traceId: one } });
      expect(await snapshot(u)).toEqual(before);
    });

    it('1 ms newer than the last typed answer is in order', async () => {
      const u = randomUUID();
      const [id] = await lesson(u);
      await review(u, [answer(id!, { occurredAt: after(10 * MIN) })]);
      const next = answer(id!, { occurredAt: after(10 * MIN + 1) });
      expect(statuses((await review(u, [next])).outcomes)).toEqual(['recorded']);
    });

    it('a late multiple-choice answer is stored and does not throw', async () => {
      const u = randomUUID();
      const [id] = await lesson(u);
      await review(u, [answer(id!, { occurredAt: after(10 * MIN) })]);
      const before = await traceOf(u, id!);
      const late = answer(id!, { mode: 'mc', occurredAt: after(5 * MIN) });
      expect(statuses((await review(u, [late])).outcomes)).toEqual(['recorded']);
      expect(await eventsOf(u)).toMatchObject([
        { occurredAt: late.occurredAt, countsForScheduling: false },
        { countsForScheduling: true },
      ]);
      const { stability, dueAt, reps, lastReviewAt } = before;
      expect(await traceOf(u, id!)).toMatchObject({ stability, dueAt, reps, lastReviewAt });
    });

    it('a typed answer older than the last multiple-choice one is in order', async () => {
      const u = randomUUID();
      const [id] = await lesson(u);
      await review(u, [answer(id!, { mode: 'mc', occurredAt: after(20 * MIN) })]);
      const typed = answer(id!, { occurredAt: after(10 * MIN) });
      expect(statuses((await review(u, [typed])).outcomes)).toEqual(['recorded']);
    });
  });

  describe('traceRepo.getByIds', () => {
    it('reads by ascending ID, leaves unknown IDs out and neither takes nor waits for a lock', async () => {
      const u = randomUUID();
      const ids = await lesson(u, 3);
      await as(u, async (tx) => {
        const read = await traceRepo.getByIds(tx, [ids[2]!, randomUUID(), ids[0]!]);
        expect(read).toEqual([await traceOf(u, ids[0]!), await traceOf(u, ids[2]!)]);
        await q('SELECT 1 FROM memory.memory_trace WHERE id = $1 FOR UPDATE NOWAIT', [ids[0]]);
        await traceRepo.lockByIds(tx, [ids[1]!]);
        expect(await as(u, (other) => traceRepo.getByIds(other, [ids[1]!]))).toHaveLength(1);
      });
    });
  });

  it('property: the flow through the database equals the pure applyAnswer', async () => {
    const step = fc.record({
      gap: fc.oneof(
        fc.integer({ min: 1, max: 30 * MIN }),
        fc.integer({ min: 12 * HOUR, max: 40 * DAY }),
      ),
      mode: fc.constantFrom('mc', 'typed'),
      result: fc.constantFrom('correct', 'wrong', 'dont_know'),
      endsBatch: fc.boolean(),
    });
    await fc.assert(
      fc.asyncProperty(
        fc.array(step, { minLength: 1, maxLength: 8 }),
        fc.constantFrom(...FACET_FAMILIES),
        fc.constantFrom(undefined, 0.8, 0.95),
        async (steps, facet, retention) => {
          const u = randomUUID();
          const [id] = await lesson(u, 1, facet);
          const ctx = { family: facet, retention, learningDay };
          let pure: Trace = startTrace(T0, { learningDay });
          let at = T0.getTime();
          let batch: ReviewAnswer[] = [];
          const expected: Partial<Record<keyof ReviewEventRecord, unknown>>[] = [];
          const expectedR: (number | null)[] = [];

          for (const [i, s] of steps.entries()) {
            at += s.gap;
            const occurredAt = new Date(at);
            batch.push(answer(id!, { mode: s.mode, result: s.result, occurredAt }));
            const pre = pure.memory;
            const grade = s.result === 'correct' ? 'good' : 'again';
            pure = applyAnswer(pure, { mode: s.mode, grade, at: occurredAt }, ctx).trace;
            expected.push({
              occurredAt,
              grade,
              countsForScheduling: s.mode === 'typed',
              preS: f32(pre?.stability ?? null),
              preD: f32(pre?.difficulty ?? null),
              postS: f32(pure.memory?.stability ?? null),
              postD: f32(pure.memory?.difficulty ?? null),
            });
            expectedR.push(
              pre && specR((at - pre.lastReviewAt.getTime()) / DAY, pre.stability, facet),
            );
            if (!s.endsBatch && i < steps.length - 1) continue;
            clock.set(occurredAt);
            const sent = batchOf(batch, { sessionStartedAt: batch[0]!.occurredAt });
            const { outcomes } = await as(u, (tx) =>
              recordReviews(tx, deps, learner(u, retention), sent),
            );
            expect(outcomes).toMatchObject(
              batch.map(() => ({
                status: 'recorded',
                stage: specStage(pure),
                dueAt: pure.dueAt,
              })),
            );
            batch = [];
          }

          expect(await traceOf(u, id!)).toMatchObject({
            state: pure.state === 'graduated' ? 'review' : 'learning',
            learningStep: pure.step,
            cameBack: pure.cameBack ?? false,
            stability: pure.memory?.stability ?? null,
            difficulty: pure.memory?.difficulty ?? null,
            lastReviewAt: pure.memory?.lastReviewAt ?? null,
            reps: pure.memory?.reps ?? 0,
            lapses: pure.memory?.lapses ?? 0,
            dueAt: pure.dueAt,
          });
          const stored = await eventsOf(u);
          expect(
            stored.map((e) => ({
              ...e,
              preS: f32(e.preS),
              preD: f32(e.preD),
              postS: f32(e.postS),
              postD: f32(e.postD),
            })),
          ).toMatchObject(expected);
          stored.forEach((e, i) => {
            const r = expectedR[i]!;
            if (r === null) expect(e.preR).toBeNull();
            else expect(e.preR).toBeCloseTo(r, 6);
          });
        },
      ),
      { numRuns: 15 },
    );
  }, 60_000);
});
