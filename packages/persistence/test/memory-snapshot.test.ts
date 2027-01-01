// W07-4 AC1 and AC5: `n_eff` and `prior_p` as the commands store them, and `getSnapshot`, against
// Postgres as kizuna_app. Spec: memory.md §4.4. The pure maths is tested in packages/memory;
// isolation of `getSnapshot` is in isolation.ts.
import { randomUUID } from 'node:crypto';
import { createFakeClock, createIdGenerator, createSeededRng } from '@kizuna/kernel';
import { withUserTx, type UserTx } from '@kizuna/kernel/db';
import {
  FAMILY_PARAMS,
  getSnapshot,
  recordReviews,
  startTraces,
  traceRepo,
  type LessonItem,
  type MemoryDeps,
  type ReviewAnswer,
} from '@kizuna/memory';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { skipReason, startTestDatabase, type TestDatabase } from './harness.js';

const DAY = 86_400_000;
const T0 = new Date('2026-12-10T09:00:00.000Z');
const day = (n: number) => new Date(T0.getTime() + n * DAY);
const learningDay = (from: Date, n: number) => new Date(from.getTime() + n * DAY);
const learner = (userId: string) => ({ userId, learningDay });

const clock = createFakeClock(T0);
const deps: MemoryDeps = {
  clock,
  newId: createIdGenerator({ clock, rng: createSeededRng(74) }),
  engineVersions: { grader: 'grader-test-1' },
};

type Mode = ReviewAnswer['mode'];
const answer = (
  traceId: string,
  mode: Mode,
  occurredAt: Date,
  result: ReviewAnswer['result'] = 'correct',
): ReviewAnswer => ({
  idempotencyKey: randomUUID(),
  traceId,
  mode,
  occurredAt,
  exerciseType: 'E1',
  exerciseSpecHash: new Uint8Array([1]),
  result,
  attempt: 1,
  hints: 0,
  responseRaw: null,
  responseNorm: null,
  latencyMs: null,
  errorClasses: [],
  confusedWith: null,
  experimentArm: null,
});

/** Spec §4.4: every answer's weight, faded over 60 days to day `at`. */
const evidence = (at: number, answers: readonly (readonly [Mode, number])[]) =>
  answers.reduce((n, [mode, d]) => n + (mode === 'typed' ? 1 : 0.5) * Math.exp((d - at) / 60), 0);

const reason = skipReason();
if (reason) console.warn(`[persistence] skipping memory-snapshot test: ${reason}`);

