// W07-5 AC3 and AC4: `recordReviews` over random deliveries, against Postgres as kizuna_app. Spec:
// memory.md §7.5 (save once; concurrency and out-of-order answers), §4.4 (n_eff). However the
// answers arrive, the traces must equal two references: an in-order delivery to a second user, and
// the pure flow over the same answers. The pure properties are in packages/memory.
//
// Equal times count by received_at and then event ID (W07-3 Q1a), and a time ahead of the server is
// clamped to received_at. Both depend on the delivery, so the expected order comes from the stored
// events, which are first checked against what was sent.
import { randomUUID } from 'node:crypto';
import { createFakeClock, createIdGenerator, createSeededRng, noopLogger } from '@kizuna/kernel';
import {
  getOrCreateEngineVersionSet,
  runCommand,
  withUserTx,
  type UserTx,
} from '@kizuna/kernel/db';
import {
  applyAnswer,
  FACET_FAMILIES,
  recordReviews,
  SCHEDULER_VERSION,
  startKnownTrace,
  startTrace,
  startTraces,
  type Facet,
  type LearningDay,
  type MemoryDeps,
  type ReviewAnswer,
  type ReviewOutcome,
} from '@kizuna/memory';
import fc from 'fast-check';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { skipReason, startTestDatabase, type TestDatabase } from './harness.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const YEAR = 365 * DAY;

/** The lesson, and the start of every session: no answer counts as older than T0 − 24 h. */
const T0 = new Date('2026-12-10T09:00:00.000Z');
const EARLIEST = T0.getTime() - DAY;
/** Every batch is received after this, and every answer with a right clock was given before it. */
const RECEIVED = T0.getTime() + 40 * YEAR;
/** Learning days start at 04:00 UTC here. */
const learningDay: LearningDay = (from, n) => {
  const s = new Date(from.getTime() - 4 * HOUR);
  return new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate() + n, 4));
};

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const versions = { grader: 'grader-test-1' };
/** One generator for every batch: IDs ascend in the order they are made, whatever `received_at`. */
const newId = createIdGenerator({ clock: createFakeClock(T0), rng: createSeededRng(75) });
const depsAt = (now: Date): MemoryDeps => ({
  clock: createFakeClock(now),
  newId,
  engineVersions: versions,
});

// ---- Random histories ----

/** What the learner did; `trace` is an index. */
interface Given {
  readonly trace: number;
  /** The client's time, in ms. */
  readonly at: number;
  readonly mode: ReviewAnswer['mode'];
  readonly result: ReviewAnswer['result'];
  readonly hints: number;
  readonly attempt: number;
  readonly practice: boolean;
}
interface Sent extends Given {
  readonly key: string;
}
interface Delivery {
  readonly receivedAt: Date;
  readonly answers: readonly Sent[];
}
interface Learning {
  /** One trace per facet. */
  readonly facets: readonly Facet[];
  readonly retention: number | undefined;
  /** The traces start with "I already know this" instead of a lesson (W10-6). */
  readonly known: boolean;
}

/** Often 0: equal times are where the order of the answers is easiest to get wrong. */
const gap = fc.oneof(
  { arbitrary: fc.constant(0), weight: 3 },
  fc.integer({ min: 1, max: 30 * MIN }),
  fc.integer({ min: 12 * HOUR, max: 40 * DAY }),
  fc.integer({ min: YEAR, max: 3 * YEAR }),
);
/**
 * Typed twice as often as multiple choice; two thirds of the typed answers count as Good. One in
 * three is practice (W09-5), at any place in the history and also in Learning.
 */
const deed = {
  mode: fc.constantFrom<ReviewAnswer['mode']>('typed', 'typed', 'mc'),
  practice: fc.constantFrom(false, false, true),
  how: fc.constantFrom<Pick<Given, 'result' | 'hints' | 'attempt'>>(
    { result: 'correct', hints: 0, attempt: 1 },
    { result: 'correct', hints: 0, attempt: 1 },
    { result: 'correct', hints: 0, attempt: 1 },
    { result: 'correct', hints: 0, attempt: 1 },
    { result: 'wrong', hints: 0, attempt: 1 },
    { result: 'correct', hints: 1, attempt: 1 },
  ),
};
/** Most clocks are right; a slow one is years behind, a fast one is ahead of the server. */
const skew = fc.constantFrom(0, 0, 0, 0, 0, 0, 0, -50 * YEAR, -50 * YEAR, 100 * YEAR);
/** Few values, so receive times tie, and often fall in another order than the deliveries. */
const receivedAt = fc.nat(3).map((n) => new Date(RECEIVED + n * HOUR));
const learning = (traces: number): fc.Arbitrary<Learning> =>
  fc.record({
    facets: fc.array(fc.constantFrom(...FACET_FAMILIES), { minLength: 2, maxLength: traces }),
    retention: fc.constantFrom(undefined, 0.8, 0.95),
    known: fc.boolean(),
  });

