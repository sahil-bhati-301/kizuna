// W09-1 AC 1, 3-6 and W10-2 AC2: which items a session takes, by hand-computed figures. No release
// needed, but for the time it takes to plan.
import type { AnswerSpeed, SnapshotTrace } from '@kizuna/memory';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { planSession, RETEACH_AFTER_DAYS, selectItems, type PlannerConfig } from '../src/index.js';
import { fixtureRows, indexOf } from './fixture.js';

type Candidates = Parameters<typeof selectItems>[0];
type Known = Candidates['known'][number];
type Fresh = Candidates['fresh'][number];

const DAY = 86_400_000;
const NOW = new Date('2026-12-31T12:00:00.000Z');
const learningDay = (from: Date, n: number) =>
  new Date((Math.floor(from.getTime() / DAY) + n) * DAY);
/** The start of the n-th learning day from today. */
const day = (n: number) => learningDay(NOW, n);
const before = (date: Date) => new Date(date.getTime() - 1);

const config = (over: Partial<PlannerConfig> = {}): PlannerConfig => ({
  budgetSeconds: 600,
  dailyGoalSeconds: 600,
  newPerDayMax: 5,
  learningDay,
  speeds: [],
  retention: 0.9,
  ...over,
});
let nextId = 0;
/** A graduated kanji meaning that is due now with recall 0.9, unless told otherwise. */
const known = (over: Partial<Known> = {}): Known => {
  const id = `t${String(++nextId).padStart(5, '0')}`;
  return {
    id,
    itemType: 'kanji',
    itemId: `item-${id}`,
    facet: 'meaning',
    state: 'graduated',
    step: 'typed',
    startedAt: day(-30),
    reviewAt: NOW,
    recall: 0.9,
    missedDays: 0,
    ...over,
  };
};
const many = (n: number, over: Partial<Known>) => Array.from({ length: n }, () => known(over));
const LEARNING = { state: 'learning', step: 'typed' } as const;
const CHOICE_FIRST = { state: 'learning', step: 'mc' } as const;
const kanji = (n: number) =>
  Array.from({ length: n }, (_, i): Fresh => ({
    itemType: 'kanji',
    itemId: `new-${i}`,
    facet: 'meaning',
  }));
const select = (
  traces: readonly Known[],
  fresh: readonly Fresh[] = [],
  over: Partial<PlannerConfig> = {},
) => selectItems({ known: traces, fresh }, config(over), NOW);
const typed = (exerciseType: string, seconds: number): AnswerSpeed => ({
  exerciseType,
  mode: 'typed',
  seconds,
});
const newIn = ({ items }: ReturnType<typeof select>) =>
  items.filter((i) => i.traceId === null).length;

describe('selectItems: items and their cost (AC1, AC4)', () => {
  it('gives each item its reason, inputs and planned seconds', () => {
    const traces = [
      known({ facet: 'recognition', recall: 0.4 }),
      known({ ...CHOICE_FIRST, reviewAt: day(-1) }),
      known({ ...CHOICE_FIRST, itemType: 'word', facet: 'context', reviewAt: day(0) }),
      known({ reviewAt: new Date(NOW.getTime() + 1) }),
    ];
    const [recognition, meaning, context] = traces.map((t) => ({
      itemType: t.itemType,
      itemId: t.itemId,
      facet: t.facet,
      traceId: t.id,
    }));
    const close = (n: number) => expect.closeTo(n, 9) as number;
    expect(select(traces, kanji(1)).items).toEqual([
      // 1.3 × (4 + 7), 1.3 × 7, 1.6 × 7 and 20 + 1.3 × (4 + 7).
      { ...meaning, reason: 'DUE', inputs: ['choice', 'typed'], seconds: close(14.3) },
      { ...context, reason: 'DUE', inputs: ['typed'], seconds: close(9.1) },
      { ...recognition, reason: 'DUE', inputs: ['typed'], seconds: close(11.2) },
      {
        ...kanji(1)[0],
        traceId: null,
        reason: 'NEW',
        inputs: ['choice', 'typed'],
        seconds: close(34.3),
      },
    ]);
  });

  it.each([
    ['meaning', 11],
    ['reading_on', 12],
    ['reading_kun', 12],
    ['recognition', 13],
    ['context', 14],
    ['word_meaning', 15],
  ] as const)('accepts %s, at the speed of its own exercise', (facet, speed) => {
    const speeds = [11, 12, 13, 14, 15].map((s, i) => typed(`E${i + 1}`, s));
    const fresh: Fresh = { itemType: 'word', itemId: 'new', facet };
    const { items } = select([known({ facet, recall: 0.5 })], [fresh], { speeds });
    expect(items.map((i) => i.facet)).toEqual([facet, facet]);
    expect(items[0]!.seconds).toBeCloseTo(1.5 * speed, 9);
    // The typed answer and, but for context, a choice of 4 s.
    const answers = speed + (facet === 'context' ? 0 : 4);
    expect(items[1]!.seconds).toBeCloseTo(10 + 1.3 * answers, 9);
  });

  it('a new word costs 10 s once for its card, on the first of its items', () => {
    const word = { itemType: 'word', itemId: 'w' } as const;
    const fresh: Fresh[] = [
      { ...word, facet: 'context' },
      { ...word, facet: 'word_meaning' },
    ];
    // 1.3 × 7 and 1.3 × (4 + 7).
    const seconds = (traces: readonly Known[], list = fresh) =>
      select(traces, list).items.flatMap((i) => (i.traceId === null ? [i.seconds] : []));
    const close = (list: number[]) => list.map((s) => expect.closeTo(s, 9) as number);
    expect(seconds([])).toEqual(close([19.1, 14.3]));
    expect(seconds([], [fresh[1]!, fresh[0]!])).toEqual(close([24.3, 9.1]));
    // Met before, due or not.
    for (const reviewAt of [NOW, day(3)]) {
      const met = known({ ...word, facet: 'context', reviewAt });
      expect(seconds([met], [fresh[1]!])).toEqual(close([14.3]));
    }
  });

  it('a new word is unlocked by its kanji, a new kanji is just new (W09-2)', () => {
    const word = { itemType: 'word', itemId: '1201260' } as const;
    const traces = [known({ ...word, itemId: 'w', facet: 'context' })];
    const fresh: Fresh[] = [
      { ...word, facet: 'context' },
      { ...word, facet: 'word_meaning' },
      ...kanji(1),
    ];
    const { items } = select(traces, fresh);
    // The last one to start was a word, so now it is a kanji's turn (W10-2).
    expect(items.map((i) => [i.itemType, i.facet, i.reason])).toEqual([
      ['word', 'context', 'DUE'],
      ['kanji', 'meaning', 'NEW'],
      ['word', 'context', 'CONTEXT_UNLOCK'],
      ['word', 'word_meaning', 'CONTEXT_UNLOCK'],
    ]);
  });

  it('fills 88% of the time in strict order, without filling gaps', () => {
    const [first, second, third] = [
      known({ ...LEARNING, reviewAt: day(-2) }), // 9.1 s
      known({ ...CHOICE_FIRST, reviewAt: day(-1) }), // 14.3 s
      known({ recall: 1 }), // 7 s
    ] as const;
    const ids = (budgetSeconds: number) =>
      select([third, second, first], [], { budgetSeconds }).items.map((i) => i.traceId);
    // 22, 23.76, 29.92 and 30.8 s to fill.
    expect(ids(25)).toEqual([first.id]);
    expect(ids(27)).toEqual([first.id, second.id]);
    expect(ids(34)).toEqual([first.id, second.id]);
    expect(ids(35)).toEqual([first.id, second.id, third.id]);
  });
});

