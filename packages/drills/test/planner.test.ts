// W08-3 AC 2-4, W09-1, W09-2, W10-2: the pure planner over the fixture release. The choice itself (costs,
// forecast, brake) is in select.test.ts, the rules of the order in sequence.test.ts.
import { createHash } from 'node:crypto';
import type { ReleaseIndex } from '@kizuna/content';
import { sessionItemSchema } from '@kizuna/contracts';
import type { MemorySnapshot, SnapshotTrace } from '@kizuna/memory';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  MAX_ITEMS,
  PLANNER_VERSION,
  planSession,
  type PlannedItem,
  type PlannerConfig,
  type SessionPlan,
} from '../src/index.js';
import { fixtureRows, indexOf } from './fixture.js';
import { checkGolden, goldenProblem } from './golden.js';
import { NAMED_LEARNERS } from './learners.js';

const DAY = 86_400_000;
const NOW = new Date('2026-12-31T12:00:00.000Z');
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);
const rows = fixtureRows();
const ix = indexOf(rows);
const kanji = rows.kanji.map((k) => k.literal);

const learningDay = (from: Date, n: number) =>
  new Date((Math.floor(from.getTime() / DAY) + n) * DAY);
const config = (over: Partial<PlannerConfig> = {}): PlannerConfig => ({
  budgetSeconds: 600,
  dailyGoalSeconds: 600,
  newPerDayMax: 5,
  speeds: [],
  retention: 0.9,
  learningDay,
  ...over,
});

let nextId = 0;
const trace = (over: Partial<SnapshotTrace> & Pick<SnapshotTrace, 'itemId'>): SnapshotTrace => ({
  id: `t${String(++nextId).padStart(5, '0')}`,
  itemType: 'kanji',
  facet: 'meaning',
  source: 'lesson',
  stage: 'young',
  state: 'graduated',
  step: 'typed',
  startedAt: ago(30),
  dueAt: ago(0),
  reviewAt: ago(0.1),
  missedDays: 0,
  // Below three days, so that no word unlocks.
  stability: 1,
  belief: { recall: 0.85, alpha: 1, beta: 1, low: 0, high: 1, sd: 0.1 },
  ...over,
});
const belief = (recall: number) => ({ recall, alpha: 1, beta: 1, low: 0, high: 1, sd: 0.1 });
const planOver = (
  release: ReleaseIndex,
  traces: readonly SnapshotTrace[],
  over: Partial<PlannerConfig> = {},
  seed = 1,
) => planSession({ traces } satisfies MemorySnapshot, release, config(over), NOW, seed);
const plan = (traces: readonly SnapshotTrace[], over: Partial<PlannerConfig> = {}, seed = 1) =>
  planOver(ix, traces, over, seed).items;
/** The goal "clear all due". */
const CLEAR_ALL = { budgetSeconds: null, dailyGoalSeconds: null };

const ids = (items: readonly PlannedItem[]) => items.map((i) => i.itemId);
const inputs = (item: PlannedItem) => item.exercises.map((e) => `${e.spec.type} ${e.spec.input}`);

describe('order and reasons (AC2)', () => {
  it('Learning first, oldest first; then lowest recall; then new kanji', () => {
    const items = plan([
      trace({ itemId: '海', belief: belief(0.88) }),
      trace({ itemId: '森', belief: belief(0.4) }),
      trace({ itemId: '犬', state: 'learning', reviewAt: ago(0.2) }),
      trace({ itemId: '職', state: 'learning', reviewAt: ago(1.5) }),
      trace({ itemId: '空', reviewAt: new Date(NOW.getTime() + 1) }),
    ]);
    expect(ids(items)).toEqual(['職', '犬', '森', '海', '日', '一', '三', '王', '玉']);
    expect(items.map((i) => i.reason).slice(3)).toEqual(['DUE', ...Array(5).fill('NEW')]);
  });

  it('is due from reviewAt on, and overdue after more than one learning day', () => {
    const reasonAt = (reviewAt: Date) => plan([trace({ itemId: '海', reviewAt })])[0]!.reason;
    expect(reasonAt(NOW)).toBe('DUE');
    expect(reasonAt(new Date('2026-12-30T00:00:00Z'))).toBe('DUE');
    expect(reasonAt(new Date('2026-12-29T23:59:59Z'))).toBe('OVERDUE');
  });

  it('in catch-up, recall of 50% and more goes before the rest', () => {
    const lost = kanji.slice(0, 100).map((itemId) => trace({ itemId, belief: belief(0.3) }));
    const mid = trace({ itemId: '海', belief: belief(0.5) });
    const good = trace({ itemId: '森', belief: belief(0.8) });
    // 100 × 11.9 + 10.5 + 8.4 = 1,208.9 s: more than twice a goal of 300 s, not of 605 s. The
    // session's own time does not matter.
    const first = (over: Partial<PlannerConfig>) => ids(plan([...lost, good, mid], over));
    expect(first({ dailyGoalSeconds: 300 }).slice(0, 2)).toEqual(['海', '森']);
    expect(first({ dailyGoalSeconds: 605, budgetSeconds: 60 })[0]).toBe(lost[0]!.itemId);
    expect(ids(plan([lost[0]!, good, mid]))[0]).toBe(lost[0]!.itemId);
  });

  it('the seed changes only the choices, and the same seed gives the same plan', () => {
    const traces = kanji.slice(500, 510).map((itemId) => trace({ itemId, step: 'mc' }));
    expect(plan(traces, {}, 7)).toEqual(plan(traces, {}, 7));
    expect(plan(traces, {}, 8)).not.toEqual(plan(traces, {}, 7));
    expect(ids(plan(traces, {}, 8))).toEqual(ids(plan(traces, {}, 7)));
  });
});

