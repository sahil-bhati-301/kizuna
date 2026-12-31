// W10-5 AC1 and AC3: `missedDays` of `getSnapshot`, against Postgres as kizuna_app. The pure rule is
// tested in packages/memory; isolation of `getSnapshot` is also in isolation.ts.
import { randomUUID } from 'node:crypto';
import { createFakeClock, createIdGenerator, createSeededRng } from '@kizuna/kernel';
import { withUserTx, type UserTx } from '@kizuna/kernel/db';
import {
  exposureRepo,
  getSnapshot,
  recordReviews,
  startTraces,
  type ExposureRecord,
  type LearningDay,
  type LessonItem,
  type MemoryDeps,
  type ReviewAnswer,
} from '@kizuna/memory';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { skipReason, startTestDatabase, type TestDatabase } from './harness.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const T0 = new Date('2026-12-01T09:00:00.000Z');
/** The n-th day, `hours` after 09:00. */
const day = (n: number, hours = 0) => new Date(T0.getTime() + n * DAY + hours * HOUR);
/** By now every trace here is due again. */
const LATER = day(60);
/** Learning days start at 04:00 UTC here. */
const learningDay: LearningDay = (from, n) => {
  const s = new Date(from.getTime() - 4 * HOUR);
  return new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate() + n, 4));
};
const learner = (userId: string) => ({ userId, learningDay });

const clock = createFakeClock(T0);
const deps: MemoryDeps = {
  clock,
  newId: createIdGenerator({ clock, rng: createSeededRng(105) }),
  engineVersions: { grader: 'grader-test-1' },
};

const KANJI: LessonItem = { itemType: 'kanji', itemId: '海', facet: 'meaning' };
const READING: LessonItem = { itemType: 'word', itemId: '1201260', facet: 'context' };
const MEANING: LessonItem = { ...READING, facet: 'word_meaning' };

type Given = Partial<ReviewAnswer> & { readonly at: Date };
const answer = (traceId: string, { at, ...over }: Given): ReviewAnswer => ({
  idempotencyKey: randomUUID(),
  traceId,
  mode: 'typed',
  occurredAt: at,
  exerciseType: 'E1',
  exerciseSpecHash: new Uint8Array([1]),
  result: 'wrong',
  attempt: 1,
  hints: 0,
  responseRaw: null,
  responseNorm: null,
  latencyMs: null,
  errorClasses: [],
  confusedWith: null,
  experimentArm: null,
  ...over,
});

const reason = skipReason();
if (reason) console.warn(`[persistence] skipping missed-days test: ${reason}`);