/** AC3: 2 to 8 answers on 2 or 3 traces, each delivered once or more, in batches one by one. */
const inTurn = fc
  .record({
    learning: learning(3),
    first: fc.oneof(fc.integer({ min: -DAY, max: 0 }), gap),
    answers: fc.array(
      fc.record({ ...deed, trace: fc.nat(5), gap, skew, extraCopies: fc.constantFrom(0, 0, 1, 2) }),
      { minLength: 2, maxLength: 8 },
    ),
    /** Per copy: its place in the delivery, and whether its batch ends there. */
    slots: fc.array(fc.record({ place: fc.nat(1000), endsBatch: fc.nat(2).map((n) => n === 0) }), {
      minLength: 24,
      maxLength: 24,
    }),
    received: fc.array(receivedAt, { minLength: 24, maxLength: 24 }),
  })
  .map(({ learning: who, first, answers, slots, received }) => {
    let at = T0.getTime() + first;
    const copies = answers.flatMap((a, i) => {
      if (i > 0) at += a.gap;
      const sent: Sent = {
        key: `k${i}`,
        trace: a.trace % who.facets.length,
        at: at + a.skew,
        mode: a.mode,
        practice: a.practice,
        ...a.how,
      };
      return Array.from({ length: 1 + a.extraCopies }, () => sent);
    });
    const batches: Sent[][] = [[]];
    const delivered = copies
      .map((sent, i) => ({ sent, ...slots[i]! }))
      .sort((a, b) => a.place - b.place);
    for (const [i, { sent, endsBatch }] of delivered.entries()) {
      batches.at(-1)!.push(sent);
      if (endsBatch && i < delivered.length - 1) batches.push([]);
    }
    const deliveries = batches.map((b, i): Delivery => ({ answers: b, receivedAt: received[i]! }));
    return { learning: who, deliveries };
  });

const TRACES = 3;
const KEYS = 5;
/**
 * AC4: 2 to 4 batches for one gate, each on some of the traces. A key can come with another trace in
 * another batch: only then can two batches that share no trace meet on a key, each in its own order.
 * What is sent with one key for one trace is always the same answer.
 */
const atOnce = fc
  .record({
    learning: learning(TRACES),
    table: fc.array(
      fc.record({ ...deed, at: fc.oneof(gap, fc.integer({ min: -DAY, max: 0 })), skew }),
      {
        minLength: TRACES * KEYS,
        maxLength: TRACES * KEYS,
      },
    ),
    batches: fc.array(
      fc.record({
        /** Null: any of the traces. */
        only: fc.constantFrom(null, null, null, 0, 1, 2),
        picks: fc.array(fc.record({ key: fc.nat(KEYS - 1), trace: fc.nat(TRACES - 1) }), {
          minLength: 1,
          maxLength: 6,
        }),
        receivedAt,
      }),
      { minLength: 2, maxLength: 4 },
    ),
    /** The second batch sends the first one's keys for another trace, so they meet on keys only. */
    sameKeys: fc.boolean(),
  })
  .map(({ learning: who, table, batches: [first, second, ...rest], sameKeys }) => ({
    learning: who,
    deliveries: [
      ...(sameKeys
        ? [
            { ...first!, only: 0 },
            { ...second!, only: 1, picks: first!.picks },
          ]
        : [first!, second!]),
      ...rest,
    ].map(({ only, picks, receivedAt: received }): Delivery => ({
      receivedAt: received,
      answers: picks.map((pick): Sent => {
        const trace = (only ?? pick.trace) % who.facets.length;
        const { mode, practice, how, at, skew: off } = table[pick.key * TRACES + trace]!;
        const sentAt = T0.getTime() + at + off;
        return { key: `k${pick.key}`, trace, at: sentAt, mode, practice, ...how };
      }),
    })),
  }));

// ---- Spec rules, written out again ----

/** §7.5: at most `received_at`, at least the session start minus 24 h. */
const clamped = (at: number, received: Date) =>
  new Date(Math.min(Math.max(at, EARLIEST), received.getTime()));
/** §4.3: Good is correct on the first try without a hint. */
const gradeOf = (a: Pick<Given, 'result' | 'hints' | 'attempt'>) =>
  a.result === 'correct' && a.hints === 0 && a.attempt === 1 ? 'good' : 'again';