describe('the order to show the exercises in (W09-2)', () => {
  const learning = { state: 'learning', step: 'mc' } as const;
  /** 海外, with its meaning known too, so that nothing of it is new. */
  const word = { itemId: '1201260', itemType: 'word' } as const;
  const other = (facet: 'context' | 'word_meaning') =>
    trace({ ...word, facet, reviewAt: new Date(NOW.getTime() + DAY) });
  /** The order as "日 E1 choice". */
  const shown = ({ items, order }: SessionPlan) => {
    const names = new Map(
      items.flatMap((i) =>
        i.exercises.map((e) => [e.id, `${i.itemId} ${e.spec.type} ${e.spec.input}`]),
      ),
    );
    return order!.map((id) => names.get(id));
  };

  it('holds every exercise once; the items and the exercise IDs stay as they were', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.nat({ max: 300 }), { maxLength: 40 }),
        fc.nat({ max: 5 }),
        fc.nat(),
        (list, newPerDayMax, seed) => {
          const traces = list.map((k) =>
            trace({ itemId: kanji[k]!, belief: belief((k % 10) / 10), ...(k % 3 ? {} : learning) }),
          );
          const { items, order } = planOver(ix, traces, { newPerDayMax }, seed);
          const exerciseIds = items.flatMap((i) => i.exercises.map((e) => e.id));
          expect(exerciseIds).toEqual(exerciseIds.map((_, i) => `x${i + 1}`));
          expect([...order!].sort()).toEqual([...exerciseIds].sort());
          const firstNew = items.findIndex((i) => i.reason === 'NEW');
          if (firstNew >= 0)
            expect(items.slice(firstNew).every((i) => i.reason === 'NEW')).toBe(true);
        },
      ),
      { numRuns: 40 },
    );
  });

  it('a first day: five choices, then five typed', () => {
    const { order } = planOver(ix, []);
    expect(order).toEqual(['x1', 'x3', 'x5', 'x7', 'x9', 'x2', 'x4', 'x6', 'x8', 'x10']);
  });

  it('an item in Learning counts with a recall of 70%', () => {
    const traces = [
      trace({ itemId: '森', state: 'learning', belief: belief(0.99) }),
      trace({ itemId: '犬', belief: belief(0.75) }),
      trace({ itemId: '海', belief: belief(0.8) }),
    ];
    expect(shown(planOver(ix, traces, { newPerDayMax: 0 }))).toEqual([
      '海 E1 typed',
      '森 E1 typed',
      '犬 E1 typed',
    ]);
  });

  it('keeps a word away from its kanji', () => {
    const traces = [
      trace({ itemId: '海', belief: belief(0.95) }),
      trace({ itemId: '森', belief: belief(0.94) }),
      trace({ ...word, facet: 'context', belief: belief(0.9) }),
      other('word_meaning'),
      ...['日', '一', '人', '年', '大'].map((itemId) => trace({ itemId, belief: belief(0.5) })),
    ];
    // By recall alone the word would be second.
    const order = shown(planOver(ix, traces, { newPerDayMax: 0 }));
    expect([order[0], ...order.slice(-2)]).toEqual([
      '海 E1 typed',
      '1201260 E4 typed',
      '森 E1 typed',
    ]);
  });

  it('planning again from what was stored gives the same plan', () => {
    const traces = [
      ...kanji.slice(500, 512).map((itemId, i) => trace({ itemId, belief: belief(i / 13) })),
      trace({ itemId: '海', ...learning }),
      trace({ ...word, facet: 'word_meaning' }),
      other('context'),
    ];
    const seed = 0xffff_fff0;
    const first = planOver(ix, traces, {}, seed);
    const stored = JSON.parse(JSON.stringify({ traces, seed, plan: first })) as {
      traces: SnapshotTrace[];
      seed: number;
      plan: unknown;
    };
    const revived = stored.traces.map((t) => ({
      ...t,
      startedAt: new Date(t.startedAt),
      dueAt: new Date(t.dueAt),
      reviewAt: new Date(t.reviewAt),
    }));
    const again = planOver(ix, revived, {}, stored.seed);
    expect(again).toEqual(first);
    expect(JSON.parse(JSON.stringify(again))).toEqual(stored.plan);
    expect(first.order).toHaveLength(25);
  });
});

