// W07-2 and W07-3: `startTraces` and `recordReviews` against Postgres as kizuna_app. Spec: memory.md §4.3,
// §4.7, §7.5 (partitioning and uniqueness, concurrency). Expected values come from the spec
// formulas and the pure Learning flow (W04-1). Isolation of the methods is in isolation.ts.
import { randomUUID } from 'node:crypto';
import { parseEvent } from '@kizuna/contracts';
import {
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
  getSnapshot,
  recordReviews,
  reviewEventRepo,
  SCHEDULER_VERSION,
  startKnownTrace,
  startTrace,
  startTraces,
  traceRepo,
  type Facet,
  type Grade,
  type LearningDay,
  type LessonItem,
  type LoadCheckpoint,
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

interface Fact {
  readonly at: Date;
  readonly grade: Grade;
  readonly mode?: ReviewAnswer['mode'];
}
interface Played {
  readonly at: Date;
  readonly before: Trace;
  readonly after: Trace;
}
/** The reference: the pure flow over these answers in the order given. */
const play = (
  facts: readonly Fact[],
  { base = startTrace(T0, { learningDay }), retention }: { base?: Trace; retention?: number } = {},
) => {
  let trace = base;
  return facts.map(({ at, grade, mode = 'typed' }): Played => {
    const before = trace;
    const ctx = { family: 'meaning' as const, retention, learningDay };
    trace = applyAnswer(before, { mode, grade, at }, ctx).trace;
    return { at, before, after: trace };
  });
};
const last = (steps: readonly Played[]) => steps.at(-1)!.after;
/** The trace columns a rebuild must get right. */
const asRow = (t: Trace) => ({
  state: t.state === 'graduated' ? 'review' : 'learning',
  learningStep: t.step,
  cameBack: t.cameBack ?? false,
  stability: t.memory?.stability ?? null,
  difficulty: t.memory?.difficulty ?? null,
  lastReviewAt: t.memory?.lastReviewAt ?? null,
  dueAt: t.dueAt,
  reps: t.memory?.reps ?? 0,
  lapses: t.memory?.lapses ?? 0,
});
/** S and D before and after, of a stored event and of a reference step, in single precision. */
const figures = (e: ReviewEventRecord) => ({
  occurredAt: e.occurredAt,
  preS: f32(e.preS),
  preD: f32(e.preD),
  postS: f32(e.postS),
  postD: f32(e.postD),
});
const asFigures = ({ at, before, after: next }: Played) => ({
  occurredAt: at,
  preS: f32(before.memory?.stability ?? null),
  preD: f32(before.memory?.difficulty ?? null),
  postS: f32(next.memory?.stability ?? null),
  postD: f32(next.memory?.difficulty ?? null),
});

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
        items.map((i) => ({
          ...i,
          id: expect.any(String) as string,
          source: 'lesson',
          dueAt: LD1,
        })),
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
      expect(await start()).toMatchObject({ created: [], existing: [{ id: created[0]!.id }] });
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

  describe('W10-6: "I already know this"', () => {
    const DUE = after(14 * DAY);
    const item: LessonItem = { itemType: 'kanji', itemId: 'k', facet: 'meaning' };
    const skip = (u: string, at = T0, wrap = (tx: UserTx) => tx) => {
      clock.set(at);
      return as(u, (tx) =>
        startTraces(wrap(tx), deps, learner(u), [item], { source: 'self_report' }),
      );
    };
    const skipped = async () => {
      const u = randomUUID();
      const { created } = await skip(u);
      return { u, id: created[0]!.id };
    };
    const snapshotAt = (u: string, now: Date) => as(u, (tx) => getSnapshot(tx, now, learner(u)));

    it('starts a graduated trace of 14 days, without evidence, with a lesson exposure', async () => {
      const { u, id } = await skipped();
      const base = startKnownTrace(T0, { family: 'meaning', learningDay });
      const row = await traceOf(u, id);
      expect(row).toMatchObject({
        ...asRow(base),
        ...{ state: 'review', stability: 14, lastReviewAt: T0, dueAt: DUE, reps: 0, lapses: 0 },
        ...{ nEff: 0, nEffAt: null, source: 'self_report', createdAt: T0 },
      });
      expect(row.difficulty).toBeGreaterThan(1);
      expect(row.difficulty).toBeLessThan(10);
      expect(row.initialState).toEqual(JSON.parse(JSON.stringify(base)));
      expect(await exposuresOf(u)).toMatchObject([{ item_id: 'k', kind: 'lesson' }]);
      const { traces } = await snapshotAt(u, T0);
      expect(traces).toMatchObject([
        { source: 'self_report', stage: 'mature', startedAt: T0, reviewAt: DUE, missedDays: 0 },
      ]);
    });

    it('leaves an existing trace as it is, and two at once make one', async () => {
      const u = randomUUID();
      clock.set(T0);
      await as(u, (tx) => startTraces(tx, deps, learner(u), [item]));
      const before = await snapshot(u);
      expect(await skip(u, after(HOUR))).toMatchObject({
        created: [],
        existing: [{ source: 'lesson' }],
      });
      expect(await snapshot(u)).toEqual(before);

      const v = randomUUID();
      const both = await Promise.all([skip(v, T0, slowly), skip(v, T0, slowly)]);
      expect(both.map((r) => r.created.length).sort()).toEqual([0, 1]);
      for (const r of both)
        expect([...r.created, ...r.existing]).toMatchObject([{ source: 'self_report' }]);
      expect(await tracesOf(v)).toHaveLength(1);
      expect(await exposuresOf(v)).toHaveLength(1);
    });

    it('an answer from before the start is saved and schedules nothing (AC5)', async () => {
      const { u, id } = await skipped();
      const schedule = async () => {
        // The evidence grows (W07-4); everything else must stay.
        return { ...(await traceOf(u, id)), nEff: null, nEffAt: null, updatedAt: null };
      };
      const start = await schedule();
      const early = [
        answer(id, { occurredAt: after(-1), result: 'wrong' }),
        answer(id, { occurredAt: after(-HOUR) }),
        answer(id, { occurredAt: after(-2 * HOUR), mode: 'mc' }),
      ];
      const { outcomes, events } = await review(u, early);
      expect(outcomes.map((o) => o.status)).toEqual(['recorded', 'recorded', 'recorded']);
      expect(outcomes[0]).toMatchObject({ correct: false, stage: 'mature', reviewAt: DUE });
      expect(events.map((e) => e.type)).toEqual(Array(3).fill('ReviewRecorded'));
      for (const e of events) expect(e.payload).toMatchObject({ countsForScheduling: false });
      expect(await schedule()).toEqual(start);
      expect(await eventsOf(u)).toMatchObject([
        { mode: 'mc', countsForScheduling: false },
        { mode: 'typed', countsForScheduling: false, preS: null, postS: null },
        { mode: 'typed', countsForScheduling: false, preS: null, postS: null },
      ]);

      // Exactly at the start it counts, and a rebuild leaves the early ones out.
      await review(u, [answer(id, { occurredAt: after(15 * DAY) })], after(15 * DAY));
      await review(u, [answer(id, { occurredAt: T0, result: 'wrong' })], after(15 * DAY));
      const steps = play(
        [
          { at: T0, grade: 'again' },
          { at: after(15 * DAY), grade: 'good' },
        ],
        { base: startKnownTrace(T0, { family: 'meaning', learningDay }) },
      );
      expect(await traceOf(u, id)).toMatchObject(asRow(last(steps)));
    });

    it('a missed first check goes on like any miss, and counts the missed days from there (AC6)', async () => {
      const { u, id } = await skipped();
      // Missed in another tab before the kanji was skipped: no missed day.
      await review(u, [answer(id, { occurredAt: after(-1), result: 'wrong' })]);
      let at = DUE;
      for (const missedDays of [0, 1, 2, 3]) {
        const { traces } = await snapshotAt(u, at);
        expect(traces).toMatchObject([{ missedDays, state: 'graduated' }]);
        expect(traces[0]!.reviewAt <= at).toBe(true);
        await review(u, [answer(id, { occurredAt: at, result: 'wrong' })], at);
        at = (await snapshotAt(u, at)).traces[0]!.reviewAt;
        expect(at <= after(20 * DAY)).toBe(true);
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
      expect(retry.outcomes).toEqual([
        { ...first.outcomes[0], status: 'duplicate', graduated: false },
      ]);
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
      expect(alone).toEqual({
        outcomes: [{ ...first, status: 'duplicate', graduated: false }],
        events: [],
      });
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
          outcomes: [{ ...first.outcomes[0], status: 'duplicate', graduated: false }],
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

    it.each([
      ['wrong, then correct', ['wrong', 'correct']],
      ['correct, then wrong', ['correct', 'wrong']],
    ] as const)(
      'two typed answers clamped to one time on one trace count in batch order: %s',
      async (_name, results) => {
        const u = randomUUID();
        const [id] = await lesson(u);
        // Raw times in the opposite order; both are clamped to the receive time.
        const at = after(HOUR);
        const answers = results.map((result, i) =>
          answer(id!, { result, occurredAt: after((5 - i) * HOUR) }),
        );
        const { outcomes } = await review(u, answers, at);
        expect(statuses(outcomes)).toEqual(['recorded', 'recorded']);
        const steps = play(results.map((r) => ({ at, grade: r === 'correct' ? 'good' : 'again' })));
        const now = await traceOf(u, id!);
        expect(now).toMatchObject({ ...asRow(last(steps)), replayedAt: at });
        const stored = await eventsOf(u);
        expect(stored.map(figures)).toEqual(steps.map(asFigures));
        // No time has passed since the review before it.
        expect(stored[1]!.preR).toBe(1);
      },
    );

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

  describe('W07-3: rebuild', () => {
    /** `n` days and 10 minutes after the lesson. */
    const day = (n: number) => after(n * DAY + 10 * MIN);
    const typed = (id: string, at: Date, grade: Grade = 'good') =>
      answer(id, { occurredAt: at, result: grade === 'good' ? 'correct' : 'wrong' });
    const good = (at: Date): Fact => ({ at, grade: 'good' });
    const again = (at: Date): Fact => ({ at, grade: 'again' });

    interface Setup {
      readonly retention?: number;
      readonly loadCheckpoint?: LoadCheckpoint;
    }
    /** One batch received at `receivedAt`, with a clock of its own. */
    const batchAt =
      (userId: string, receivedAt: Date, answers: readonly ReviewAnswer[], setup: Setup = {}) =>
      (tx: UserTx) => {
        const { retention, loadCheckpoint } = setup;
        const own: MemoryDeps = {
          ...deps,
          clock: createFakeClock(receivedAt),
          ...(loadCheckpoint && { loadCheckpoint }),
        };
        return recordReviews(tx, own, learner(userId, retention), batchOf(answers));
      };
    const send = (
      userId: string,
      receivedAt: Date,
      answers: readonly ReviewAnswer[],
      setup: Setup = {},
    ) => as(userId, batchAt(userId, receivedAt, answers, setup));

    /** A graduated trace with a Good on day 0 and on day 3, each received at once. */
    const graduated = async () => {
      const u = randomUUID();
      const [id] = await lesson(u);
      await send(u, day(0), [typed(id!, day(0))]);
      await send(u, day(3), [typed(id!, day(3))]);
      return { u, id: id! };
    };
    const eventAt = async (userId: string, at: Date) =>
      (await eventsOf(userId)).find((e) => e.occurredAt.getTime() === at.getTime())!;

    describe('AC1: direct apply or rebuild', () => {
      it.each([
        ['rebuilds for', '1 ms older than', -1, true],
        ['rebuilds for', 'at the same time as', 0, true],
        ['applies directly', '1 ms newer than', 1, false],
      ])('%s a typed answer %s the last typed one', async (_what, _name, ms, rebuilt) => {
        const u = randomUUID();
        const [id] = await lesson(u);
        const [first, second] = [day(0), new Date(day(0).getTime() + ms)];
        await send(u, after(HOUR), [typed(id!, first)]);
        const { outcomes } = await send(u, after(2 * HOUR), [typed(id!, second, 'again')]);
        expect(statuses(outcomes)).toEqual(['recorded']);
        const facts = ms < 0 ? [again(second), good(first)] : [good(first), again(second)];
        expect(await traceOf(u, id!)).toMatchObject({
          ...asRow(last(play(facts))),
          replayedAt: rebuilt ? after(2 * HOUR) : null,
          updatedAt: after(2 * HOUR),
        });
      });

      it.each(['good', 'again'] as const)(
        'a late multiple-choice answer (%s) never triggers one',
        async (grade) => {
          const { u, id } = await graduated();
          const before = await traceOf(u, id);
          const late = { ...typed(id, day(1), grade), mode: 'mc' as const };
          const { outcomes, events } = await send(u, day(4), [late]);
          expect(statuses(outcomes)).toEqual(['recorded']);
          expect(events.map((e) => e.type)).toEqual(['ReviewRecorded']);
          // Only its evidence counts (W07-4): 0.5, faded from day 1 to the last answer on day 3.
          expect(await traceOf(u, id)).toEqual({
            ...before,
            nEff: expect.closeTo(before.nEff + 0.5 * Math.exp(-2 / 60), 9) as number,
            updatedAt: day(4),
          });
          expect(before.replayedAt).toBeNull();
          expect(await eventAt(u, day(1))).toMatchObject({
            countsForScheduling: false,
            preR: null,
          });
        },
      );

      it('a typed answer older than the last multiple-choice one applies directly', async () => {
        const u = randomUUID();
        const [id] = await lesson(u);
        await send(u, day(1), [{ ...typed(id!, day(1)), mode: 'mc' }]);
        await send(u, day(1), [typed(id!, day(0))]);
        expect(await traceOf(u, id!)).toMatchObject({
          ...asRow(last(play([good(day(0))]))),
          replayedAt: null,
        });
      });
    });

    describe('AC3: what a rebuild reads and writes', () => {
      it('a late answer in a later batch gives the trace of in-order delivery', async () => {
        const { u, id } = await graduated();
        const { outcomes } = await send(u, day(4), [typed(id, day(2), 'again')]);
        const trace = last(play([good(day(0)), again(day(2)), good(day(3))]));
        expect(await traceOf(u, id)).toMatchObject({
          ...asRow(trace),
          schedulerVersion: SCHEDULER_VERSION,
          replayedAt: day(4),
          updatedAt: day(4),
        });
        expect(outcomes).toMatchObject([
          { status: 'recorded', grade: 'again', stage: specStage(trace), dueAt: trace.dueAt },
        ]);
      });

      it('two late answers and a new one in the same batch', async () => {
        const { u, id } = await graduated();
        const answers = [typed(id, day(5)), typed(id, day(2), 'again'), typed(id, day(1), 'again')];
        const { outcomes } = await send(u, day(6), answers);
        const all = play([good(day(0)), again(day(1)), again(day(2)), good(day(3)), good(day(5))]);
        const trace = last(all);
        expect(await traceOf(u, id)).toMatchObject({ ...asRow(trace), replayedAt: day(6) });
        expect(outcomes).toMatchObject(
          answers.map(() => ({ status: 'recorded', stage: specStage(trace), dueAt: trace.dueAt })),
        );
        // The second late answer builds on the first, and the new one on the rebuilt trace.
        for (const i of [1, 2, 4])
          expect(figures(await eventAt(u, all[i]!.at))).toEqual(asFigures(all[i]!));
      });

      it('changes no stored event: every earlier row stays the same byte for byte', async () => {
        const { u, id } = await graduated();
        await send(u, day(3), [{ ...typed(id, day(1), 'again'), mode: 'mc' }]);
        const before = (await snapshot(u))['memory.review_event']!;
        expect(before).toHaveLength(3);
        await send(u, day(4), [typed(id, day(2), 'again')]);
        const now = (await snapshot(u))['memory.review_event']!;
        expect(now).toHaveLength(4);
        expect(now.filter((row) => before.includes(row))).toEqual(before);
      });

      it('stores the state just before and after the late answer at its place', async () => {
        const { u, id } = await graduated();
        await send(u, day(4), [typed(id, day(2), 'again')]);
        const [, late] = play([good(day(0)), again(day(2))]);
        const stored = await eventAt(u, day(2));
        expect(figures(stored)).toEqual(asFigures(late!));
        // S after the first Good is w[2]; two days have passed.
        expect(stored.preR).toBeCloseTo(specR(2, FAMILY_PARAMS.meaning.w[2]!, 'meaning'), 6);
        expect(stored).toMatchObject({ receivedAt: day(4), countsForScheduling: true });
      });

      it('a late answer that turns out to be the first one has no state before it', async () => {
        const u = randomUUID();
        const [id] = await lesson(u);
        await send(u, day(2), [typed(id!, day(2))]);
        await send(u, day(3), [typed(id!, day(0), 'again')]);
        const steps = play([again(day(0)), good(day(2))]);
        const stored = await eventAt(u, day(0));
        expect(figures(stored)).toEqual(asFigures(steps[0]!));
        expect(stored).toMatchObject({ preS: null, preD: null, preR: null });
        expect(await traceOf(u, id!)).toMatchObject(asRow(last(steps)));
      });

      it('leaves out multiple choice and events received before the trace was created', async () => {
        const u = randomUUID();
        const [id] = await lesson(u);
        // Received exactly when the trace was created: this one counts.
        await send(u, T0, [typed(id!, T0)]);
        await send(u, day(1), [{ ...typed(id!, day(1), 'again'), mode: 'mc' }]);
        await send(u, day(3), [typed(id!, day(3))]);
        const [first] = await eventsOf(u);
        await as(u, (tx) =>
          reviewEventRepo.insert(tx, {
            ...first!,
            id: newId(),
            idempotencyKey: randomUUID(),
            grade: 'again',
            occurredAt: after(-HOUR),
            receivedAt: after(-1),
          }),
        );
        await send(u, day(4), [typed(id!, day(2), 'again')]);
        expect(await traceOf(u, id!)).toMatchObject(
          asRow(last(play([good(T0), again(day(2)), good(day(3))]))),
        );
      });

      it('starts from the stored creation state, here one that already has S and D', async () => {
        const u = randomUUID();
        const id = newId();
        const base: Trace = {
          state: 'graduated',
          step: 'typed',
          memory: {
            stability: 14,
            difficulty: 5,
            lastReviewAt: T0,
            dueAt: after(14 * DAY),
            reps: 0,
            lapses: 0,
          },
          dueAt: after(14 * DAY),
          cameBack: false,
        };
        await as(u, (tx) =>
          traceRepo.insertNew(tx, {
            id,
            itemType: 'kanji',
            itemId: 'known',
            facet: 'meaning',
            state: 'review',
            stability: 14,
            difficulty: 5,
            lastReviewAt: T0,
            dueAt: base.dueAt,
            reps: 0,
            lapses: 0,
            learningStep: 'typed',
            cameBack: false,
            nEff: 0,
            nEffAt: null,
            priorP: null,
            source: 'self_report',
            initialState: JSON.parse(JSON.stringify(base)) as Record<string, unknown>,
            schedulerVersion: SCHEDULER_VERSION,
            createdAt: T0,
            replayedAt: null,
            updatedAt: T0,
          }),
        );
        await send(u, day(8), [typed(id, day(8))]);
        await send(u, day(9), [typed(id, day(4), 'again')]);
        const steps = play([again(day(4)), good(day(8))], { base });
        expect(await traceOf(u, id)).toMatchObject({ ...asRow(last(steps)), replayedAt: day(9) });
        expect(figures(await eventAt(u, day(4)))).toEqual(asFigures(steps[0]!));
      });

      it('a later direct apply leaves replayed_at alone; so does a retry', async () => {
        const { u, id } = await graduated();
        const late = typed(id, day(2), 'again');
        await send(u, day(4), [late]);
        await send(u, day(7), [typed(id, day(7))]);
        expect(await traceOf(u, id)).toMatchObject({ replayedAt: day(4), updatedAt: day(7) });
        const before = await snapshot(u);
        const { outcomes, events } = await send(u, day(8), [late]);
        expect(statuses(outcomes)).toEqual(['duplicate']);
        expect(events).toEqual([]);
        expect(await snapshot(u)).toEqual(before);
      });

      // W07-4: a late answer adds its weight, faded to n_eff_at; the rebuild recomputes nothing.
      it('does not recompute n_eff or touch prior_p and the creation state', async () => {
        const { u, id } = await graduated();
        const kept = { nEff: 1.5, nEffAt: day(3), priorP: 0.25 };
        await as(u, async (tx) => {
          const [row] = await traceRepo.lockByIds(tx, [id]);
          await traceRepo.update(tx, id, { ...row!, ...kept });
        });
        const { initialState, createdAt, source } = await traceOf(u, id);
        await send(u, day(4), [typed(id, day(2), 'again')]);
        expect(await traceOf(u, id)).toMatchObject({
          ...kept,
          nEff: expect.closeTo(1.5 + Math.exp(-1 / 60), 9) as number,
          initialState,
          createdAt,
          source,
          replayedAt: day(4),
        });
      });

      it('a changed retention moves only the due date (Q2)', async () => {
        const facts = [good(day(0)), again(day(2)), good(day(3)), good(day(10))];
        const rebuiltWith = async (retention: number) => {
          const { u, id } = await graduated();
          await send(u, day(10), [typed(id, day(10))]);
          await send(u, day(11), [typed(id, day(2), 'again')], { retention });
          const row = await traceOf(u, id);
          expect(row).toMatchObject(asRow(last(play(facts, { retention }))));
          return row;
        };
        const [usual, relaxed] = [await rebuiltWith(0.9), await rebuiltWith(0.8)];
        expect(relaxed.dueAt!.getTime()).toBeGreaterThan(usual.dueAt!.getTime());
        const { id, itemId } = usual;
        expect({ ...relaxed, id, itemId, dueAt: usual.dueAt }).toEqual(usual);
      });
    });

    describe('Q1: equal occurred_at', () => {
      it.each(['good', 'again'] as const)(
        'counts by received_at before ID (received first: %s)',
        async (firstGrade) => {
          const u = randomUUID();
          const [id] = await lesson(u);
          const at = day(1);
          const secondGrade = firstGrade === 'good' ? 'again' : 'good';
          // The one received later is saved first, so it has the lower ID.
          const later = await send(u, day(3), [typed(id!, at, secondGrade)]);
          const earlier = await send(u, day(2), [typed(id!, at, firstGrade)]);
          expect(
            known(later.outcomes[0]).reviewEventId < known(earlier.outcomes[0]).reviewEventId,
          ).toBe(true);
          const steps = play([
            { at, grade: firstGrade },
            { at, grade: secondGrade },
          ]);
          expect(await traceOf(u, id!)).toMatchObject(asRow(last(steps)));
          // The late one belongs first, so there is nothing before it.
          const stored = (await eventsOf(u)).find((e) => e.grade === firstGrade)!;
          expect(figures(stored)).toEqual(asFigures(steps[0]!));
        },
      );
    });

    describe('AC4: checkpoint port', () => {
      const asOf = day(10);
      const checkpoint: Trace = {
        state: 'graduated',
        step: 'typed',
        memory: {
          stability: 10,
          difficulty: 5,
          lastReviewAt: day(8),
          dueAt: day(18),
          reps: 4,
          lapses: 1,
        },
        dueAt: day(18),
        cameBack: false,
      };
      /** Stored: 1 ms before as_of (received after it), exactly at as_of, and 5 days after. */
      const withHistory = async () => {
        const u = randomUUID();
        const [id] = await lesson(u);
        await send(u, day(1), [typed(id!, day(1))]);
        await send(u, day(12), [
          typed(id!, new Date(asOf.getTime() - 1), 'again'),
          typed(id!, asOf),
        ]);
        await send(u, day(15), [typed(id!, day(15))]);
        const asked: string[] = [];
        const loadCheckpoint: LoadCheckpoint = (_tx, traceId) => {
          asked.push(traceId);
          return Promise.resolve({ asOf, trace: checkpoint });
        };
        return { u, id: id!, asked, loadCheckpoint };
      };

      it('applies exactly the events from as_of on, and ignores an older one received later', async () => {
        const { u, id, asked, loadCheckpoint } = await withHistory();
        await send(u, day(16), [typed(id, day(13), 'again')], { loadCheckpoint });
        const steps = play([good(asOf), again(day(13)), good(day(15))], { base: checkpoint });
        expect(await traceOf(u, id)).toMatchObject({ ...asRow(last(steps)), replayedAt: day(16) });
        expect(figures(await eventAt(u, day(13)))).toEqual(asFigures(steps[1]!));
        expect(asked).toEqual([id]);
      });

      it('a late answer exactly at as_of is applied, after the stored one', async () => {
        const { u, id, loadCheckpoint } = await withHistory();
        await send(u, day(16), [typed(id, asOf, 'again')], { loadCheckpoint });
        const facts = [good(asOf), again(asOf), good(day(15))];
        expect(await traceOf(u, id)).toMatchObject(asRow(last(play(facts, { base: checkpoint }))));
      });

      it('a late answer older than as_of is stored without figures; the trace is the checkpoint’s', async () => {
        const { u, id, loadCheckpoint } = await withHistory();
        const { outcomes, events } = await send(u, day(16), [typed(id, day(9), 'again')], {
          loadCheckpoint,
        });
        expect(statuses(outcomes)).toEqual(['recorded']);
        expect(ofType(events, 'ReviewRecorded')).toHaveLength(1);
        expect(await eventAt(u, day(9))).toMatchObject({
          countsForScheduling: true,
          preS: null,
          preD: null,
          preR: null,
          postS: null,
          postD: null,
        });
        const steps = play([good(asOf), good(day(15))], { base: checkpoint });
        expect(await traceOf(u, id)).toMatchObject({ ...asRow(last(steps)), replayedAt: day(16) });
      });

      it('a port that has none gives the rebuild from the creation state', async () => {
        const { u, id } = await graduated();
        await send(u, day(4), [typed(id, day(2), 'again')], {
          loadCheckpoint: () => Promise.resolve(null),
        });
        const facts = [good(day(0)), again(day(2)), good(day(3))];
        expect(await traceOf(u, id)).toMatchObject(asRow(last(play(facts))));
      });

      it('is not asked for a direct apply or for multiple choice', async () => {
        const { u, id, asked, loadCheckpoint } = await withHistory();
        const mc = { ...typed(id, day(13)), mode: 'mc' as const };
        await send(u, day(17), [mc, typed(id, day(17))], { loadCheckpoint });
        expect(asked).toEqual([]);
        expect((await traceOf(u, id)).replayedAt).toBeNull();
      });
    });

    describe('AC5: two transactions at once', () => {
      // Each answer: its time, grade and receive time. `a` belongs before `b` in both cases.
      const cases = [
        ['different times', [day(2), 'again', day(6)], [day(4), 'good', day(5)]],
        ['equal times', [day(4), 'again', day(5)], [day(4), 'good', day(6)]],
      ] as const;
      it.each(
        cases.flatMap(([name, a, b]) => [
          [name, 'the earlier answer', a, b, true] as const,
          [name, 'the later answer', a, b, false] as const,
        ]),
      )('%s, %s commits first: the trace of in-order delivery', async (_n, _w, a, b, aFirst) => {
        const u = randomUUID();
        const [id] = await lesson(u);
        await send(u, day(0), [typed(id!, day(0))]);
        const [sendA, sendB] = [a, b].map(([at, grade, receivedAt]) =>
          batchAt(u, receivedAt, [typed(id!, at, grade)]),
        );
        const results = await (aFirst ? overlap(u, sendA!, sendB!) : overlap(u, sendB!, sendA!));
        expect(results.flatMap((r) => statuses(r.outcomes))).toEqual(['recorded', 'recorded']);
        const facts = [good(day(0)), { at: a[0], grade: a[1] }, { at: b[0], grade: b[1] }];
        const direct = aFirst && a[0] < b[0];
        expect(await traceOf(u, id!)).toMatchObject({
          ...asRow(last(play(facts))),
          replayedAt: direct ? null : (aFirst ? b : a)[2],
        });
        expect(await eventsOf(u)).toHaveLength(3);
      });

      it('a batch received earlier but saved last moves neither replayed_at nor updated_at back', async () => {
        const { u, id } = await graduated();
        await send(u, day(6), [typed(id, day(2))]);
        await send(u, day(5), [typed(id, day(1))]);
        expect(await traceOf(u, id)).toMatchObject({
          reps: 4,
          replayedAt: day(6),
          updatedAt: day(6),
        });
      });
    });

    describe('AC6: one TraceStageChanged per rebuild', () => {
      it('goes from the stage before the late answer to the stage after the rebuild', async () => {
        const { u, id } = await graduated();
        const steps = play([good(day(0)), again(day(2)), good(day(3))]);
        // The replay itself passes through Learning; that must not show.
        expect(steps.map((s) => specStage(s.after))).toEqual(['young', 'learning', 'young']);
        const { outcomes, events } = await send(u, day(4), [typed(id, day(2), 'again')]);
        const { reviewEventId } = known(outcomes[0]);
        expect(events.map((e) => e.type)).toEqual(['ReviewRecorded', 'TraceStageChanged']);
        const { itemId } = await traceOf(u, id);
        const subject = {
          userId: u,
          reviewEventId,
          traceId: id,
          itemType: 'kanji',
          itemId,
          facet: 'meaning',
          occurredAt: day(2).toISOString(),
        };
        expect(ofType(events, 'ReviewRecorded')).toMatchObject([
          { ...subject, grade: 'again', receivedAt: day(4).toISOString() },
        ]);
        expect(ofType(events, 'TraceStageChanged')).toEqual([
          { ...subject, from: 'mature', to: 'young' },
        ]);
        for (const e of events) {
          const envelope = { ...toEnvelope(e), schemaVersion: 1 };
          expect(parseEvent(envelope).payload).toEqual(e.payload);
        }
      });

      it('none when the rebuild ends in the same stage', async () => {
        const { u, id } = await graduated();
        const steps = play([good(day(0)), good(day(1)), good(day(3))]);
        expect(specStage(last(steps))).toBe('mature');
        const { events } = await send(u, day(4), [typed(id, day(1))]);
        expect(events.map((e) => e.type)).toEqual(['ReviewRecorded']);
        expect((await traceOf(u, id)).replayedAt).toEqual(day(4));
      });

      it('two late answers in one batch: one event for each rebuild', async () => {
        const { u, id } = await graduated();
        const one = last(play([good(day(0)), again(day(1)), good(day(3))]));
        const two = last(play([good(day(0)), again(day(1)), again(day(2)), good(day(3))]));
        expect([one, two].map(specStage)).toEqual(['young', 'learning']);
        const { outcomes, events } = await send(u, day(4), [
          typed(id, day(1), 'again'),
          typed(id, day(2), 'again'),
        ]);
        const ids = outcomes.map((o) => known(o).reviewEventId);
        expect(ofType(events, 'TraceStageChanged')).toMatchObject([
          { reviewEventId: ids[0], from: 'mature', to: 'young' },
          { reviewEventId: ids[1], from: 'young', to: 'learning' },
        ]);
      });
    });

    describe('all or nothing', () => {
      it.each([
        ['reading the history', /select[\s\S]*from\s+memory\.review_event\b/i],
        ['storing the late event', /insert\s+into\s+memory\.review_event\b/i],
        ['moving the trace', /update\s+memory\.memory_trace\b/i],
      ])('a failure after %s leaves nothing', async (_name, pattern) => {
        const { u, id } = await graduated();
        const before = await snapshot(u);
        const late = batchAt(u, day(4), [typed(id, day(2), 'again')]);
        await expect(
          as(u, (tx) => late(afterStatement(tx, pattern, failAt(1)))),
        ).rejects.toBeInstanceOf(Injected);
        expect(await snapshot(u)).toEqual(before);

        // The same batch then saves in full.
        expect(statuses((await as(u, late)).outcomes)).toEqual(['recorded']);
        const facts = [good(day(0)), again(day(2)), good(day(3))];
        expect(await traceOf(u, id)).toMatchObject(asRow(last(play(facts))));
      });
    });

    describe('W09-5: practice', () => {
      const practice = (id: string, at: Date, grade: Grade = 'again') => ({
        ...typed(id, at, grade),
        practice: true,
      });

      // Evidence (W07-4): weight 1, and what is older fades over 60 days to the newest answer.
      it.each([
        ['after the last answer', 4, (n: number) => n * Math.exp(-1 / 60) + 1],
        ['at the time of the last answer', 3, (n: number) => n + 1],
        ['late', 1, (n: number) => n + Math.exp(-2 / 60)],
      ])('%s: is stored, but changes only the evidence', async (_name, when, nEff) => {
        for (const grade of ['again', 'good'] as const) {
          const { u, id } = await graduated();
          // What a counting answer or a rebuild would overwrite.
          await q(`UPDATE memory.memory_trace SET scheduler_version = 'older' WHERE id = $1`, [id]);
          const before = await traceOf(u, id);
          const sent = practice(id, day(when), grade);
          const { outcomes, events } = await send(u, day(5), [sent]);
          expect(await traceOf(u, id)).toEqual({
            ...before,
            nEff: expect.closeTo(nEff(before.nEff), 9) as number,
            nEffAt: day(Math.max(when, 3)),
            updatedAt: day(5),
          });
          const correct = grade === 'good';
          expect(outcomes).toMatchObject([
            { status: 'recorded', correct, grade, graduated: false, dueAt: before.dueAt },
          ]);
          expect(events.map((e) => e.type)).toEqual(['ReviewRecorded']);
          expect(events[0]!.payload).toMatchObject({ grade, countsForScheduling: false });

          const stored = (await eventsOf(u)).find((e) => e.idempotencyKey === sent.idempotencyKey)!;
          const [s, d] = [f32(before.stability), f32(before.difficulty)];
          expect(figures(stored)).toEqual({
            occurredAt: day(when),
            preS: s,
            preD: d,
            postS: s,
            postD: d,
          });
          expect(stored).toMatchObject({
            mode: 'typed',
            correct,
            grade,
            countsForScheduling: false,
          });
          if (when < 3) expect(stored.preR).toBeNull();
          else expect(stored.preR).toBeCloseTo(specR(when - 3, before.stability!, 'meaning'), 6);
        }
      });

      it('is no part of a rebuild, from an earlier batch or the same one', async () => {
        const { u, id } = await graduated();
        await send(u, day(4), [practice(id, day(1))]);
        await send(u, day(5), [practice(id, day(1.5)), typed(id, day(2), 'again')]);
        const trace = last(play([good(day(0)), again(day(2)), good(day(3))]));
        expect(await traceOf(u, id)).toMatchObject({ ...asRow(trace), replayedAt: day(5) });
      });

      it('a miss and its repeat end in one trace, in any order of delivery', async () => {
        const expected = asRow(last(play([good(day(0)), again(day(3))])));
        for (const order of [
          [0, 1, 2],
          [0, 2, 1],
          [1, 0, 2],
          [1, 2, 0],
          [2, 0, 1],
          [2, 1, 0],
        ]) {
          const u = randomUUID();
          const [id] = await lesson(u);
          const answers = [
            typed(id!, day(0)),
            typed(id!, day(3), 'again'),
            practice(id!, new Date(day(3).getTime() + 2 * MIN)),
          ];
          for (const [i, n] of order.entries()) await send(u, day(4 + i), [answers[n]!]);
          expect(await traceOf(u, id!), `order ${order}`).toMatchObject(expected);
        }
      });

      it('with a key sent twice the first saved answer decides', async () => {
        for (const first of [true, false]) {
          const { u, id } = await graduated();
          const sent = { ...typed(id, day(4), 'again'), practice: first };
          await send(u, day(4), [sent]);
          expect((await eventAt(u, day(4))).countsForScheduling).toBe(!first);
          const before = await snapshot(u);
          const { outcomes } = await send(u, day(5), [{ ...sent, practice: !first }]);
          expect(statuses(outcomes)).toEqual(['duplicate']);
          expect(await snapshot(u)).toEqual(before);
        }
      });
    });

    it('property: any delivery order ends in the trace of in-order delivery', async () => {
      const step = fc.record({
        // Zero gaps give equal times; those count in the order they were received.
        gap: fc.oneof(
          fc.constant(0),
          fc.integer({ min: 1, max: 30 * MIN }),
          fc.integer({ min: 12 * HOUR, max: 20 * DAY }),
        ),
        mode: fc.constantFrom('mc', 'typed', 'typed'),
        grade: fc.constantFrom<Grade>('good', 'again'),
        /** Where this answer falls in the delivery. */
        delivery: fc.nat(1000),
        endsBatch: fc.boolean(),
      });
      await fc.assert(
        fc.asyncProperty(fc.array(step, { minLength: 2, maxLength: 7 }), async (steps) => {
          const u = randomUUID();
          const [id] = await lesson(u);
          let ms = T0.getTime();
          const delivered = steps
            .map((s) => ({ ...s, at: new Date((ms += s.gap)) }))
            .sort((a, b) => a.delivery - b.delivery);
          let batch: ReviewAnswer[] = [];
          for (const [i, s] of delivered.entries()) {
            batch.push({ ...typed(id!, s.at, s.grade), mode: s.mode });
            if (!s.endsBatch && i < delivered.length - 1) continue;
            await send(u, after(200 * DAY + i), batch);
            batch = [];
          }
          // The sort is stable, so equal times keep their delivery order.
          const inOrder = [...delivered].sort((a, b) => a.at.getTime() - b.at.getTime());
          expect(await traceOf(u, id!)).toMatchObject(asRow(last(play(inOrder))));
        }),
        { numRuns: 15 },
      );
    }, 60_000);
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