describe('selectItems: an item missed on three days in a row is taught again (W10-5)', () => {
  const word = { itemType: 'word', itemId: 'w' } as const;
  const STUCK = { missedDays: 3 } as const;
  const close = (n: number) => expect.closeTo(n, 9) as number;
  const costs = (traces: readonly Known[], fresh: readonly Fresh[] = []) =>
    select(traces, fresh).items.map((i) => [i.facet, i.reason, i.seconds]);

  it('from the third day on, due or overdue; two days are not enough', () => {
    expect(RETEACH_AFTER_DAYS).toBe(3);
    const reasons = (reviewAt: Date) =>
      [0, 1, 2, 3, 4, 40].map((missedDays) => {
        const [item] = select([known({ missedDays, reviewAt })]).items;
        return [item!.reason, item!.inputs.join()];
      });
    const [ordinary, again] = [(r: string) => [r, 'typed'], ['RETEACH', 'choice,typed']];
    const due = ordinary('DUE');
    const overdue = ordinary('OVERDUE');
    expect(reasons(NOW)).toEqual([due, due, due, again, again, again]);
    expect(reasons(day(-9))).toEqual([overdue, overdue, overdue, again, again, again]);
  });

  it.each([
    // The answers × (2 − recall), and one card: 20 s for a kanji, 10 s for a word.
    ['meaning', { recall: 0.6 }, 1.4 * 11 + 20],
    ['reading_on', { recall: 0.6 }, 1.4 * 11 + 20],
    ['reading_kun', { recall: 0 }, 2 * 11 + 20],
    ['recognition', { recall: 1 }, 11 + 20],
    ['word_meaning', { ...word, recall: 0.5 }, 1.5 * 11 + 10],
    ['context', { ...word, recall: 0.5 }, 1.5 * 7 + 10],
    // In Learning the chance is 70%, whatever the recall and the step.
    ['meaning', { ...LEARNING, recall: 0.2 }, 1.3 * 11 + 20],
    ['meaning', { ...CHOICE_FIRST, recall: 0.2 }, 1.3 * 11 + 20],
    ['word_meaning', { ...word, ...LEARNING }, 1.3 * 11 + 10],
    ['context', { ...word, ...CHOICE_FIRST }, 1.3 * 7 + 10],
  ] as const)('%s, %o: its inputs, reason and %d seconds', (facet, over, seconds) => {
    const trace = known({ ...over, ...STUCK, facet });
    expect(select([trace]).items).toEqual([
      {
        itemType: trace.itemType,
        itemId: trace.itemId,
        facet,
        traceId: trace.id,
        reason: 'RETEACH',
        inputs: facet === 'context' ? ['typed'] : ['choice', 'typed'],
        seconds: close(seconds),
      },
    ]);
  });

  it('the facets of one kanji or word share the card; the first one taken pays for it', () => {
    const at = (recall: number) => ({ ...STUCK, recall });
    const [low, high] = [at(0.5), at(0.8)];
    // Lowest recall first. 16.5 and 13.2 s for a choice and a typed answer, 10.5 and 8.4 s typed.
    expect(
      costs([
        known({ ...word, ...high, facet: 'word_meaning' }),
        known({ ...word, ...low, facet: 'context' }),
      ]),
    ).toEqual([
      ['context', 'RETEACH', close(20.5)],
      ['word_meaning', 'RETEACH', close(13.2)],
    ]);
    expect(
      costs([
        known({ ...word, ...low, facet: 'word_meaning' }),
        known({ ...word, ...high, facet: 'context' }),
      ]),
    ).toEqual([
      ['word_meaning', 'RETEACH', close(26.5)],
      ['context', 'RETEACH', close(8.4)],
    ]);
    const ofKanji = { itemId: '海' };
    expect(
      costs([
        known({ ...ofKanji, ...high, facet: 'reading_on' }),
        known({ ...ofKanji, ...low }),
        known({ ...high, itemId: '森' }),
      ]),
    ).toEqual([
      ['meaning', 'RETEACH', close(36.5)],
      ['reading_on', 'RETEACH', close(13.2)],
      ['meaning', 'RETEACH', close(33.2)],
    ]);
  });

  it('an ordinary item of the same word has no part in the card, and a new one needs none', () => {
    const traces = [
      known({ ...word, facet: 'word_meaning', recall: 0.4, missedDays: 2 }),
      known({ ...word, ...STUCK, facet: 'context', recall: 0.5 }),
    ];
    expect(costs(traces)).toEqual([
      ['word_meaning', 'DUE', close(11.2)],
      ['context', 'RETEACH', close(20.5)],
    ]);
    // A kanji and a word may have the same ID.
    const both = [known({ ...STUCK, itemId: 'w', recall: 0.4 }), traces[1]!];
    expect(costs(both).map((i) => i[2])).toEqual([close(37.6), close(20.5)]);
    expect(costs([traces[1]!], [{ ...word, facet: 'word_meaning' }])).toEqual([
      ['context', 'RETEACH', close(20.5)],
      ['word_meaning', 'CONTEXT_UNLOCK', close(14.3)],
    ]);
  });

  it('keeps its place among the due items, and what does not fit ends the session', () => {
    const traces = [
      known({ recall: 0.3 }),
      known({ recall: 0.6 }),
      known({ recall: 0.9 }),
      known({ ...LEARNING, reviewAt: day(-1) }),
      known({ ...LEARNING, reviewAt: day(-2) }),
    ];
    const orderOf = (list: readonly Known[], over: Partial<PlannerConfig> = {}) =>
      select(list, [], over).items.map((i) => i.traceId);
    const usual = orderOf(traces);
    expect(usual).toHaveLength(5);
    for (const stuck of traces)
      expect(orderOf(traces.map((t) => (t === stuck ? { ...t, ...STUCK } : t)))).toEqual(usual);

    // 35.4 s for the first with its card, then 8.4 s: 88% of 40, 41, 49 and 50 s.
    const [first, second] = [known({ ...STUCK, recall: 0.6 }), known({ recall: 0.8 })];
    const count = (budgetSeconds: number) => orderOf([first, second], { budgetSeconds }).length;
    expect([40, 41, 49, 50].map(count)).toEqual([0, 1, 1, 2]);
  });

  it('its cards count once in the work that is due, which decides on catch-up', () => {
    // Twice the goal of 70 s. An ordinary review is 7 s, one taught again 11 s and its card.
    const catchUp = (n: number, ...stuck: Known[]) =>
      select([...many(n, { recall: 1 }), ...stuck], [], { dailyGoalSeconds: 70 }).workload.catchUp;
    const one = known({ ...STUCK, recall: 1 });
    // 105 + 31 and 112 + 31.
    expect([15, 16].map((n) => catchUp(n, one))).toEqual([false, true]);
    // 98 + 22 + 20 and 105 + 22 + 20.
    const other = known({ ...STUCK, recall: 1, itemId: one.itemId, facet: 'reading_on' });
    expect([14, 15].map((n) => catchUp(n, one, other))).toEqual([false, true]);
    // Also when the session itself has no room for it.
    const short = select([...many(16, { recall: 1 }), one], [], {
      dailyGoalSeconds: 70,
      budgetSeconds: 10,
    });
    expect(short.workload.catchUp).toBe(true);
  });

  it.each<[string, number, Partial<Known>[]]>([
    // G(1) = 8.555547 and what follows a Learning item today = 21.4594569 − 9.1 (see below).
    ['a graduated kanji: 1.5 × 11 + 20 + 0.5 × G(1)', 40.7777735, [{ recall: 0.5 }]],
    ['a kanji in Learning: 1.3 × 11 + 20 and what follows', 46.6594569, [LEARNING]],
    ['a word reading in Learning', 31.4594569, [{ ...word, ...LEARNING, facet: 'context' }]],
    [
      'both facets of a word: 10.5 + 16.5 + 10 + G(1)',
      45.555547,
      [
        { ...word, facet: 'context', recall: 0.5 },
        { ...word, facet: 'word_meaning', recall: 0.5 },
      ],
    ],
  ])('forecast: %s', (_, seconds, traces) => {
    const { workload } = select(traces.map((t) => known({ ...t, ...STUCK })));
    expect(workload.forecastSeconds * 7).toBeCloseTo(seconds, 6);
  });

  it('gives the same whatever order the traces come in', () => {
    const traces = [
      known({ ...word, ...STUCK, facet: 'context', recall: 0.5 }),
      known({ ...word, ...STUCK, facet: 'word_meaning', recall: 0.5 }),
      known({ ...STUCK, recall: 0.7 }),
      known(),
    ];
    expect(select([...traces].reverse(), kanji(3))).toEqual(select(traces, kanji(3)));
  });
});