describe('budget and limits (AC3)', () => {
  it('a new kanji costs 34.3 seconds, of 88% of the time', () => {
    const count = (budgetSeconds: number) => plan([], { budgetSeconds, newPerDayMax: 50 }).length;
    // 33.44, 34.32, 67.76 and 68.64 s to fill.
    expect([38, 39, 77, 78].map(count)).toEqual([0, 1, 1, 2]);
  });

  it('the daily limit counts what was started in this learning day, not before', () => {
    const at = (startedAt: Date) => (itemId: string) =>
      trace({ itemId, startedAt, reviewAt: new Date(NOW.getTime() + DAY) });
    const today = ['日', '一', '三'].map(at(new Date('2026-12-31T00:00:00Z')));
    const yesterday = ['王', '玉'].map(at(new Date('2026-12-30T23:59:59Z')));
    const items = plan([...today, ...yesterday]);
    expect(ids(items)).toEqual(['国', '人']);
    expect(plan(today, { newPerDayMax: 2 })).toEqual([]);
  });

  it('a skipped kanji leaves the daily limit alone, and the next ones come (W10-6 AC4)', () => {
    const skipped = (itemId: string) =>
      trace({
        ...{ itemId, startedAt: NOW, source: 'self_report', stage: 'mature', stability: 14 },
        ...{ dueAt: ago(-14), reviewAt: ago(-14) },
      });
    const newKanji = (traces: readonly SnapshotTrace[], over: Partial<PlannerConfig> = CLEAR_ALL) =>
      ids(plan(traces, over).filter((i) => i.reason === 'NEW'));
    const offered = newKanji([]);
    const two = offered.slice(0, 2).map(skipped);
    expect(newKanji(two).slice(0, 3)).toEqual(offered.slice(2));
    expect(newKanji(two)).toHaveLength(5);
    // The same two learnt in a lesson today would leave three.
    expect(newKanji(two.map((t) => ({ ...t, source: 'lesson' as const })))).toHaveLength(3);
    // They count as known for the words written with them (W10-2).
    expect(plan([], CLEAR_ALL).some((i) => i.reason === 'CONTEXT_UNLOCK')).toBe(false);
    expect(plan(two, CLEAR_ALL).some((i) => i.reason === 'CONTEXT_UNLOCK')).toBe(true);
  });

  it('no new kanji while due work exceeds twice the daily goal', () => {
    const due = (n: number) => kanji.slice(1000, 1000 + n).map((itemId) => trace({ itemId }));
    // 8.05 s each: 17 make 136.85 s, 18 make 144.9 s, against 2 × 70 s.
    const reasons = (n: number) => plan(due(n), { dailyGoalSeconds: 70 }).map((i) => i.reason);
    expect(reasons(17)).toContain('NEW');
    expect(reasons(18)).toEqual(Array(18).fill('DUE'));
  });

  it('"clear all due" plans every due item up to 200, then new kanji', () => {
    const due = (n: number) => kanji.slice(1000, 1000 + n).map((itemId) => trace({ itemId }));
    const all = (n: number) => plan(due(n), CLEAR_ALL);
    expect(all(150)).toHaveLength(155);
    expect(all(250)).toHaveLength(MAX_ITEMS);
    expect(all(250).every((i) => i.reason === 'DUE')).toBe(true);
    expect(all(500)).toHaveLength(MAX_ITEMS);
  });

  it('never exceeds the daily limit, repeats an item, or puts new before due', () => {
    const arbitraryTrace = fc.record({
      kanji: fc.integer({ min: 0, max: 300 }),
      learning: fc.boolean(),
      mc: fc.boolean(),
      reviewAt: fc.double({ min: -5, max: 5, noNaN: true }).map(ago),
      startedAt: fc.double({ min: 0, max: 3, noNaN: true }).map(ago),
      recall: fc.double({ min: 0, max: 1, noNaN: true }),
    });
    fc.assert(
      fc.property(
        fc.uniqueArray(arbitraryTrace, { selector: (t) => t.kanji, maxLength: 80 }),
        fc.integer({ min: 1, max: 1200 }),
        fc.integer({ min: 0, max: 50 }),
        fc.nat(),
        (list, budgetSeconds, newPerDayMax, seed) => {
          const traces = list.map((t) =>
            trace({
              itemId: kanji[t.kanji]!,
              state: t.learning ? 'learning' : 'graduated',
              step: t.learning && t.mc ? 'mc' : 'typed',
              reviewAt: t.reviewAt,
              startedAt: t.startedAt,
              belief: belief(t.recall),
            }),
          );
          const items = plan(traces, { budgetSeconds, newPerDayMax }, seed);
          expect(new Set(ids(items)).size).toBe(items.length);
          const exercises = items.flatMap((i) => i.exercises.map((e) => e.id));
          expect(new Set(exercises).size).toBe(exercises.length);

          const due = traces.filter((t) => t.reviewAt <= NOW).map((t) => t.itemId);
          const isNew = items.map((i) => i.reason === 'NEW');
          const firstNew = isNew.indexOf(true);
          const newItems = items.filter((i) => i.reason === 'NEW');
          if (firstNew >= 0) {
            expect(isNew.slice(firstNew).every(Boolean)).toBe(true);
            // A new kanji means that everything due is in the plan.
            expect(ids(items).slice(0, firstNew).sort()).toEqual([...due].sort());
          }
          const startedToday = traces.filter((t) => t.startedAt >= learningDay(NOW, 0)).length;
          expect(newItems.length).toBeLessThanOrEqual(Math.max(0, newPerDayMax - startedToday));
          for (const item of newItems)
            expect(traces.map((t) => t.itemId)).not.toContain(item.itemId);
        },
      ),
      { numRuns: 60 },
    );
  });
});