describe.skipIf(reason !== undefined)('evidence and the memory snapshot (W07-4)', () => {
  let db: TestDatabase;
  let app: pg.Pool;

  const as = <T>(userId: string, fn: (tx: UserTx) => Promise<T>) => withUserTx(app, { userId }, fn);
  const traceOf = async (userId: string, id: string) =>
    (await as(userId, (tx) => traceRepo.getByIds(tx, [id])))[0]!;
  /** Starts the traces at T0; returns their IDs in the order given. */
  const lesson = async (
    userId: string,
    items: readonly LessonItem[] = [{ itemType: 'kanji', itemId: '海', facet: 'meaning' }],
  ) => {
    clock.set(T0);
    const { created } = await as(userId, (tx) => startTraces(tx, deps, learner(userId), items));
    return created.map((c) => c.id);
  };
  const review = (userId: string, receivedAt: Date, answers: readonly ReviewAnswer[]) => {
    clock.set(receivedAt);
    const batch = { sessionId: randomUUID(), sessionStartedAt: T0, answers };
    return as(userId, (tx) => recordReviews(tx, deps, learner(userId), batch));
  };
  const expectEvidence = async (userId: string, id: string, nEff: number, at: Date) => {
    const row = await traceOf(userId, id);
    expect(Math.abs(row.nEff - nEff), `n_eff ${row.nEff}, expected ${nEff}`).toBeLessThan(1e-9);
    expect(row.nEffAt).toEqual(at);
    expect(row.priorP).toBe(0.5);
  };

  beforeAll(async () => {
    db = await startTestDatabase();
    app = db.createAppPool({ max: 2 });
  });
  beforeEach(() => clock.set(T0));
  afterAll(async () => {
    await db?.stop();
  });

  describe('AC1: n_eff and prior_p', () => {
    it('startTraces: no evidence and a prior of 0.5', async () => {
      const u = randomUUID();
      const [id] = await lesson(u);
      expect(await traceOf(u, id!)).toMatchObject({ nEff: 0, nEffAt: null, priorP: 0.5 });
    });

    it('startTraces also returns the traces that were there already (W08-3)', async () => {
      const u = randomUUID();
      const items = ['海', '日', '森'].map((itemId): LessonItem => ({
        itemType: 'kanji',
        itemId,
        facet: 'meaning',
      }));
      const first = await as(u, (tx) => startTraces(tx, deps, learner(u), [items[1]!]));
      expect(first.existing).toEqual([]);
      const second = await as(u, (tx) => startTraces(tx, deps, learner(u), items));
      expect(second.created.map((t) => t.itemId)).toEqual(['海', '森']);
      expect(second.existing).toEqual(first.created);
    });

    it('typed adds 1 and multiple choice 0.5, right or wrong, faded in between', async () => {
      const u = randomUUID();
      const [id] = await lesson(u);
      await review(u, day(0), [answer(id!, 'mc', day(0))]);
      await expectEvidence(u, id!, 0.5, day(0));
      await review(u, day(30), [answer(id!, 'typed', day(30), 'wrong')]);
      // 0.5 · e^(−1/2) + 1
      await expectEvidence(u, id!, 1.3032653299, day(30));
      await review(u, day(90), [answer(id!, 'mc', day(90), 'dont_know')]);
      // 1.3032653299 · e^(−1) + 0.5
      await expectEvidence(u, id!, 0.9794445212, day(90));
    });

    it('takes the clamped time of the answer', async () => {
      const u = randomUUID();
      const [id] = await lesson(u);
      await review(u, day(2), [answer(id!, 'typed', day(50))]);
      await expectEvidence(u, id!, 1, day(2));
    });

    it.each(['typed', 'mc'] as const)('a late %s answer adds its faded weight', async (mode) => {
      const u = randomUUID();
      const [id] = await lesson(u);
      await review(u, day(20), [answer(id!, 'typed', day(20))]);
      await review(u, day(21), [answer(id!, mode, day(5))]);
      expect((await traceOf(u, id!)).replayedAt).toEqual(mode === 'typed' ? day(21) : null);
      const all = [['typed', 20] as const, [mode, 5] as const];
      await expectEvidence(u, id!, evidence(20, all), day(20));
    });

    it('a duplicate adds nothing, in the same batch or a later one', async () => {
      const u = randomUUID();
      const [id] = await lesson(u);
      const a = answer(id!, 'typed', day(1));
      const { outcomes } = await review(u, day(1), [a, a]);
      expect(outcomes.map((o) => o.status).sort()).toEqual(['duplicate', 'recorded']);
      await expectEvidence(u, id!, 1, day(1));
      await review(u, day(9), [a]);
      await review(u, day(9), [{ ...a, occurredAt: day(8), mode: 'mc' }]);
      await expectEvidence(u, id!, 1, day(1));
    });

    it('is the same for any delivery order, in one batch or several', async () => {
      const facts = [
        ['mc', 1],
        ['typed', 4],
        ['typed', 11],
        ['mc', 17],
      ] as const;
      const expected = evidence(17, facts);
      for (const order of [
        [0, 1, 2, 3],
        [3, 2, 1, 0],
        [2, 0, 3, 1],
      ]) {
        for (const size of [1, 4]) {
          const u = randomUUID();
          const [id] = await lesson(u);
          const answers = order.map((i) => answer(id!, facts[i]![0], day(facts[i]![1])));
          for (let i = 0; i < answers.length; i += size) {
            await review(u, day(20), answers.slice(i, i + size));
          }
          await expectEvidence(u, id!, expected, day(17));
        }
      }
    });
  });

  describe('AC5: getSnapshot', () => {
    /** The transaction with a count of its queries. */
    const counting = (tx: UserTx) => {
      const count = { queries: 0 };
      const counted = {
        query: (text: string, values?: readonly unknown[]) => {
          count.queries++;
          return tx.query(text, values);
        },
      } as unknown as UserTx;
      return { counted, count };
    };

    it('a user without traces gets an empty list', async () => {
      await lesson(randomUUID());
      const u = randomUUID();
      expect(await as(u, (tx) => getSnapshot(tx, T0, { learningDay }))).toEqual({ traces: [] });
    });

    it('returns stage, due date, recall and belief of each trace, by ID', async () => {
      const u = randomUUID();
      const items: LessonItem[] = [
        { itemType: 'word', itemId: '1234', facet: 'context' },
        { itemType: 'kanji', itemId: '海', facet: 'meaning' },
      ];
      const [unrated, rated] = await lesson(u, items);
      await review(u, day(0), [answer(rated!, 'typed', day(0))]);
      const [unratedRow, row] = [await traceOf(u, unrated!), await traceOf(u, rated!)];

      const { traces } = await as(u, (tx) => getSnapshot(tx, day(6), { learningDay }));
      expect(traces.map((t) => t.id)).toEqual([unrated!, rated!].sort());

      // No S: the prior 0.5 without evidence, so Beta(1, 1).
      const first = traces.find((t) => t.id === unrated)!;
      expect(first).toEqual({
        id: unrated,
        ...items[0],
        source: 'lesson',
        stage: 'learning',
        state: 'learning',
        step: 'mc',
        startedAt: T0,
        dueAt: unratedRow.dueAt,
        reviewAt: unratedRow.dueAt,
        missedDays: 0,
        // No typed answer yet (W10-2).
        stability: null,
        belief: {
          recall: 0.5,
          alpha: 1,
          beta: 1,
          low: expect.closeTo(0.1, 6) as number,
          high: expect.closeTo(0.9, 6) as number,
          sd: expect.closeTo(Math.sqrt(1 / 12), 9) as number,
        },
      });

      // First rating Good: S = w[2] (2.3 days, Young). R by the spec formula, κ = 2 + e^(−6/60).
      const w = FAMILY_PARAMS.meaning.w;
      const d = w[20]!;
      const r = (1 + ((0.9 ** (-1 / d) - 1) * 6) / w[2]!) ** -d;
      const kappa = 2 + Math.exp(-0.1);
      const second = traces.find((t) => t.id === rated)!;
      expect(second).toMatchObject({
        ...items[1],
        stage: 'young',
        state: 'graduated',
        dueAt: row.dueAt,
        // At the default target of 90% that is S days after the answer, to the millisecond.
        reviewAt: new Date(T0.getTime() + Math.ceil(row.stability! * DAY)),
        missedDays: 0,
        stability: row.stability,
      });
      expect(second.stability).toBeCloseTo(w[2]!, 9);
      const lower = await as(u, (tx) => getSnapshot(tx, day(6), { learningDay, retention: 0.8 }));
      expect(lower.traces.find((t) => t.id === rated)!.reviewAt > second.reviewAt).toBe(true);
      expect(second.belief.recall).toBeCloseTo(r, 6);
      expect(second.belief.alpha).toBeCloseTo(r * kappa, 6);
      expect(second.belief.beta).toBeCloseTo((1 - r) * kappa, 6);
      expect(second.belief.sd).toBeCloseTo(Math.sqrt((r * (1 - r)) / (kappa + 1)), 6);
      expect(second.belief.low).toBeLessThan(r);
      expect(second.belief.high).toBeGreaterThan(r);
    });

    it('5,000 traces, all due, take three queries and come back by ID', async () => {
      const u = randomUUID();
      // Every second trace is graduated with S = 10 days, reviewed at T0 with n_eff 1.
      await db.pool.query(
        `INSERT INTO memory.memory_trace
           (id, user_id, item_type, item_id, facet, state, stability, difficulty, last_review_at,
            due_at, reps, n_eff, n_eff_at, prior_p, learning_step, source, initial_state,
            scheduler_version, created_at, updated_at)
         SELECT gen_random_uuid(), $1, 'word', i::text, 'context',
                CASE WHEN g THEN 'review' ELSE 'learning' END,
                CASE WHEN g THEN 10 END, CASE WHEN g THEN 5 END,
                CASE WHEN g THEN $2::timestamptz END, $2, g::int, g::int,
                CASE WHEN g THEN $2::timestamptz END, 0.5, 'typed', 'lesson', '{}', 'test', $2, $2
           FROM (SELECT i, i % 2 = 0 AS g FROM generate_series(1, 5000) AS i) AS s`,
        [u, T0],
      );
      const { traces, queries } = await as(u, async (tx) => {
        const { counted, count } = counting(tx);
        const result = await getSnapshot(counted, day(10), { learningDay });
        return { traces: result.traces, queries: count.queries };
      });
      // The traces, their answers and when their items were taught again: never one per trace.
      expect(queries).toBe(3);
      expect(traces).toHaveLength(5000);
      const ids = traces.map((t) => t.id);
      expect(ids).toEqual([...ids].sort());
      const mature = traces.filter((t) => t.stage === 'mature');
      expect(mature).toHaveLength(2500);
      expect(mature.every((t) => Math.abs(t.belief.recall - 0.9) < 1e-9)).toBe(true);
      expect(mature.every((t) => t.stability === 10)).toBe(true);
      const learning = traces.filter((t) => t.stage === 'learning');
      expect(learning).toHaveLength(2500);
      expect(learning.every((t) => t.stability === null)).toBe(true);
    });
  });
});