describe.skipIf(reason !== undefined)('getSnapshot: missed days (W10-5)', () => {
  let db: TestDatabase;
  let app: pg.Pool;

  const as = <T>(userId: string, fn: (tx: UserTx) => Promise<T>) => withUserTx(app, { userId }, fn);
  /** Starts the traces; returns their IDs in the order given. */
  const lesson = async (
    userId: string,
    items: readonly LessonItem[] = [KANJI],
    at = T0,
    sessionId?: string,
  ) => {
    clock.set(at);
    const options = sessionId === undefined ? {} : { sessionId };
    const { created } = await as(userId, (tx) =>
      startTraces(tx, deps, learner(userId), items, options),
    );
    return created.map((c) => c.id);
  };
  const review = (
    userId: string,
    receivedAt: Date,
    answers: readonly ReviewAnswer[],
    sessionId: string = randomUUID(),
  ) => {
    clock.set(receivedAt);
    const batch = { sessionId, sessionStartedAt: T0, answers };
    return as(userId, (tx) => recordReviews(tx, deps, learner(userId), batch));
  };
  /** One wrong typed answer a day at 09:00, each day in a session of its own. */
  const miss = async (userId: string, traceId: string, on: readonly number[]) => {
    for (const n of on) await review(userId, day(n), [answer(traceId, { at: day(n) })]);
  };
  const teachAgain = (userId: string, item: LessonItem, over: Partial<ExposureRecord>) =>
    as(userId, (tx) =>
      exposureRepo.insert(tx, {
        id: randomUUID(),
        itemType: item.itemType,
        itemId: item.itemId,
        kind: 'lesson',
        sessionId: null,
        occurredAt: T0,
        ...over,
      }),
    );
  const snapshot = async (userId: string, now = LATER) =>
    (await as(userId, (tx) => getSnapshot(tx, now, { learningDay }))).traces;
  const missedOf = async (userId: string, id: string, now = LATER) =>
    (await snapshot(userId, now)).find((t) => t.id === id)!.missedDays;

  beforeAll(async () => {
    db = await startTestDatabase();
    app = db.createAppPool({ max: 2 });
  });
  beforeEach(() => clock.set(T0));
  afterAll(async () => {
    await db?.stop();
  });

  it('counts the missed days of a trace that is due, and gives 0 for one that is not', async () => {
    const u = randomUUID();
    const [id, right] = await lesson(u, [KANJI, { ...KANJI, itemId: '森' }]);
    expect(await missedOf(u, id!)).toBe(0);
    await miss(u, id!, [1, 3, 5]);
    await review(u, day(5), [answer(right!, { at: day(5), result: 'correct' })]);
    const soon = (await snapshot(u, day(5, 1))).find((t) => t.id === id)!;
    expect(soon.reviewAt.getTime()).toBeGreaterThan(day(5, 1).getTime());
    expect(soon.missedDays).toBe(0);
    // Exactly when it is due again, and any time after.
    expect(await missedOf(u, id!, soon.reviewAt)).toBe(3);
    expect(await missedOf(u, id!, new Date(soon.reviewAt.getTime() - 1))).toBe(0);
    expect(await missedOf(u, id!)).toBe(3);
    expect(await missedOf(u, right!)).toBe(0);
  });

  it('counts for a graduated trace too, and a right answer ends the row', async () => {
    const u = randomUUID();
    const [id] = await lesson(u);
    await review(u, day(0), [answer(id!, { at: day(0), result: 'correct' })]);
    await miss(u, id!, [4, 6, 8]);
    expect((await snapshot(u)).map((t) => [t.state, t.missedDays])).toEqual([['graduated', 3]]);
    await review(u, day(10), [answer(id!, { at: day(10), result: 'correct' })]);
    expect(await missedOf(u, id!)).toBe(0);
  });

  it('ignores practice and choices, and all but the first answer of a day', async () => {
    const u = randomUUID();
    const [id] = await lesson(u);
    const right = { result: 'correct' } as const;
    await review(u, day(1, 5), [
      answer(id!, { ...right, mode: 'mc', at: day(1, -2) }),
      answer(id!, { ...right, practice: true, at: day(1, -1) }),
      answer(id!, { at: day(1) }),
      answer(id!, { ...right, at: day(1, 1) }),
    ]);
    expect(await missedOf(u, id!)).toBe(1);
    // A day with nothing but practice and choices is no day.
    await review(u, day(2, 5), [
      answer(id!, { mode: 'mc', at: day(2) }),
      answer(id!, { practice: true, at: day(2, 1) }),
      answer(id!, { ...right, practice: true, at: day(2, 2) }),
      answer(id!, { ...right, mode: 'mc', at: day(2, 3) }),
    ]);
    expect(await missedOf(u, id!)).toBe(1);
    await miss(u, id!, [3]);
    expect(await missedOf(u, id!)).toBe(2);
  });

  it('the lesson that starts a trace does not start the count again, also of its other facet', async () => {
    const u = randomUUID();
    const first = randomUUID();
    const [reading] = await lesson(u, [READING], T0, first);
    await review(u, day(0), [answer(reading!, { at: T0 })], first);
    await miss(u, reading!, [1, 2]);
    expect(await missedOf(u, reading!)).toBe(3);
    // The word's second question starts days later, without a card, in a session of both.
    const second = randomUUID();
    const [meaning] = await lesson(u, [MEANING], day(3, -1), second);
    await review(
      u,
      day(3),
      [reading!, meaning!].map((id) => answer(id, { at: day(3) })),
      second,
    );
    expect(await missedOf(u, reading!)).toBe(4);
    expect(await missedOf(u, meaning!)).toBe(1);
  });

  it('a lesson at another time does, for both facets of a word and for nothing else', async () => {
    const u = randomUUID();
    const ids = await lesson(u, [READING, MEANING, KANJI]);
    for (const id of ids) await miss(u, id, [1, 2, 3, 4]);
    const counts = async () => Promise.all(ids.map((id) => missedOf(u, id)));
    expect(await counts()).toEqual([4, 4, 4]);
    // Other contact is no lesson.
    for (const kind of ['focus', 'sentence', 'lookup'] as const)
      await teachAgain(u, READING, { kind, occurredAt: day(4, 1) });
    expect(await counts()).toEqual([4, 4, 4]);
    // One without a session.
    await teachAgain(u, READING, { occurredAt: day(2, 1) });
    expect(await counts()).toEqual([2, 2, 4]);
    // Another item may have started at that very moment.
    await lesson(u, [{ ...KANJI, itemId: '森' }], day(3, 1));
    await teachAgain(u, KANJI, { occurredAt: day(3, 1) });
    expect(await counts()).toEqual([2, 2, 1]);
  });

  it("a lesson in a session counts from the trace's first counting answer there", async () => {
    const u = randomUUID();
    const [reading, meaning] = await lesson(u, [READING, MEANING]);
    for (const id of [reading!, meaning!]) await miss(u, id, [1, 2]);
    // The session began on day 2, after the miss; its card and the reading came on day 4. On day 3
    // both were missed elsewhere. The meaning was only chosen in that session, not typed.
    const session = randomUUID();
    for (const id of [reading!, meaning!]) await miss(u, id, [3]);
    await review(
      u,
      day(4),
      [
        answer(meaning!, { at: day(4, -1), mode: 'mc', result: 'correct' }),
        answer(reading!, { at: day(4) }),
      ],
      session,
    );
    await teachAgain(u, READING, { sessionId: session, occurredAt: day(2, 1) });
    expect(await missedOf(u, reading!)).toBe(1);
    expect(await missedOf(u, meaning!)).toBe(1);
    await miss(u, reading!, [5, 6]);
    expect(await missedOf(u, reading!)).toBe(3);
    expect(await missedOf(u, meaning!)).toBe(1);
  });

  it('a late answer that arrives out of order changes the count', async () => {
    const u = randomUUID();
    const [id] = await lesson(u);
    await miss(u, id!, [1, 3, 4]);
    expect(await missedOf(u, id!)).toBe(3);
    await review(u, day(5), [answer(id!, { at: day(2) })]);
    expect(await missedOf(u, id!)).toBe(4);
    // Right in the morning of day 3, before the miss at 09:00.
    await review(u, day(5), [answer(id!, { at: day(3, -1), result: 'correct' })]);
    expect(await missedOf(u, id!)).toBe(1);
  });

  it('the same answers give the same count in any order, sent once or more', async () => {
    const facts: Given[] = [
      { at: day(1), result: 'correct' },
      { at: day(2) },
      { at: day(3, -1) },
      { at: day(3), result: 'correct' },
      { at: day(4), mode: 'mc', result: 'correct' },
      { at: day(5) },
    ];
    for (const order of [
      [0, 1, 2, 3, 4, 5],
      [5, 4, 3, 2, 1, 0],
      [3, 0, 5, 2, 4, 1],
    ])
      for (const size of [1, 2, 6]) {
        const u = randomUUID();
        const [id] = await lesson(u);
        const answers = order.map((i) => answer(id!, facts[i]!));
        for (let i = 0; i < answers.length; i += size)
          await review(u, day(6), answers.slice(i, i + size));
        await review(u, day(7), [answers[2]!, answers[0]!]);
        expect(await missedOf(u, id!), `${order.join()} by ${size}`).toBe(3);
      }
  });

  it("another learner's answers and lessons never matter", async () => {
    const [u, other] = [randomUUID(), randomUUID()];
    const session = randomUUID();
    const [mine] = await lesson(u);
    const [theirs] = await lesson(other);
    await miss(u, mine!, [1, 2, 3]);
    await miss(other, theirs!, [1]);
    await review(other, day(3), [answer(theirs!, { at: day(3, -1), result: 'correct' })], session);
    await teachAgain(other, KANJI, { occurredAt: day(3, 1) });
    expect(await missedOf(u, mine!)).toBe(3);
    expect(await missedOf(other, theirs!)).toBe(0);
    await miss(other, theirs!, [4]);
    expect(await missedOf(other, theirs!)).toBe(1);
    expect((await snapshot(u)).map((t) => t.id)).toEqual([mine]);
  });
});