describe('exercises (AC4)', () => {
  it('by step, facet and state', () => {
    const word = { itemId: '1201260', itemType: 'word' } as const;
    const learning = { state: 'learning', step: 'mc' } as const;
    const first = (t: SnapshotTrace) => inputs(plan([t])[0]!);
    expect(first(trace({ itemId: '海', ...learning }))).toEqual(['E1 choice', 'E1 typed']);
    expect(first(trace({ itemId: '海', state: 'learning' }))).toEqual(['E1 typed']);
    expect(first(trace({ itemId: '海', step: 'mc' }))).toEqual(['E1 typed']);
    expect(first(trace({ ...word, ...learning, facet: 'context' }))).toEqual(['E4 typed']);
    expect(first(trace({ ...word, ...learning, facet: 'word_meaning' }))).toEqual([
      'E5 choice',
      'E5 typed',
    ]);
  });

  it('a new kanji has its lesson card, a choice and a typed exercise, and no trace yet', () => {
    const [item] = plan([]);
    expect(inputs(item!)).toEqual(['E1 choice', 'E1 typed']);
    expect(item!.lessonCard!.kanji).toBe(item!.itemId);
    expect(item!.traceId).toBeNull();
    expect(plan([trace({ itemId: '海' })])[0]!.lessonCard).toBeNull();
    for (const i of plan([])) expect(sessionItemSchema.safeParse(i).success).toBe(true);
  });

  it('says whether an item had graduated when it was planned (W09-5)', () => {
    const items = plan([trace({ itemId: '海' }), trace({ itemId: '森', state: 'learning' })]);
    expect(items.slice(0, 3).map((i) => [i.itemId, i.reason, i.graduated])).toEqual([
      ['森', 'DUE', false],
      ['海', 'DUE', true],
      ['日', 'NEW', false],
    ]);
    expect(PLANNER_VERSION).toBe('planner-10');
  });

  it('says what the recall was when it was planned, as the order uses it (W11-1 AC5)', () => {
    const items = plan([
      trace({ itemId: '海', belief: belief(0.62) }),
      trace({ itemId: '森', state: 'learning', belief: belief(0.99) }),
      trace({ itemId: '犬', belief: belief(0.31), missedDays: 3 }),
      trace({ itemId: '空', state: 'learning', belief: belief(0.2), missedDays: 3 }),
    ]);
    const recalls = new Map(items.map((i) => [i.itemId, i.recall]));
    expect(['海', '森', '犬', '空'].map((k) => recalls.get(k))).toEqual([0.62, 0.7, 0.31, 0.7]);
    const fresh = items.filter((i) => i.traceId === null);
    expect(fresh.length).toBeGreaterThan(0);
    for (const item of fresh) expect(item).toHaveProperty('recall', null);
    for (const item of items) expect(sessionItemSchema.parse(item).recall).toBe(item.recall);
  });

  it('leaves out what the release or the catalogue does not have', () => {
    const items = plan([
      trace({ itemId: 'x' }),
      trace({ itemId: '海', facet: 'recognition' }),
      trace({ itemId: '森' }),
    ]);
    expect(ids(items)[0]).toBe('森');
    expect(items.filter((i) => i.reason !== 'NEW')).toHaveLength(1);
  });

  it('what the release lacks costs no time, counts towards nothing and ends nothing (W09-1)', () => {
    const real = [trace({ itemId: '森' }), trace({ itemId: '海' })];
    // First in the order, 1,820 s of work, and far too much for the coming week.
    const gone = Array.from({ length: 200 }, (_, i) =>
      trace({ itemId: `gone-${i}`, state: 'learning', reviewAt: ago(1) }),
    );
    const without = planOver(ix, real);
    const withGone = planOver(ix, [...gone, ...real]);
    expect(ids(without.items)).toHaveLength(7);
    expect(ids(withGone.items)).toEqual(ids(without.items));
    expect(withGone.workload).toEqual(without.workload);
    expect(without.workload).toMatchObject({ catchUp: false, limitSeconds: 210 });

    // A new kanji that cannot be asked for: the next one takes its place in the daily limit.
    const noMeaning = indexOf({
      ...rows,
      kanji: rows.kanji.map((k) => (k.literal === '日' ? { ...k, meanings: [] } : k)),
      itemKeyword: rows.itemKeyword.filter((k) => k.itemId !== '日'),
    });
    expect(ids(planOver(noMeaning, [], { newPerDayMax: 1 }).items)).toEqual(['一']);

    // A due one comes first and costs 14 s, more than the 8.8 s: 森 (8.05 s) is still planned.
    const due = [trace({ itemId: '日', belief: belief(0) }), trace({ itemId: '森' })];
    const short = planOver(noMeaning, due, { budgetSeconds: 10 });
    expect(ids(short.items)).toEqual(['森']);
    expect(short).toEqual(planOver(noMeaning, due.slice(1), { budgetSeconds: 10 }));
  });
});