describe('selectItems: the workload (AC3, AC5, AC6)', () => {
  /** Expected seconds over all seven days. */
  const total = (traces: readonly Known[], over: Partial<PlannerConfig> = {}) =>
    select(traces, [], over).workload.forecastSeconds * 7;
  const word = { itemType: 'word' } as const;
  const own = [
    typed('E5', 10),
    { exerciseType: 'E5', mode: 'mc', seconds: 2 } satisfies AnswerSpeed,
  ];

  // With typed 7 s, r = 0.9 and f = 3 (w[2] = 2.3065 days):
  // G(6..0) = 7.7, 8.47, 8.547, 8.5547, 8.55547, 8.555547, 8.5555547
  // L(6..0) = 9.1, 11.83, 12.649, 18.2847, 20.51441, 21.237223, 21.4594569
  it.each<[string, number, Partial<Known>, Partial<PlannerConfig>?]>([
    ['graduated, on the last day', 7.7, { reviewAt: day(6) }],
    ['at the very end of the week', 7.7, { reviewAt: before(day(7)) }],
    ['after the week', 0, { reviewAt: day(7) }],
    ['at the end of day 5: may be missed once', 8.47, { reviewAt: before(day(6)) }],
    ['later today: recall as wanted', 8.5555547, { reviewAt: before(day(1)), recall: 0.95 }],
    ['due now: 1.5 × 7 + 0.5 × G(1)', 14.7777735, { recall: 0.5 }],
    ['long overdue: the same', 14.7777735, { recall: 0.5, reviewAt: day(-9) }],
    ['Learning, due now', 21.4594569, LEARNING],
    ['Learning on day 3', 18.2847, { ...LEARNING, reviewAt: day(3) }],
    ['with a choice first: 5.2 s more', 17.849, { ...CHOICE_FIRST, reviewAt: day(4) }],
    [
      'a word reading has no choice',
      12.649,
      { ...CHOICE_FIRST, ...word, facet: 'context', reviewAt: day(4) },
    ],
    ['Learning after the week', 0, { ...CHOICE_FIRST, reviewAt: day(7) }],
    [
      'own speeds: 1.3 × (10 + 2)',
      15.6,
      { ...CHOICE_FIRST, ...word, facet: 'word_meaning', reviewAt: day(6) },
      { speeds: own },
    ],
    // f = 8 days, so graduating adds nothing. G: 8.4, then 8.4 + 0.2 × 8.4.
    ['graduated, 80% wanted', 10.08, { reviewAt: day(5) }, { retention: 0.8 }],
    ['Learning, 80% wanted', 12.8947, { ...LEARNING, reviewAt: day(3) }, { retention: 0.8 }],
  ])('forecast: %s', (_, seconds, trace, over) => {
    expect(total([known(trace)], over)).toBeCloseTo(seconds, 6);
  });

  it('adds up over the traces, and a new item adds what follows today', () => {
    const traces = [known(LEARNING), known({ reviewAt: day(6) })];
    expect(total(traces)).toBeCloseTo(29.1594569, 6);
    // 0.7 × G(3) + 0.3 × L(1) = 12.3594569 each.
    const { items, workload } = select(traces, kanji(2));
    expect(items).toHaveLength(3);
    expect(workload.forecastSeconds * 7).toBeCloseTo(53.8783707, 6);
  });

  it('holds the limit and the speeds used: own ones, else 7 and 4 seconds', () => {
    const normal = { typed: 7, choice: 4 };
    const table = { E1: normal, E2: normal, E3: normal, E4: normal, E5: normal };
    expect(select([]).workload).toEqual({
      forecastSeconds: 0,
      limitSeconds: 210,
      speeds: table,
      catchUp: false,
    });
    const speeds = [typed('E1', 10), ...own.slice(1)];
    // "Clear all due": 35% of 200 typed answers. The session's own time does not matter.
    const all = { dailyGoalSeconds: null, budgetSeconds: 60, speeds };
    expect(select([], [], all).workload).toMatchObject({
      limitSeconds: expect.closeTo(700, 9) as number,
      speeds: { ...table, E1: { typed: 10, choice: 4 }, E5: { typed: 7, choice: 2 } },
    });
  });

  it('adds new items only while the forecast with them stays under 35% of the goal', () => {
    // A goal of 300 s: 735 s in the week. Each review of tomorrow is 8.555547 s, each new item
    // 12.3594569 s. 82 and 2 make 726.3; 83 and 2 make 734.8; 84 and 1 make 731.0.
    const added = (n: number, over: Partial<PlannerConfig> = {}) =>
      select(many(n, { reviewAt: day(1) }), kanji(9), { dailyGoalSeconds: 300, ...over });
    expect([82, 83, 84, 85].map((n) => newIn(added(n)))).toEqual([2, 2, 1, 0]);
    expect(added(83).workload.forecastSeconds * 7).toBeCloseTo(734.8293148, 6);
    // Over the limit, what is due is still planned.
    const full = select([...many(120, { reviewAt: day(1) }), known()], kanji(9), {
      dailyGoalSeconds: 300,
    });
    expect(full.items.map((i) => i.reason)).toEqual(['DUE']);
    // "Clear all due": 3,430 s; 399 reviews make 3,413.7 and one new item 3,426.0.
    const clearAll = { dailyGoalSeconds: null, budgetSeconds: null };
    expect([399, 400].map((n) => newIn(added(n, clearAll)))).toEqual([1, 0]);
  });

  it('the daily limit is what is left after the kanji started today', () => {
    const later = { reviewAt: day(2) };
    const traces = [
      known({ ...later, startedAt: day(0) }),
      known({ ...later, startedAt: before(day(0)) }),
      known({ ...later, startedAt: day(0), itemType: 'word', facet: 'word_meaning' }),
      known({ ...later, startedAt: day(0), facet: 'reading_on' }),
      // Skipped with "I already know this" (W10-6 Q1a).
      known({ ...later, startedAt: day(0), source: 'self_report' }),
    ];
    expect(newIn(select(traces, kanji(9), { newPerDayMax: 3 }))).toBe(2);
    expect(newIn(select(traces, kanji(9), { newPerDayMax: 0 }))).toBe(0);
  });

  it('is in catch-up from more than twice the daily capacity on', () => {
    // 7 s each; twice the goal of 70 s is 20 of them.
    const due = (n: number, over: Partial<PlannerConfig> = {}) =>
      select(many(n, { recall: 1 }), kanji(1), { dailyGoalSeconds: 70, ...over });
    expect([due(20).workload.catchUp, newIn(due(20))]).toEqual([false, 1]);
    expect([due(21).workload.catchUp, newIn(due(21))]).toEqual([true, 0]);
    const clearAll = { dailyGoalSeconds: null, budgetSeconds: null };
    expect([400, 401].map((n) => due(n, clearAll).workload.catchUp)).toEqual([false, true]);
  });
});