/** §4.4: every answer's weight, faded over 60 days to the newest one. */
const evidence = (answers: readonly { mode: string; at: Date }[]) => {
  const newest = Math.max(...answers.map((a) => a.at.getTime()));
  const weight = (mode: string) => (mode === 'typed' ? 1 : 0.5);
  return answers.reduce(
    (sum, a) => sum + weight(a.mode) * Math.exp((a.at.getTime() - newest) / (60 * DAY)),
    0,
  );
};

interface StoredEvent extends pg.QueryResultRow {
  id: string;
  key: string;
  trace_id: string;
  occurred_at: Date;
  received_at: Date;
  mode: string;
  counts_for_scheduling: boolean;
  correct: boolean;
  grade: string;
}
/** Q1a: occurred_at, then received_at, then ID (three stable sorts). */
const inReplayOrder = (events: readonly StoredEvent[]) =>
  [...events]
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .sort((a, b) => a.received_at.getTime() - b.received_at.getTime())
    .sort((a, b) => a.occurred_at.getTime() - b.occurred_at.getTime());

const reason = skipReason();
if (reason) console.warn(`[persistence] skipping memory-properties test: ${reason}`);

describe.skipIf(reason !== undefined)('memory properties (W07-5)', () => {
  let db: TestDatabase;
  let app: pg.Pool;

  const q = async <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    (await db.pool.query<T>(sql, values)).rows;
  const as = <T>(userId: string, fn: (tx: UserTx) => Promise<T>) => withUserTx(app, { userId }, fn);

  interface User {
    readonly learner: { userId: string; retention: number | undefined; learningDay: LearningDay };
    /** Trace IDs by index. */
    readonly traces: readonly string[];
  }
  /** A new user whose lesson at T0 starts one trace per facet. */
  const newUser = async ({ facets, retention, known }: Learning): Promise<User> => {
    const learner = { userId: randomUUID(), retention, learningDay };
    const items = facets.map((facet, i) => ({
      itemType: 'kanji' as const,
      itemId: `item-${i}`,
      facet,
    }));
    const { created } = await as(learner.userId, (tx) =>
      startTraces(tx, depsAt(T0), learner, items, known ? { source: 'self_report' } : {}),
    );
    return { learner, traces: created.map((c) => c.id) };
  };

  /** One batch in its own transaction, its events in the outbox. `wrap` may slow the queries. */
  const deliver = (
    { learner, traces }: User,
    { receivedAt: received, answers }: Delivery,
    wrap = (tx: UserTx) => tx,
  ) =>
    runCommand(
      { pool: app, logger: noopLogger, dispatcher: { dispatch: async () => undefined } },
      { userId: learner.userId },
      async (tx, emit) => {
        const { outcomes, events } = await recordReviews(wrap(tx), depsAt(received), learner, {
          sessionId: newId(),
          sessionStartedAt: T0,
          answers: answers.map((a): ReviewAnswer => ({
            idempotencyKey: a.key,
            traceId: traces[a.trace]!,
            mode: a.mode,
            practice: a.practice,
            occurredAt: new Date(a.at),
            exerciseType: 'E1',
            exerciseSpecHash: new Uint8Array([1]),
            result: a.result,
            attempt: a.attempt,
            hints: a.hints,
            responseRaw: null,
            responseNorm: null,
            latencyMs: null,
            errorClasses: [],
            confusedWith: null,
            experimentArm: null,
          })),
        });
        for (const event of events) await emit(event);
        return outcomes;
      },
    );

  const eventsOf = (userId: string) =>
    q<StoredEvent>(
      `SELECT id, idempotency_key AS key, trace_id, occurred_at, received_at,
              mode, counts_for_scheduling, correct, grade
         FROM memory.review_event WHERE user_id = $1`,
      [userId],
    );
  /** Every trace column except those that must differ, by item; `n_eff` apart. */
  const tracesOf = async (userId: string) =>
    (
      await q<{ n_eff: number }>(
        'SELECT * FROM memory.memory_trace WHERE user_id = $1 ORDER BY item_id',
        [userId],
      )
    ).map(({ n_eff: nEff, ...row }) => {
      const columns: Record<string, unknown> = { ...row };
      for (const name of ['id', 'user_id', 'replayed_at', 'updated_at']) {
        expect(columns).toHaveProperty(name);
        delete columns[name];
      }
      return { nEff, columns };
    });

  /** AC3's claim, once every delivery is in. */
  const expectOneResult = async (
    who: Learning,
    user: User,
    deliveries: readonly Delivery[],
    outcomes: readonly ReviewOutcome[],
  ) => {
    const { userId } = user.learner;
    const sent = deliveries.flatMap((d) => d.answers);
    const keys = [...new Set(sent.map((a) => a.key))].sort();
    const stored = inReplayOrder(await eventsOf(userId));
    const idByKey = Object.fromEntries(stored.map((e) => [e.key, e.id]));

    // One review event, one key and one ReviewRecorded per distinct key.
    expect(stored.map((e) => e.key).sort()).toEqual(keys);
    const claims = await q<{ key: string; id: string }>(
      `SELECT idempotency_key AS key, review_event_id AS id
         FROM memory.review_idempotency WHERE user_id = $1`,
      [userId],
    );
    expect(claims).toHaveLength(keys.length);
    expect(Object.fromEntries(claims.map((c) => [c.key, c.id]))).toEqual(idByKey);
    const recorded = await q<{ id: string }>(
      `SELECT payload->'payload'->>'reviewEventId' AS id FROM kernel.outbox
        WHERE topic = 'ReviewRecorded' AND payload->'payload'->>'userId' = $1`,
      [userId],
    );
    expect(recorded.map((r) => r.id).sort()).toEqual(stored.map((e) => e.id).sort());
    // Every copy was answered with that one event, and one of them recorded it.
    expect(outcomes).toHaveLength(sent.length);
    expect(
      outcomes
        .filter((o) => o.status === 'recorded')
        .map((o) => o.idempotencyKey)
        .sort(),
    ).toEqual(keys);
    for (const o of outcomes) expect(o).toMatchObject({ reviewEventId: idByKey[o.idempotencyKey] });

    // Each event is an answer sent with its key, at its clamped time.
    const saved = stored.map((e) => {
      const from = sent.find((a) => a.key === e.key && user.traces[a.trace] === e.trace_id)!;
      expect(from, `an answer sent as ${e.key} for trace ${e.trace_id}`).toBeDefined();
      const times = deliveries
        .filter((d) => d.answers.some((a) => a.key === e.key))
        .map((d) => d.receivedAt.getTime());
      expect(times).toContain(e.received_at.getTime());
      const at = clamped(from.at, e.received_at);
      expect(e).toMatchObject({
        occurred_at: at,
        mode: from.mode,
        counts_for_scheduling: from.mode === 'typed' && !from.practice && !(who.known && at < T0),
        correct: from.result === 'correct',
        grade: gradeOf(from),
      });
      return { ...from, at };
    });

    const traces = await tracesOf(userId);
    expect(traces).toHaveLength(who.facets.length);

    // Reference 1: the pure flow, one answer after another.
    for (const [i, family] of who.facets.entries()) {
      const mine = saved.filter((a) => a.trace === i);
      const context = { family, retention: who.retention, learningDay };
      // An answer from before "I already know this" is saved, but moves nothing (W10-6 AC5).
      const pure = mine
        .filter((a) => !(who.known && a.at < T0))
        .reduce(
          (t, a) =>
            applyAnswer(
              t,
              { mode: a.mode, practice: a.practice, grade: gradeOf(a), at: a.at },
              context,
            ).trace,
          who.known ? startKnownTrace(T0, context) : startTrace(T0, { learningDay }),
        );
      expect(traces[i]!.columns).toMatchObject({
        state: pure.state === 'graduated' ? 'review' : 'learning',
        learning_step: pure.step,
        came_back: pure.cameBack ?? false,
        stability: pure.memory?.stability ?? null,
        difficulty: pure.memory?.difficulty ?? null,
        last_review_at: pure.memory?.lastReviewAt ?? null,
        due_at: pure.dueAt,
        reps: pure.memory?.reps ?? 0,
        lapses: pure.memory?.lapses ?? 0,
        n_eff_at: mine.at(-1)?.at ?? null,
      });
      expect(Math.abs(traces[i]!.nEff - evidence(mine))).toBeLessThan(1e-9);
    }

    // Reference 2: a second user gets the same answers in order, each once, in one batch.
    const second = await newUser(who);
    await deliver(second, {
      receivedAt: new Date(RECEIVED + DAY),
      answers: saved.map((a) => ({ ...a, at: a.at.getTime() })),
    });
    const reference = await tracesOf(second.learner.userId);
    expect(traces.map((t) => t.columns)).toEqual(reference.map((t) => t.columns));
    for (const [i, t] of traces.entries())
      expect(Math.abs(t.nEff - reference[i]!.nEff)).toBeLessThan(1e-9);
  };

  /**
   * One property as one test. On failure the message starts with the command that repeats it; the
   * seed and path come from MEMORY_PROPERTY_SEED and MEMORY_PROPERTY_PATH. The limits end a slow or
   * stuck run before the test's own timeout, which would hide the seed.
   */
  const property = <T>(
    name: string,
    numRuns: number,
    input: fc.Arbitrary<T>,
    check: (value: T) => Promise<void>,
  ) => {
    const { MEMORY_PROPERTY_SEED: seed, MEMORY_PROPERTY_PATH: path } = process.env;
    it(name, { timeout: 90_000 }, async () => {
      await fc.assert(fc.asyncProperty(input, check), {
        numRuns,
        timeout: 15_000,
        interruptAfterTimeLimit: 50_000,
        markInterruptAsFailure: true,
        includeErrorInReport: true,
        ...(seed ? { seed: Number(seed) } : {}),
        ...(path ? { path } : {}),
        reporter: (run) => {
          if (!run.failed) return;
          throw new Error(
            `Repeat with: MEMORY_PROPERTY_SEED=${run.seed} MEMORY_PROPERTY_PATH=${run.counterexamplePath ?? ''} ` +
              `pnpm --filter @kizuna/persistence exec vitest run test/memory-properties.test.ts -t '${name}'\n` +
              fc.defaultReportMessage(run),
          );
        },
      });
    });
  };

  beforeAll(async () => {
    db = await startTestDatabase();
    app = db.createAppPool({ max: 4 });
    // The version set exists already, so its unique index never serialises the batches.
    await as(randomUUID(), (tx) =>
      getOrCreateEngineVersionSet(tx, { ...versions, scheduler: SCHEDULER_VERSION }),
    );
  });
  afterAll(async () => {
    await db?.stop();
  });

  property(
    'AC3 any delivery order, batch split and duplicates end in the in-order traces',
    60,
    inTurn,
    async ({ learning: who, deliveries }) => {
      const user = await newUser(who);
      const outcomes: ReviewOutcome[] = [];
      let before: string[] = [];
      for (const delivery of deliveries) {
        outcomes.push(...(await deliver(user, delivery)));
        // Append-only: every row stored so far is still there, unchanged.
        const now = (
          await q<{ row: string }>(
            'SELECT to_jsonb(e)::text AS row FROM memory.review_event e WHERE user_id = $1',
            [user.learner.userId],
          )
        ).map((r) => r.row);
        expect(now).toEqual(expect.arrayContaining(before));
        before = now;
      }
      await expectOneResult(who, user, deliveries, outcomes);
    },
  );

  /**
   * Runs all batches at once, each on its own connection. Gates hold every trace of the user until
   * each batch waits for a lock. They open from the last trace to the first, so a batch that did not
   * take its traces in ascending order would hold a later one while it waits for an earlier one. A
   * pause after each claimed key, longer than the gates take to open, lets the batches meet on keys
   * too.
   */
  const deliverAtOnce = async (user: User, deliveries: readonly Delivery[]) => {
    const pausing = (tx: UserTx) =>
      ({
        query: async (text: string, values?: readonly unknown[]) => {
          const result = await tx.query(text, values);
          if (/insert\s+into\s+memory\.review_idempotency\b/i.test(text)) await pause(8);
          return result;
        },
      }) as unknown as UserTx;
    const gates = await Promise.all(user.traces.map(() => db.begin()));
    let running: Promise<ReviewOutcome[][]>;
    try {
      for (const [i, id] of user.traces.entries())
        await gates[i]!.client.query('SELECT 1 FROM memory.memory_trace WHERE id = $1 FOR UPDATE', [
          id,
        ]);
      running = Promise.all(deliveries.map((d) => deliver(user, d, pausing)));
      running.catch(() => undefined);
      const waiting = async () =>
        (await q('SELECT DISTINCT pid FROM pg_locks WHERE NOT granted')).length;
      // A batch that fails before it waits ends the race with its own error.
      await Promise.race([
        expect.poll(waiting, { interval: 2, timeout: 5000 }).toBe(deliveries.length),
        running.then(() => Promise.reject(new Error('no batch waited for the gates'))),
      ]);
    } finally {
      for (const gate of gates.reverse()) {
        await gate.rollback();
        await pause(3);
      }
    }
    return (await running).flat();
  };

  property(
    'AC4 overlapping batches at once never deadlock and end in the in-order traces',
    60,
    atOnce,
    async ({ learning: who, deliveries }) => {
      const user = await newUser(who);
      const outcomes = await deliverAtOnce(user, deliveries);
      await expectOneResult(who, user, deliveries, outcomes);
    },
  );
});