describe('new words and their card (W10-7, W10-2 AC 1-3)', () => {
  const SEA = '1201260'; // 海外
  /** 海外 is the only word of the curriculum with just these kanji: 海 and 外 alone are not common. */
  const seaRows = {
    ...rows,
    word: rows.word.map((w) => (['海', '外'].includes(w.headword) ? { ...w, isCommon: false } : w)),
  };
  const sea = indexOf(seaRows);
  const plan = (traces: readonly SnapshotTrace[], over: Partial<PlannerConfig> = {}) =>
    planOver(sea, traces, over).items;
  const later = { reviewAt: new Date(NOW.getTime() + 30 * DAY) };
  /** Kanji the learner knows well enough, not due. */
  const firm = (...literals: string[]) =>
    literals.map((itemId) => trace({ itemId, stability: 3, ...later }));
  /** Only words are new. */
  const NONE_NEW = { newPerDayMax: 0 };
  const wordItems = (items: readonly PlannedItem[]) =>
    items.filter((i) => i.itemType === 'word').map((i) => `${i.itemId} ${i.facet}`);
  const both = [`${SEA} context`, `${SEA} word_meaning`];
  const carded = (items: readonly PlannedItem[]) =>
    items.flatMap((i) => (i.wordCard ? [i.facet] : []));
  const due = ['日', '一', '人', '年', '大', '十'].map((itemId) => trace({ itemId }));

  it('unlocks when all its kanji have a meaning of three days or more', () => {
    const [inside, outside] = firm('海', '外') as [SnapshotTrace, SnapshotTrace];
    const at = (...traces: SnapshotTrace[]) => wordItems(plan(traces, NONE_NEW));
    expect(at(inside, outside)).toEqual(both);
    expect(at(inside, { ...outside, stability: 2.999 })).toEqual([]);
    expect(at(inside, { ...outside, stability: null, state: 'learning' })).toEqual([]);
    expect(at(inside, { ...outside, facet: 'recognition' })).toEqual([]);
    expect(at(inside)).toEqual([]);
    // Whatever is due of them.
    expect(at(inside, { ...outside, reviewAt: ago(1) })).toEqual(both);
  });

  it('is new with a reason of its own, no trace and no lesson', () => {
    for (const item of plan(firm('海', '外'), NONE_NEW)) {
      expect(item).toMatchObject({
        ...{ reason: 'CONTEXT_UNLOCK', traceId: null, graduated: false, lessonCard: null },
      });
      expect(item).not.toHaveProperty('lesson');
    }
  });

  it('one of the two items has the card: the one asked first', () => {
    for (let seed = 0; seed < 40; seed++) {
      const traces = [...firm('海', '外'), ...due.slice(0, seed % 7)];
      const { items, order } = planOver(sea, traces, NONE_NEW, seed);
      const ofWord = items.filter((i) => i.itemType === 'word');
      expect(wordItems(items)).toEqual(both);
      const firstId = order!.find((id) => ofWord.some((i) => i.exercises.some((e) => e.id === id)));
      const first = ofWord.find((i) => i.exercises.some((e) => e.id === firstId))!;
      expect(carded(items)).toEqual([first.facet]);
      expect(first.wordCard).toMatchObject({ text: '海外', reading: 'かいがい' });
      for (const planned of items) {
        expect(planned.lessonCard).toBeNull();
        if (planned !== first) expect(planned).not.toHaveProperty('wordCard');
        expect(() => sessionItemSchema.parse(planned)).not.toThrow();
      }
    }
  });

  it('a word that has started gets its other item, without a card, also when a kanji is forgotten', () => {
    const met = trace({ itemType: 'word', itemId: SEA, facet: 'context', ...later });
    // 1.3 × (4 + 7) = 14.3 s, of 88% of the time.
    const at = (budgetSeconds: number, ...traces: SnapshotTrace[]) =>
      plan([met, ...traces], { budgetSeconds, ...NONE_NEW });
    expect(at(16)).toEqual([]);
    for (const kanji of [
      [],
      firm('海', '外'),
      [trace({ itemId: '海', stability: 0.1, ...later })],
    ]) {
      const items = at(17, ...kanji);
      expect(wordItems(items)).toEqual([both[1]]);
      expect(items[0]).toMatchObject({ reason: 'CONTEXT_UNLOCK', traceId: null });
      expect(carded(items)).toEqual([]);
    }
    const meaning = trace({ itemType: 'word', itemId: SEA, facet: 'word_meaning', ...later });
    expect(wordItems(plan([meaning], NONE_NEW))).toEqual([both[0]]);
    // With both known there is nothing left to offer.
    expect(plan([met, meaning, ...firm('海', '外')], NONE_NEW)).toEqual([]);
  });

  it('comes with both its items or not at all', () => {
    // 10 + 9.1 + 14.3 = 33.4 s: 33.44 s and 32.56 s to fill.
    const at = (budgetSeconds: number) =>
      wordItems(plan(firm('海', '外'), { budgetSeconds, ...NONE_NEW }));
    expect([38, 37, 22].map(at)).toEqual([both, [], []]);
  });

  describe('a word with an item that the release cannot ask for', () => {
    // One word alone: there are no wrong choices to ask its meaning with.
    const alone = indexOf({ ...rows, word: rows.word.filter((w) => w.entSeq === Number(SEA)) });
    const noMeaning = indexOf({
      ...seaRows,
      word: seaRows.word.map((w) => (w.entSeq === Number(SEA) ? { ...w, senses: [] } : w)),
    });

    it.each([
      ['no wrong choices', alone],
      ['no meanings', noMeaning],
    ] as const)('is left out whole: %s', (_, release) => {
      const { items, order, workload } = planOver(release, firm('海', '外'), { newPerDayMax: 2 });
      // It takes no turn and no time, and nothing is left of its card.
      expect(items.map((i) => i.reason)).toEqual(['NEW', 'NEW']);
      expect(carded(items)).toEqual([]);
      expect(order).toHaveLength(4);
      const known = firm('海').concat(trace({ itemId: '外', ...later }));
      expect(workload).toEqual(planOver(release, known, { newPerDayMax: 2 }).workload);
      expect(planOver(release, firm('海', '外'), NONE_NEW).items).toEqual([]);
    });

    it('its known item stays a review', () => {
      const met = trace({ itemType: 'word', itemId: SEA, facet: 'context' });
      for (const release of [alone, noMeaning]) {
        const { items } = planOver(release, [met, ...firm('海', '外')], NONE_NEW);
        expect(items.map((i) => [i.facet, i.reason])).toEqual([['context', 'DUE']]);
      }
    });
  });

  it('takes turns with new kanji, and each item has at most one card', () => {
    const names = (items: readonly PlannedItem[]) => items.map((i) => `${i.itemId} ${i.facet}`);
    // More kanji than words have started last, so a word is first; its place in the list decides.
    const known = firm('海', '外', '百', '七');
    const [seven, hundred] = ['七', '百'].map((headword) =>
      String(rows.word.find((w) => w.headword === headword)!.entSeq),
    ) as [string, string];
    const { items } = planOver(sea, known, { newPerDayMax: 2 });
    expect(names(items)).toEqual([
      ...[`${seven} context`, `${seven} word_meaning`, '日 meaning'],
      ...[`${hundred} context`, `${hundred} word_meaning`, '一 meaning'],
      ...both,
    ]);
    expect(items.map((i) => Number(!!i.lessonCard) + Number(!!i.wordCard)).sort()).toEqual([
      ...[0, 0, 0],
      ...[1, 1, 1, 1, 1],
    ]);
    // A word started today, so a kanji is first.
    const today = trace({
      ...{ itemType: 'word', itemId: seven, facet: 'context', startedAt: NOW, ...later },
    });
    expect(names(planOver(sea, [...known, today], { newPerDayMax: 2 }).items).slice(0, 4)).toEqual([
      ...['日 meaning', `${seven} word_meaning`, '一 meaning', `${hundred} context`],
    ]);
  });
});