describe('selectItems: new kanji and new words take turns (W10-2 AC2)', () => {
  const FACETS = ['context', 'word_meaning'] as const;
  const wordItem = (itemId: string, facet: (typeof FACETS)[number]): Fresh => ({
    ...{ itemType: 'word', itemId, facet },
  });
  const word = (itemId: string) => FACETS.map((facet) => wordItem(itemId, facet));
  const words = (n: number) => Array.from({ length: n }, (_, i) => word(`w${i}`)).flat();
  const one = (itemId: string): Fresh => ({ itemType: 'kanji', itemId, facet: 'meaning' });
  const newItems = ({ items }: ReturnType<typeof select>) => items.filter((i) => !i.traceId);
  /** What starts, in order: "K0 W0 K1", with the items of each. */
  const turns = (result: ReturnType<typeof select>) => {
    const names = newItems(result).map((i) => i.itemId.replace('new-', 'K').replace('w', 'W'));
    return [...new Set(names)].join(' ');
  };
  /** A trace that is not due for a long time, so it costs nothing. */
  const started = (startedAt: Date, over: Partial<Known> = {}) =>
    known({ startedAt, reviewAt: day(60), ...over });
  const startedWord = (startedAt: Date, itemId: string, facet: Known['facet'] = 'context') =>
    started(startedAt, { itemType: 'word', itemId, facet });
  const SKIPPED = { source: 'self_report' } as const;
  /** The last thing to start was a kanji, so the first turn is a word's. */
  const WORD_FIRST = () => [started(day(-1))];

  // A kanji costs 20 + 1.3 × (4 + 7) = 34.3 s, a word 10 + 1.3 × 7 + 1.3 × (4 + 7) = 33.4 s.

  it('a kanji, then a word; what is left of one kind goes on alone', () => {
    expect(turns(select([], [...kanji(2), ...words(4)]))).toBe('K0 W0 K1 W1 W2 W3');
    expect(turns(select([], [...kanji(4), ...words(1)]))).toBe('K0 W0 K1 K2 K3');
    expect(turns(select([], words(2)))).toBe('W0 W1');
    expect(turns(select(WORD_FIRST(), kanji(2)))).toBe('K0 K1');
    expect(turns(select(WORD_FIRST(), [...kanji(2), ...words(2)]))).toBe('W0 K0 W1 K1');
  });

  it('only the order within each kind counts, and the items of a word may be apart', () => {
    const [[a, b], [c, d]] = [word('w1'), word('w0')];
    const expected = [
      ...['K K1 meaning', 'W w1 context', 'W w1 word_meaning'],
      ...['K K0 meaning', 'W w0 word_meaning', 'W w0 context'],
    ];
    for (const fresh of [
      [a, b, d, c, one('K1'), one('K0')],
      [a, one('K1'), d, c, b, one('K0')],
      [one('K1'), one('K0'), a, d, b, c],
    ])
      expect(
        newItems(select([], fresh as Fresh[])).map(
          (i) => `${i.itemType === 'kanji' ? 'K' : 'W'} ${i.itemId} ${i.facet}`,
        ),
      ).toEqual(expected);
  });

  it.each<[string, () => readonly Known[], 'K' | 'W']>([
    ['nothing has started yet', () => [], 'K'],
    ['only a kanji, long ago', () => [started(day(-90))], 'W'],
    ['only a word', () => [startedWord(day(-1), 'a')], 'K'],
    ['only a skipped kanji, which had no lesson', () => [started(day(0), SKIPPED)], 'K'],
    [
      'skipped kanji take no turn, and do not hide the day before (W10-6)',
      () => [started(day(-1)), started(day(0), SKIPPED), started(day(0), SKIPPED)],
      'W',
    ],
    ['one of each', () => [started(day(-1)), startedWord(day(-1), 'a')], 'K'],
    [
      'two kanji and a word',
      () => [started(day(-1)), started(day(-1)), startedWord(day(-1), 'a')],
      'W',
    ],
    [
      'a word counts once, whatever is known of it',
      () => [
        ...[started(day(-1)), started(day(-1))],
        ...[startedWord(day(-1), 'a'), startedWord(day(-1), 'a', 'word_meaning')],
      ],
      'W',
    ],
    [
      'a kanji counts by its meaning only',
      () => [
        started(day(-1), { itemId: '海' }),
        started(day(-1), { itemId: '海', facet: 'reading_on' }),
        startedWord(day(-1), 'a'),
      ],
      'K',
    ],
    [
      'the latest day decides: a word, after many kanji',
      () => [...many(9, { startedAt: day(-2), reviewAt: day(60) }), startedWord(day(-1), 'a')],
      'K',
    ],
    [
      'the latest day decides: a kanji, after many words',
      () => [...['a', 'b', 'c'].map((id) => startedWord(before(day(-1)), id)), started(day(-1))],
      'W',
    ],
    [
      'today counts, by learning days and not by the hour',
      () => [started(day(0)), started(new Date(day(0).getTime() + 1)), startedWord(NOW, 'a')],
      'W',
    ],
  ])('whose turn is first: %s', (_, traces, first) => {
    const names = turns(select(traces(), [...kanji(3), ...words(3)])).split(' ');
    expect(names.map((n) => n[0]).join('')).toBe(first === 'K' ? 'KWKWKW' : 'WKWKWK');
    // The order of the traces does not matter.
    const turned = select([...traces()].reverse(), [...kanji(3), ...words(3)]);
    expect(turns(turned).split(' ')).toEqual(names);
  });

  it('the daily limit counts new kanji only; when it is used up, words go on', () => {
    const fresh = [...kanji(9), ...words(5)];
    const at = (newPerDayMax: number, traces: readonly Known[] = []) =>
      turns(select(traces, fresh, { newPerDayMax }));
    expect(at(2)).toBe('K0 W0 K1 W1 W2 W3 W4');
    expect(at(0)).toBe('W0 W1 W2 W3 W4');
    // A kanji and a word started today: one of three kanji is used up.
    const today = [started(day(0)), startedWord(day(0), 'a')];
    expect(at(3, today)).toBe('K0 W0 K1 W1 W2 W3 W4');
    expect(at(1, today)).toBe('W0 W1 W2 W3 W4');
  });

  it('a new reading of a kanji uses up none of the limit', () => {
    const reading: Fresh = { itemType: 'kanji', itemId: '海', facet: 'reading_on' };
    const { items } = select([known({ itemId: '海', reviewAt: day(9) })], [reading, one('森')], {
      newPerDayMax: 1,
    });
    expect(items.map((i) => i.itemId)).toEqual(['海', '森']);
    expect(newIn(select([], [reading], { newPerDayMax: 0 }))).toBe(1);
  });

  it('a word takes both its items or none, one that has started only the other', () => {
    // One review of 7 s, then 33.48 s or 32.6 s are left: a word needs 33.4 s.
    const review = () => known({ recall: 1, startedAt: day(-3) });
    const taken = (budgetSeconds: number, traces: readonly Known[] = []) =>
      newItems(select([review(), ...traces], words(3), { budgetSeconds })).map((i) => i.facet);
    expect(taken(46)).toEqual(['context', 'word_meaning']);
    expect(taken(45)).toEqual([]);
    // Its reading is known: 14.3 s without a card. 14.12 s, then 15 s are left.
    const met = [startedWord(day(-9), 'w0')];
    const rest = (budgetSeconds: number) =>
      newItems(
        select([review(), ...met], [wordItem('w0', 'word_meaning'), ...word('w1')], {
          budgetSeconds,
        }),
      ).map((i) => [i.itemId, i.seconds]);
    expect(rest(24)).toEqual([]);
    expect(rest(25)).toEqual([['w0', expect.closeTo(14.3, 9)]]);
  });

  it('the first turn that does not fit the time ends the new items, for both kinds', () => {
    // 7 s of review, then 33.48 s are left: a word fits, a kanji does not.
    const review = () => known({ recall: 1, startedAt: day(-3) });
    const fresh = [...kanji(3), ...words(3)];
    const over = { budgetSeconds: 46 };
    // The review is of a kanji, so the first turn is a word's; then nothing fits.
    expect(turns(select([review()], fresh, over))).toBe('W0');
    const kanjiFirst = [review(), startedWord(day(-1), 'a')];
    expect(turns(select(kanjiFirst, fresh, over))).toBe('');
    // Nor does a cheaper one of the same kind: w0 costs 33.4 s, the rest of `a` 14.3 s.
    const cheaper = [...word('w0'), wordItem('a', 'word_meaning')];
    expect(turns(select(kanjiFirst, cheaper, { budgetSeconds: 45 }))).toBe('');
    // 34.3 + 33.4 = 67.7 s: 67.76 s and 66.88 s to fill.
    const first = (budgetSeconds: number) => turns(select([], fresh, { budgetSeconds }));
    expect([77, 76].map(first)).toEqual(['K0 W0', 'K0']);
  });

  it('nor do later ones follow a turn that the brake stops', () => {
    // 735 s in the week. Each review of tomorrow is 8.555547 s; a kanji adds 12.3594569 s, a word
    // twice that. 83 and a word make 734.8; 84 and a word 743.4, 84 and a kanji 731.0.
    const at = (n: number, fresh: readonly Fresh[]) =>
      turns(select(many(n, { reviewAt: day(1) }), fresh, { dailyGoalSeconds: 300 }));
    const both = [...kanji(3), ...words(3)];
    expect(at(83, both)).toBe('W0');
    expect(at(84, both)).toBe('');
    expect(at(84, kanji(3))).toBe('K0');
    // Words alone are braked too: 81 and two of them make 742.4.
    expect([82, 81].map((n) => at(n, words(9)))).toEqual(['W0', 'W0']);
    expect(at(80, words(9))).toBe('W0 W1');
  });

  it('a word needs two of the 200 places', () => {
    const clearAll = { budgetSeconds: null, dailyGoalSeconds: null };
    const at = (n: number, fresh: readonly Fresh[]) =>
      turns(select(many(n, { recall: 1 }), fresh, clearAll));
    const both = [...kanji(3), ...words(3)];
    // The first turn is a word's.
    expect([197, 198, 199, 200].map((n) => at(n, both))).toEqual(['W0 K0', 'W0', '', '']);
    expect(at(199, kanji(3))).toBe('K0');
  });

  describe('a turn that costs more than the whole session', () => {
    const fresh = [...kanji(3), ...words(3)];

    it('takes its kind out, so it does not hold up the other', () => {
      // 88% of 38 s is 33.44: enough for a word, never for a kanji.
      expect(turns(select([], fresh, { budgetSeconds: 38 }))).toBe('W0');
      expect(turns(select([], fresh, { budgetSeconds: 37 }))).toBe('');
      // Slow with word meanings, 60 s each: a word costs 10 + 9.1 + 1.3 × 64 = 102.3 s.
      const speeds = [typed('E5', 60)];
      const slow = (budgetSeconds: number) =>
        turns(select(WORD_FIRST(), fresh, { budgetSeconds, speeds }));
      // 52.8 s, 102.08 s and 102.96 s.
      expect([60, 116, 117].map(slow)).toEqual(['K0', 'K0 K1', 'W0']);
    });

    it('is no exception when only what is due takes the time', () => {
      // 34.32 s in all, 27.32 s after a review of 7 s: a kanji first, and it ends the new items.
      const review = known({ recall: 1, itemType: 'word', facet: 'context' });
      const cheap = [one('K'), wordItem(review.itemId, 'word_meaning')];
      expect(turns(select([review], cheap, { budgetSeconds: 39 }))).toBe('');
      // 33.44 s in all: no kanji ever fits, so the 14.3 s of the word are taken.
      expect(newItems(select([review], cheap, { budgetSeconds: 38 }))).toHaveLength(1);
    });

    it('never happens without a time limit', () => {
      const speeds = [typed('E1', 60), typed('E5', 60)];
      const over = { budgetSeconds: null, dailyGoalSeconds: null, speeds };
      expect(turns(select([], fresh, over))).toBe('K0 W0 K1 W1 K2 W2');
    });
  });

  it('one card for each new kanji or word, on the first item of its turn', () => {
    const facets = (itemId: string, ...list: Fresh['facet'][]): Fresh[] =>
      list.map((facet) => ({ itemType: 'kanji', itemId, facet }));
    const seconds = (traces: readonly Known[], fresh: readonly Fresh[]) =>
      newItems(select(traces, fresh)).map((i) => [i.itemType, i.facet, i.seconds]);
    const close = (n: number) => expect.closeTo(n, 9) as number;
    expect(seconds([], [...facets('海', 'meaning', 'reading_on'), ...word('w')])).toEqual([
      ['kanji', 'meaning', close(34.3)],
      ['kanji', 'reading_on', close(14.3)],
      ['word', 'context', close(19.1)],
      ['word', 'word_meaning', close(14.3)],
    ]);
    // Known by another trace, due or not: no card.
    for (const reviewAt of [NOW, day(9)]) {
      const met = known({ itemId: '海', facet: 'recognition', reviewAt });
      expect(seconds([met], facets('海', 'meaning', 'reading_on'))).toEqual([
        ['kanji', 'meaning', close(14.3)],
        ['kanji', 'reading_on', close(14.3)],
      ]);
      // A word with the same ID is something else.
      expect(seconds([{ ...met, itemType: 'word' }], facets('海', 'meaning'))).toEqual([
        ['kanji', 'meaning', close(34.3)],
      ]);
    }
  });

  it('no new words in catch-up, nor before everything due is planned', () => {
    const due = many(21, { recall: 1 });
    expect(turns(select(due, words(3), { dailyGoalSeconds: 70 }))).toBe('');
    expect(turns(select(due.slice(0, 20), words(3), { dailyGoalSeconds: 70 }))).toBe('W0');
    const long = { budgetSeconds: 100, dailyGoalSeconds: 600 };
    expect(turns(select(due.slice(0, 13), words(3), long))).toBe('');
  });

  /** Studies on some days, with nothing due, and returns what starts on each. */
  const study = (
    past: readonly Known[],
    sessions: readonly { readonly after: number; readonly budgetSeconds: number }[],
  ) => {
    const traces = [...past];
    let today = 0;
    return sessions.map(({ after, budgetSeconds }) => {
      today += after;
      const now = new Date(NOW.getTime() + today * DAY);
      const isKnown = (i: Fresh) => traces.some((t) => t.itemId === i.itemId);
      const fresh = [...words(120), ...kanji(120)].filter((i) => !isKnown(i));
      const { items } = selectItems({ known: traces, fresh }, config({ budgetSeconds }), now);
      for (const { itemType, itemId, facet } of items)
        traces.push(
          known({ itemType, itemId, facet, startedAt: now, reviewAt: new Date(+now + 400 * DAY) }),
        );
      const count = (itemType: string) =>
        new Set(items.flatMap((i) => (i.itemType === itemType ? [i.itemId] : []))).size;
      return { kanji: count('kanji'), words: count('word') };
    });
  };
  /** What started before today: far more of one kind than of the other, or nothing. */
  const past = fc
    .tuple(fc.nat({ max: 4 }), fc.nat({ max: 4 }), fc.integer({ min: 0, max: 3 }))
    .map(([k, w, daysAgo]) => [
      ...Array.from({ length: k }, () => known({ startedAt: day(-1), reviewAt: day(400) })),
      ...Array.from({ length: w }, (_, i) =>
        known({
          ...{ itemType: 'word', itemId: `old-${i}`, facet: 'context' },
          ...{ startedAt: day(-daysAgo), reviewAt: day(400) },
        }),
      ),
    ]);
  const sessionsOf = (budget: fc.Arbitrary<number>) =>
    fc.array(fc.record({ after: fc.integer({ min: 1, max: 4 }), budgetSeconds: budget }), {
      minLength: 2,
      maxLength: 20,
    });

  it('with room for one new thing a day, kanji and words start day by day in turn', () => {
    // 34.32 s to 66 s: one kanji or one word, never two of them.
    const sessions = sessionsOf(fc.integer({ min: 39, max: 75 }));
    fc.assert(
      fc.property(past, sessions, (before, list) => {
        const result = study(before, list);
        for (const { kanji, words } of result) expect(kanji + words).toBe(1);
        result.slice(1).forEach((r, i) => expect(r.kanji).toBe(result[i]!.words));
      }),
      { numRuns: 60 },
    );
  });

  it('with any room, both start within two days of study', () => {
    const sessions = sessionsOf(fc.integer({ min: 39, max: 400 }));
    fc.assert(
      fc.property(past, sessions, (before, list) => {
        const result = study(before, list);
        result.slice(1).forEach((r, i) => {
          expect(r.kanji + result[i]!.kanji).toBeGreaterThan(0);
          expect(r.words + result[i]!.words).toBeGreaterThan(0);
        });
      }),
      { numRuns: 60 },
    );
  });
});

