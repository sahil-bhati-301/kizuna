// W08-3 AC 2-4, W09-1: the pure planner over the fixture release. The choice itself (costs, forecast,
// brake) is in select.test.ts.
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
} from '../src/index.js';
import { fixtureRows, indexOf } from './fixture.js';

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
  stage: 'young',
  state: 'graduated',
  step: 'typed',
  startedAt: ago(30),
  dueAt: ago(0),
  reviewAt: ago(0.1),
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
    expect(ids(items)).toEqual(['職', '犬', '森', '海', '日', '一', '人', '年', '大']);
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

  it('matches the golden plans', async () => {
    nextId = 0;
    const normal = [
      trace({ itemId: '海', belief: belief(0.7), reviewAt: ago(4) }),
      trace({ itemId: '日', state: 'learning', step: 'mc' }),
      trace({ itemId: '1201260', itemType: 'word', facet: 'context' }),
      trace({ itemId: '1201260', itemType: 'word', facet: 'word_meaning' }),
    ];
    const backlog = kanji
      .slice(0, 60)
      .map((itemId, i) => trace({ itemId, belief: belief(i / 60) }));
    const golden = {
      firstDay: plan([], { budgetSeconds: 300 }),
      normal: plan(normal, { budgetSeconds: 300, newPerDayMax: 1 }),
      catchUp: ids(plan(backlog, { budgetSeconds: 60, dailyGoalSeconds: 60 })),
    };
    await expect(JSON.stringify(golden, null, 2)).toMatchFileSnapshot('__golden__/plans.json');
  });

  it('the seed changes only the choices, and the same seed gives the same plan', () => {
    const traces = kanji.slice(500, 510).map((itemId) => trace({ itemId, step: 'mc' }));
    expect(plan(traces, {}, 7)).toEqual(plan(traces, {}, 7));
    expect(plan(traces, {}, 8)).not.toEqual(plan(traces, {}, 7));
    expect(ids(plan(traces, {}, 8))).toEqual(ids(plan(traces, {}, 7)));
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
    const today = ['日', '一', '人'].map(at(new Date('2026-12-31T00:00:00Z')));
    const yesterday = ['年', '大'].map(at(new Date('2026-12-30T23:59:59Z')));
    const items = plan([...today, ...yesterday]);
    expect(ids(items)).toEqual(['十', '二']);
    expect(plan(today, { newPerDayMax: 2 })).toEqual([]);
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
    expect(PLANNER_VERSION).toBe('planner-2');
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
    expect(without.workload).toMatchObject({ catchUp: false, limitSeconds: 270 });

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