describe('an item missed on three days in a row is taught again (W10-5)', () => {
  const STUCK = { missedDays: 3 } as const;
  const word = { itemId: '1201260', itemType: 'word' } as const; // 海外
  const later = { reviewAt: new Date(NOW.getTime() + 30 * DAY) };
  const reading = (over: Partial<SnapshotTrace> = {}) =>
    trace({ ...word, facet: 'context', ...over });
  const meaning = (over: Partial<SnapshotTrace> = {}) =>
    trace({ ...word, facet: 'word_meaning', ...over });
  const NONE_NEW = { newPerDayMax: 0 };
  const due = ['日', '一', '人', '年', '大', '十'].map((itemId) => trace({ itemId }));
  const cardsOf = (items: readonly PlannedItem[]) =>
    items.flatMap((i) => [
      ...(i.lessonCard ? [`${i.lessonCard.kanji} ${i.facet}`] : []),
      ...(i.wordCard ? [`${i.wordCard.text} ${i.facet}`] : []),
    ]);

  it('a kanji: its card, the choice, then the typed question; its trace and state stay', () => {
    for (const over of [
      { state: 'graduated' },
      { state: 'learning' },
      { state: 'learning', step: 'mc' },
    ] as const) {
      const stuck = trace({ itemId: '海', ...over, ...STUCK });
      const { items, order } = planOver(ix, [stuck], NONE_NEW);
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({
        reason: 'RETEACH',
        traceId: stuck.id,
        graduated: over.state === 'graduated',
        lessonCard: { kanji: '海' },
      });
      expect(inputs(items[0]!)).toEqual(['E1 choice', 'E1 typed']);
      expect(items[0]).not.toHaveProperty('wordCard');
      expect(order).toEqual(['x1', 'x2']);
    }
  });

  it('the card is the same one that a new kanji has', () => {
    const [asNew] = plan([], { newPerDayMax: 1 });
    expect(asNew!.itemId).toBe('日');
    const [again] = plan([trace({ itemId: '日', ...STUCK })], NONE_NEW);
    expect(again!.lessonCard).toEqual(asNew!.lessonCard);
  });

  it('a word: its card, and for the reading only the typed question', () => {
    // The other item is known and not due.
    const one = (...traces: SnapshotTrace[]) => {
      const items = plan(traces, NONE_NEW);
      expect(items).toHaveLength(1);
      return items[0]!;
    };
    const asked = one(reading(STUCK), meaning(later));
    const chosen = one(meaning(STUCK), reading(later));
    expect([inputs(asked), inputs(chosen)]).toEqual([['E4 typed'], ['E5 choice', 'E5 typed']]);
    for (const item of [asked, chosen]) {
      expect(item).toMatchObject({
        reason: 'RETEACH',
        lessonCard: null,
        wordCard: { text: '海外', reading: 'かいがい' },
      });
      expect(() => sessionItemSchema.parse(item)).not.toThrow();
    }
  });

  it('of two items of a word taught again, the one asked first has the card', () => {
    const seen = new Set<string>();
    for (let seed = 0; seed < 40; seed++) {
      const [low, high] = [belief(0.5), belief(0.95)];
      const traces = [
        ...due.slice(0, seed % 7),
        reading({ ...STUCK, belief: seed % 2 ? low : high }),
        meaning({ ...STUCK, belief: seed % 3 ? low : high }),
      ];
      const { items, order } = planOver(ix, traces, NONE_NEW, seed);
      const ofWord = items.filter((i) => i.itemType === 'word');
      expect(ofWord.map((i) => i.reason)).toEqual(['RETEACH', 'RETEACH']);
      const firstId = order!.find((id) => ofWord.some((i) => i.exercises.some((e) => e.id === id)));
      const first = ofWord.find((i) => i.exercises.some((e) => e.id === firstId))!;
      expect(cardsOf(items)).toEqual([`海外 ${first.facet}`]);
      seen.add(first.facet);
    }
    expect([...seen].sort()).toEqual(['context', 'word_meaning']);
  });

  it('an ordinary question about the word never has the card, also when it is asked first', () => {
    // The easiest review is asked first.
    const traces = [
      ...due,
      meaning({ missedDays: 2, belief: belief(0.99) }),
      reading({ ...STUCK, belief: belief(0.3) }),
    ];
    const { items, order } = planOver(ix, traces, NONE_NEW);
    const [asked] = items.filter((i) => i.facet === 'word_meaning');
    expect([asked!.reason, order![0]]).toEqual(['DUE', asked!.exercises[0]!.id]);
    expect(cardsOf(items)).toEqual(['海外 context']);
    // Nor has a new one about a word the learner has met.
    const withNew = plan([reading(STUCK)], NONE_NEW);
    expect(withNew.map((i) => i.reason)).toEqual(['RETEACH', 'CONTEXT_UNLOCK']);
    expect(cardsOf(withNew)).toEqual(['海外 context']);
  });

  it('two missed days change nothing, and an ordinary item gets no card', () => {
    const [stuck, usual] = [trace({ itemId: '海', ...STUCK }), trace({ itemId: '森' })];
    const { items } = planOver(ix, [stuck, usual], NONE_NEW);
    expect(items.map((i) => [i.itemId, i.reason]).sort()).toEqual([
      ['森', 'DUE'],
      ['海', 'RETEACH'],
    ]);
    expect(cardsOf(items)).toEqual(['海 meaning']);
    const two = [{ ...stuck, missedDays: 2 }, usual];
    expect(planOver(ix, two)).toEqual(planOver(ix, [{ ...stuck, missedDays: 0 }, usual]));
  });

  it('without a choice in the release it is an ordinary review', () => {
    // One word alone: there are no wrong choices to ask its meaning with.
    const alone = indexOf({ ...rows, word: rows.word.filter((w) => w.entSeq === 1201260) });
    // Its reading is known and not due.
    const [stuck, other, known] = [meaning(STUCK), trace({ itemId: '森' }), reading(later)];
    const planned = planOver(alone, [stuck, other, known]);
    const [item] = planned.items.filter((i) => i.itemType === 'word');
    expect(item).toMatchObject({ reason: 'DUE', traceId: stuck.id, lessonCard: null });
    expect(inputs(item!)).toEqual(['E5 typed']);
    expect(cardsOf(planned.items.filter((i) => i.reason !== 'NEW'))).toEqual([]);
    // In all respects, its time included.
    expect(planned).toEqual(planOver(alone, [{ ...stuck, missedDays: 0 }, other, known]));
    const late = planOver(alone, [{ ...stuck, reviewAt: ago(5) }, known], NONE_NEW);
    expect(late.items.map((i) => i.reason)).toEqual(['OVERDUE']);
    // The reading has no choice to miss, so it is still taught again, and has the card.
    const both = planOver(alone, [stuck, reading(STUCK)], NONE_NEW).items;
    expect(both.map((i) => [i.facet, i.reason]).sort()).toEqual([
      ['context', 'RETEACH'],
      ['word_meaning', 'DUE'],
    ]);
    expect(cardsOf(both)).toEqual(['海外 context']);
  });

  it('new kanji come after it, as after any due item, and the same input gives the same plan', () => {
    const traces = [trace({ itemId: '海', ...STUCK }), reading(STUCK), meaning(STUCK), ...due];
    const first = planOver(ix, traces, {}, 7);
    const reasons = first.items.map((i) => i.reason);
    expect(reasons.slice(0, 9).sort()).toEqual([
      ...Array<string>(6).fill('DUE'),
      ...Array<string>(3).fill('RETEACH'),
    ]);
    expect(reasons.slice(9)).toEqual(Array(5).fill('NEW'));
    expect(planOver(ix, [...traces].reverse(), {}, 7)).toEqual(first);
  });
});