describe('selectItems: properties', () => {
  const FACETS = [
    'meaning',
    'reading_on',
    'reading_kun',
    'recognition',
    'context',
    'word_meaning',
  ] as const;
  const arbitraryKnown = fc
    .record({
      facet: fc.constantFrom(...FACETS),
      phase: fc.constantFrom(LEARNING, CHOICE_FIRST, {
        state: 'graduated',
        step: 'typed',
      } as const),
      due: fc.double({ min: -5, max: 9, noNaN: true }),
      started: fc.double({ min: 0, max: 3, noNaN: true }),
      recall: fc.double({ min: 0, max: 1, noNaN: true }),
      missed: fc.nat({ max: 5 }),
    })
    .map(({ facet, phase, due, started, recall, missed }) =>
      known({
        facet,
        ...phase,
        reviewAt: new Date(NOW.getTime() + Math.round(due * DAY)),
        startedAt: new Date(NOW.getTime() - Math.round(started * DAY)),
        recall,
        missedDays: Math.round(due * DAY) <= 0 ? missed : 0,
      }),
    );
  const arbitraryConfig = fc.record({
    budgetSeconds: fc.option(fc.integer({ min: 1, max: 1800 })),
    dailyGoalSeconds: fc.option(fc.integer({ min: 60, max: 1800 })),
    newPerDayMax: fc.integer({ min: 0, max: 30 }),
    retention: fc.double({ min: 0.8, max: 0.95, noNaN: true }),
    speeds: fc
      .tuple(
        ...['E1', 'E2', 'E3', 'E4', 'E5'].map(() => fc.double({ min: 1, max: 60, noNaN: true })),
      )
      .map((all) => all.map((seconds, i) => typed(`E${i + 1}`, seconds))),
  });

  it('never more than 88% of the time, 200 items, the daily limit or the brake', () => {
    fc.assert(
      fc.property(fc.array(arbitraryKnown, { maxLength: 60 }), arbitraryConfig, (traces, over) => {
        const result = select(traces, kanji(40), over);
        const { items, workload } = result;
        const byId = new Map(traces.map((t) => [t.id, t]));
        const E = {
          meaning: 0,
          reading_on: 1,
          reading_kun: 1,
          recognition: 2,
          context: 3,
          word_meaning: 4,
        };
        // Worked out again from the trace, not taken from `seconds`.
        const cost = items.reduce((sum, item) => {
          const trace = item.traceId === null ? undefined : byId.get(item.traceId)!;
          const p = trace?.state === 'graduated' ? trace.recall : 0.7;
          const speed = over.speeds[E[item.facet]]!.seconds;
          const answers = item.inputs.reduce((s, i) => s + (i === 'typed' ? speed : 4), 0);
          // Each kanji here has one facet, so each one taught again has a card of its own.
          const hasCard = !trace || trace.missedDays >= 3;
          return sum + answers * (2 - p) + (hasCard ? 20 : 0);
        }, 0);
        if (over.budgetSeconds !== null)
          expect(cost).toBeLessThanOrEqual(0.88 * over.budgetSeconds + 1e-6);
        expect(items.length).toBeLessThanOrEqual(200);
        const today = traces.filter((t) => t.facet === 'meaning' && t.startedAt >= day(0)).length;
        expect(newIn(result)).toBeLessThanOrEqual(Math.max(0, over.newPerDayMax - today));
        if (newIn(result) > 0) {
          expect(workload.forecastSeconds).toBeLessThan(workload.limitSeconds + 1e-6);
          expect(workload.catchUp).toBe(false);
        }
      }),
    );
  });

  it('more due work never means more new items', () => {
    fc.assert(
      fc.property(
        fc.array(arbitraryKnown, { maxLength: 60 }),
        fc.array(arbitraryKnown, { minLength: 1, maxLength: 20 }),
        arbitraryConfig,
        (traces, extra, over) => {
          const due = extra.map((t) => ({ ...t, reviewAt: day(0) }));
          const less = newIn(select(traces, kanji(40), over));
          expect(newIn(select([...traces, ...due], kanji(40), over))).toBeLessThanOrEqual(less);
        },
      ),
    );
  });
});