describe('golden plans (W09-3)', () => {
  /** What is asked, in which order and why; the texts only as a hash. */
  const summaryOf = ({ items, order, workload }: SessionPlan) => {
    const nameOf = new Map(
      items.flatMap((i) =>
        i.exercises.map((e) => [e.id, `${i.itemId} ${e.spec.type} ${e.spec.input}`]),
      ),
    );
    return {
      items: items.map((i) => `${i.itemId} ${i.facet} ${i.reason}`),
      order: order!.map((id) => nameOf.get(id)),
      // Rounded: the last digits may differ from one Node version to the next.
      workload: { ...workload!, forecastSeconds: Number(workload!.forecastSeconds.toFixed(6)) },
      textsSha256: createHash('sha256').update(JSON.stringify(items)).digest('hex'),
    };
  };

  it('six named learners', () => {
    const plans = Object.entries(NAMED_LEARNERS).map(([name, { traces, config: c, now }]) => [
      name,
      summaryOf(planSession({ traces }, ix, c, now, 1)),
    ]);
    checkGolden(new URL('./__golden__/plans.json', import.meta.url), {
      planner: PLANNER_VERSION,
      release: ix.semver,
      plans: Object.fromEntries(plans) as unknown,
    });
  });

  it('a changed plan needs a new planner version, and a new version new golden plans', () => {
    const stored = { planner: 'planner-1', release: '1.0.0', plans: { a: ['x1'] } };
    const changed = { ...stored, plans: { a: ['x2'] } };
    expect(goldenProblem(stored, structuredClone(stored))).toBeNull();
    expect(goldenProblem(stored, changed)).toMatch('PLANNER_VERSION is still planner-1');
    expect(goldenProblem(stored, { ...changed, planner: 'planner-2' })).toMatch('Check the change');
    expect(goldenProblem(stored, { ...stored, planner: 'planner-2' })).toMatch('UPDATE_GOLDEN=1');
    expect(goldenProblem(null, stored)).toMatch('UPDATE_GOLDEN=1');
  });
});