describe('time to plan (AC6)', () => {
  it('plans a goal of 10 minutes with 3,000 traces in under 50 ms of CPU', () => {
    const rows = fixtureRows();
    const ix = indexOf(rows);
    const items = [
      ...rows.kanji.slice(-1500).map((k) => ['kanji', k.literal, 'meaning'] as const),
      ...rows.word.slice(0, 1500).map((w) => ['word', String(w.entSeq), 'word_meaning'] as const),
    ];
    // Fifty are due, five of them in Learning; the rest are spread over 200 days.
    const traces = items.map(([itemType, itemId, facet], i): SnapshotTrace => ({
      id: `t${String(i).padStart(5, '0')}`,
      itemType,
      itemId,
      facet,
      source: 'lesson',
      stage: 'mature',
      state: i % 600 === 0 ? 'learning' : 'graduated',
      step: 'typed',
      startedAt: day(-30),
      dueAt: NOW,
      reviewAt: i % 60 === 0 ? day(-1) : day(1 + (i % 200)),
      missedDays: 0,
      // No word is offered but those that the learner has started.
      stability: 1,
      belief: { recall: 0.5 + (i % 50) / 100, alpha: 1, beta: 1, low: 0, high: 1, sd: 0.1 },
    }));
    expect(traces).toHaveLength(3000);
    const run = () => {
      const start = process.cpuUsage();
      const plan = planSession({ traces }, ix, config(), NOW, 1);
      const { user, system } = process.cpuUsage(start);
      const reasons = plan.items.map((i) => i.reason);
      expect(reasons.length).toBeGreaterThan(50);
      expect(reasons).toContain('NEW');
      return (user + system) / 1000;
    };
    for (let i = 0; i < 3; i++) run();
    const best = Math.min(...Array.from({ length: 7 }, run));
    // Vitest hides this unless it runs with --silent=false.
    console.info(`planSession with 3,000 traces: ${best.toFixed(1)} ms of CPU`);
    expect(best).toBeLessThan(50);
  });
});
