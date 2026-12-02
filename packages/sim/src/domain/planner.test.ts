import type { Trace } from '@kizuna/memory';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  budgetToItems,
  dailyCapacity,
  kanjiFacetsAtLesson,
  planDay,
  recognitionUnlocked,
  requeueRelearn,
  unlockWords,
  wordFacets,
  type PlannerTrace,
} from './planner.js';

// W04-3 AC1-AC3 (stub planner rules) and the planner invariants of the Test plan.
// Spec: drills §6.2 (due ordering, budget, backlog guard, catch-up), §6.5 (vocabulary unlock),
// §6.6 (relearn after about 5 items), memory §4.1 (facets; recognition unlocks at meaning Young),
// platform §8.6 (the planner never exceeds its budget).
// Q4a: capacity = goal ÷ median latency weighted by the type mix of that day's due items.
// Q5a: lessons spend simulated time, so the budget stop for new kanji is enforced by the day
// simulation (see workload.test.ts); the planner offers at most the new limit, 0 on catch-up.

const DAY = 86_400_000;
const NOW = new Date('2026-03-02T09:00:00.000Z');
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);
const RETENTION = 0.9;
/** Equal medians of 1 s make capacity exactly `cap` items whatever the type mix. */
const budget = (cap: number) => ({
  goalMs: cap * 1000,
  medianMs: { typed: 1000, mc: 1000 },
});

const learning = (id: string, dueAt: Date, mode: 'typed' | 'mc' = 'mc'): PlannerTrace => ({
  id,
  state: 'learning',
  mode,
  dueAt,
  retrievability: null,
});
const graduated = (
  id: string,
  retrievability: number,
  mode: 'typed' | 'mc' = 'typed',
): PlannerTrace => ({
  id,
  state: 'graduated',
  mode,
  dueAt: ago(1),
  retrievability,
});
const ids = (traces: readonly PlannerTrace[]) => traces.map((t) => t.id);

describe('dailyCapacity (Q4a)', () => {
  it('divides the goal by the median latency weighted by the due type mix, rounding down', () => {
    // 3 typed at 7,000 ms and 1 MC at 4,000 ms → mean 6,250 ms → 600,000 / 6,250 = 96.
    expect(dailyCapacity(600_000, { typed: 7000, mc: 4000 }, { typed: 3, mc: 1 })).toBe(96);
    // All typed: 600,000 / 7,000 = 85.7 → 85. All MC: 150.
    expect(dailyCapacity(600_000, { typed: 7000, mc: 4000 }, { typed: 10, mc: 0 })).toBe(85);
    expect(dailyCapacity(600_000, { typed: 7000, mc: 4000 }, { typed: 0, mc: 2 })).toBe(150);
    // 1 typed, 1 MC → mean 5,500 ms → 109.09 → 109.
    expect(dailyCapacity(600_000, { typed: 7000, mc: 4000 }, { typed: 1, mc: 1 })).toBe(109);
  });

  it('is what planDay uses for the day', () => {
    const plan = planDay({
      now: NOW,
      traces: [
        graduated('G1', 0.5, 'typed'),
        graduated('G2', 0.6, 'typed'),
        graduated('G3', 0.7, 'typed'),
        learning('L', ago(1), 'mc'),
        graduated('Gnot', 0.95, 'mc'),
      ],
      curriculum: [],
      goalMs: 600_000,
      medianMs: { typed: 7000, mc: 4000 },
      newLimit: 0,
      retention: RETENTION,
    });
    expect(plan.capacity).toBe(96);
  });

  it('switches the day to catch-up against the weighted capacity', () => {
    // 4 typed due at 10 s each, goal 15 s → capacity 1 → 4 > 2 → catch-up.
    // With MC at 1 s the same goal would give capacity 15, so the mix matters.
    const traces = Array.from({ length: 4 }, (_, i) => graduated(`G${i}`, 0.5 + i / 100, 'typed'));
    const typed = planDay({
      now: NOW,
      traces,
      curriculum: [],
      goalMs: 15_000,
      medianMs: { typed: 10_000, mc: 1000 },
      newLimit: 0,
      retention: RETENTION,
    });
    expect(typed.capacity).toBe(1);
    expect(typed.catchUp).toBe(true);
    const mc = planDay({
      now: NOW,
      traces: traces.map((t) => ({ ...t, mode: 'mc' as const })),
      curriculum: [],
      goalMs: 15_000,
      medianMs: { typed: 10_000, mc: 1000 },
      newLimit: 0,
      retention: RETENTION,
    });
    expect(mc.capacity).toBe(15);
    expect(mc.catchUp).toBe(false);
  });
});

describe('planDay: due ordering (drills §6.2)', () => {
  it('takes due Learning traces first (oldest due_at), then graduated with R ≤ r, lowest R first', () => {
    const plan = planDay({
      now: NOW,
      traces: [
        learning('L1', ago(2)),
        graduated('G85', 0.85),
        learning('L2', ago(5)),
        graduated('G50', 0.5),
        learning('Lfuture', new Date(NOW.getTime() + DAY)),
        graduated('G95', 0.95),
        graduated('G70', 0.7),
      ],
      curriculum: ['a', 'b', 'c', 'd'],
      ...budget(10),
      newLimit: 3,
      retention: RETENTION,
    });
    expect(ids(plan.due)).toEqual(['L2', 'L1', 'G50', 'G70', 'G85']);
    expect(plan.catchUp).toBe(false);
  });

  it('treats a graduated trace with R exactly r as due (R ≤ r)', () => {
    const plan = planDay({
      now: NOW,
      traces: [graduated('Gr', RETENTION)],
      curriculum: [],
      ...budget(10),
      newLimit: 0,
      retention: RETENTION,
    });
    expect(ids(plan.due)).toEqual(['Gr']);
  });

  it('does not take a Learning trace whose due_at has not passed', () => {
    const plan = planDay({
      now: NOW,
      traces: [learning('L', new Date(NOW.getTime() + 60_000))],
      curriculum: [],
      ...budget(10),
      newLimit: 0,
      retention: RETENTION,
    });
    expect(plan.due).toEqual([]);
  });

  it('takes due items up to capacity only (budget claimed first, up to 100%)', () => {
    const traces = Array.from({ length: 8 }, (_, i) => graduated(`G${i}`, 0.5 + i / 100));
    const plan = planDay({
      now: NOW,
      traces,
      curriculum: [],
      ...budget(5),
      newLimit: 0,
      retention: RETENTION,
    });
    expect(plan.catchUp).toBe(false);
    expect(ids(plan.due)).toEqual(['G0', 'G1', 'G2', 'G3', 'G4']);
  });
});

describe('planDay: new kanji (AC1, Q1, Q5a)', () => {
  it('offers new kanji in curriculum order up to the daily new limit', () => {
    const plan = planDay({
      now: NOW,
      traces: [learning('L1', ago(1)), graduated('G', 0.5)],
      curriculum: ['a', 'b', 'c', 'd', 'e'],
      ...budget(50),
      newLimit: 3,
      retention: RETENTION,
    });
    expect(plan.newKanji).toEqual(['a', 'b', 'c']);
  });

  it('stops at the end of the curriculum', () => {
    const plan = planDay({
      now: NOW,
      traces: [],
      curriculum: ['a'],
      ...budget(50),
      newLimit: 10,
      retention: RETENTION,
    });
    expect(plan.newKanji).toEqual(['a']);
  });
});

describe('planDay: backlog guard and catch-up (drills §6.2)', () => {
  const dueTraces = (n: number) =>
    Array.from({ length: n }, (_, i) => graduated(`G${String(i).padStart(2, '0')}`, 0.1 + i / 100));

  it('is not catch-up when due items equal 2× capacity', () => {
    const plan = planDay({
      now: NOW,
      traces: dueTraces(10),
      curriculum: ['a'],
      ...budget(5),
      newLimit: 10,
      retention: RETENTION,
    });
    expect(plan.catchUp).toBe(false);
  });

  it('marks the day catch-up and drops new items to 0 when due items exceed 2× capacity', () => {
    const plan = planDay({
      now: NOW,
      traces: dueTraces(11),
      curriculum: ['a', 'b'],
      ...budget(5),
      newLimit: 10,
      retention: RETENTION,
    });
    expect(plan.catchUp).toBe(true);
    expect(plan.newKanji).toEqual([]);
  });

  it('counts due Learning traces towards the backlog', () => {
    const traces = [
      ...Array.from({ length: 6 }, (_, i) => learning(`L${i}`, ago(10 - i))),
      ...dueTraces(5),
    ];
    const plan = planDay({
      now: NOW,
      traces,
      curriculum: ['a'],
      ...budget(5),
      newLimit: 10,
      retention: RETENTION,
    });
    expect(plan.catchUp).toBe(true);
  });

  it('in catch-up keeps Learning traces first, then salvageable graduated (R ≥ 0.5) lowest R first', () => {
    const plan = planDay({
      now: NOW,
      traces: [
        graduated('G20', 0.2),
        graduated('G60', 0.6),
        graduated('G85', 0.85),
        graduated('G55', 0.55),
        learning('L', ago(1)),
      ],
      curriculum: [],
      ...budget(2),
      newLimit: 0,
      retention: RETENTION,
    });
    expect(plan.catchUp).toBe(true);
    expect(ids(plan.due)).toEqual(['L', 'G55']);
  });

  it('in catch-up puts salvageable traces before the rest', () => {
    const plan = planDay({
      now: NOW,
      traces: [
        graduated('G20', 0.2),
        graduated('G30', 0.3),
        graduated('G70', 0.7),
        graduated('G60', 0.6),
        graduated('G55', 0.55),
      ],
      curriculum: [],
      ...budget(2),
      newLimit: 0,
      retention: RETENTION,
    });
    expect(ids(plan.due)).toEqual(['G55', 'G60']);
  });
});

describe('planDay: invariants (Test plan, platform §8.6)', () => {
  const traceArb = fc.oneof(
    fc.record({
      state: fc.constant('learning' as const),
      dueOffsetMin: fc.integer({ min: -20 * 1440, max: 5 * 1440 }),
      mode: fc.constantFrom('typed' as const, 'mc' as const),
    }),
    fc.record({
      state: fc.constant('graduated' as const),
      r: fc.double({ min: 0, max: 1, noNaN: true }),
      mode: fc.constantFrom('typed' as const, 'mc' as const),
    }),
  );
  const inputArb = fc.record({
    raw: fc.array(traceArb, { maxLength: 80 }),
    capacity: fc.integer({ min: 1, max: 40 }),
    newLimit: fc.integer({ min: 0, max: 30 }),
    retention: fc.double({ min: 0.8, max: 0.95, noNaN: true }),
    curriculumSize: fc.integer({ min: 0, max: 40 }),
  });

  it('never schedules a trace twice, never exceeds budget or new limit, and gates new on catch-up', () => {
    fc.assert(
      fc.property(inputArb, ({ raw, capacity, newLimit, retention, curriculumSize }) => {
        const traces: PlannerTrace[] = raw.map((t, i) =>
          t.state === 'learning'
            ? learning(`L${i}`, new Date(NOW.getTime() + t.dueOffsetMin * 60_000), t.mode)
            : graduated(`G${i}`, t.r, t.mode),
        );
        const curriculum = Array.from({ length: curriculumSize }, (_, i) => `k${i}`);
        const plan = planDay({
          now: NOW,
          traces,
          curriculum,
          ...budget(capacity),
          newLimit,
          retention,
        });

        const eligible = traces.filter((t) =>
          t.state === 'learning'
            ? t.dueAt.getTime() <= NOW.getTime()
            : (t.retrievability ?? 1) <= retention,
        );
        const dueIds = ids(plan.due);
        expect(new Set(dueIds).size).toBe(dueIds.length);
        const eligibleIds = new Set(ids(eligible));
        for (const id of dueIds) expect(eligibleIds.has(id)).toBe(true);

        expect(plan.due.length).toBeLessThanOrEqual(capacity);
        expect(plan.newKanji.length).toBeLessThanOrEqual(newLimit);
        expect(plan.newKanji).toEqual(curriculum.slice(0, plan.newKanji.length));

        expect(plan.catchUp).toBe(eligible.length > 2 * capacity);
        if (plan.catchUp) expect(plan.newKanji).toEqual([]);
        // Due reviews claim the budget first, up to 100%.
        expect(plan.due.length).toBe(Math.min(eligible.length, capacity));

        // Learning first, oldest due_at first.
        const firstGrad = plan.due.findIndex((t) => t.state === 'graduated');
        const learningPart = firstGrad === -1 ? plan.due : plan.due.slice(0, firstGrad);
        expect(learningPart.every((t) => t.state === 'learning')).toBe(true);
        if (firstGrad !== -1)
          expect(plan.due.slice(firstGrad).every((t) => t.state === 'graduated')).toBe(true);
        for (let i = 1; i < learningPart.length; i++)
          expect(learningPart[i]!.dueAt.getTime()).toBeGreaterThanOrEqual(
            learningPart[i - 1]!.dueAt.getTime(),
          );
        if (!plan.catchUp && firstGrad !== -1) {
          const rs = plan.due.slice(firstGrad).map((t) => t.retrievability!);
          for (let i = 1; i < rs.length; i++) expect(rs[i]!).toBeGreaterThanOrEqual(rs[i - 1]!);
        }
      }),
      { numRuns: 300 },
    );
  });
});

describe('requeueRelearn (drills §6.6: re-queued after about 5 items)', () => {
  it('re-inserts a failed item after the next 5 items', () => {
    expect(requeueRelearn(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'], 'x')).toEqual([
      'a',
      'b',
      'c',
      'd',
      'e',
      'x',
      'f',
      'g',
      'h',
    ]);
  });

  it('appends the item when fewer than 5 items remain', () => {
    expect(requeueRelearn(['a', 'b'], 'x')).toEqual(['a', 'b', 'x']);
    expect(requeueRelearn([], 'x')).toEqual(['x']);
  });

  it('does not mutate its input', () => {
    const queue = Object.freeze(['a', 'b', 'c', 'd', 'e', 'f']);
    expect(() => requeueRelearn(queue, 'x')).not.toThrow();
    expect(queue).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
  });
});

describe('budgetToItems (AC2, drills §6.2)', () => {
  it('converts the goal to items per exercise type from median latency, never over budget', () => {
    // 10 min = 600,000 ms. typed 7,000 ms → 85.7 → 85; mc 4,000 ms → 150.
    expect(budgetToItems(600_000, { typed: 7000, mc: 4000 })).toEqual({ typed: 85, mc: 150 });
    // 5 min with 6,000 ms typed and 3,000 ms mc → 50 and 100.
    expect(budgetToItems(300_000, { typed: 6000, mc: 3000 })).toEqual({ typed: 50, mc: 100 });
  });
});

describe('unlockWords (drills §6.5, memory §4.1: all kanji meaning S ≥ 3 d)', () => {
  const reading = (id: string, words: number[]) => ({
    id,
    kind: 'on' as const,
    kana: 'x',
    isPrimaryOfKind: true,
    words,
  });
  const curriculum = {
    kanji: [
      {
        literal: 'A',
        order: 1,
        hasCoreOn: true,
        hasCoreKun: false,
        coreReadings: [reading('A:on:a', [1, 2, 3])],
      },
      {
        literal: 'B',
        order: 2,
        hasCoreOn: true,
        hasCoreKun: false,
        coreReadings: [reading('B:on:b', [2])],
      },
      {
        literal: 'C',
        order: 3,
        hasCoreOn: true,
        hasCoreKun: false,
        coreReadings: [reading('C:on:c', [3, 4])],
      },
    ],
    words: [
      { id: 1, kanji: ['A'], readings: ['A:on:a'] },
      { id: 2, kanji: ['A', 'B'], readings: ['A:on:a', 'B:on:b'] },
      { id: 3, kanji: ['A', 'C'], readings: ['A:on:a', 'C:on:c'] },
      { id: 4, kanji: ['C'], readings: ['C:on:c'] },
      // Not listed under any core reading: never unlocked.
      { id: 5, kanji: ['A'], readings: [null] },
    ],
  };

  it('unlocks words whose kanji all have meaning S ≥ 3 days', () => {
    const s = new Map([
      ['A', 3],
      ['B', 2.9],
      ['C', 10],
    ]);
    expect([...unlockWords(curriculum, s, new Set())].sort()).toEqual([1, 3, 4]);
  });

  it('skips words already unlocked and kanji not yet learned', () => {
    const s = new Map([['A', 4]]);
    expect([...unlockWords(curriculum, s, new Set([1]))]).toEqual([]);
    expect([...unlockWords(curriculum, s, new Set())]).toEqual([1]);
  });

  it('unlocks a word once its last kanji reaches 3 days', () => {
    const s = new Map([
      ['A', 5],
      ['B', 3],
    ]);
    expect([...unlockWords(curriculum, s, new Set([1]))].sort()).toEqual([2]);
  });
});

describe('facet set (AC3, memory §4.1)', () => {
  const LAUNCH = ['meaning', 'context', 'word_meaning'] as const;
  const ALL = [
    'meaning',
    'context',
    'word_meaning',
    'reading_on',
    'reading_kun',
    'recognition',
  ] as const;

  it('creates only a meaning trace at a kanji lesson under the launch set', () => {
    expect(kanjiFacetsAtLesson(LAUNCH, { hasCoreOn: true, hasCoreKun: true })).toEqual(['meaning']);
  });

  it('adds reading facets when switched on and the kanji has that core reading', () => {
    expect([...kanjiFacetsAtLesson(ALL, { hasCoreOn: true, hasCoreKun: true })].sort()).toEqual([
      'meaning',
      'reading_kun',
      'reading_on',
    ]);
    expect([...kanjiFacetsAtLesson(ALL, { hasCoreOn: true, hasCoreKun: false })].sort()).toEqual([
      'meaning',
      'reading_on',
    ]);
    expect([...kanjiFacetsAtLesson(ALL, { hasCoreOn: false, hasCoreKun: true })].sort()).toEqual([
      'meaning',
      'reading_kun',
    ]);
  });

  it('never creates recognition at the lesson (it unlocks at meaning Young)', () => {
    expect(
      kanjiFacetsAtLesson(['meaning', 'recognition'], { hasCoreOn: false, hasCoreKun: false }),
    ).toEqual(['meaning']);
  });

  it('gives words context and word_meaning traces under the launch set', () => {
    expect([...wordFacets(LAUNCH)].sort()).toEqual(['context', 'word_meaning']);
    expect([...wordFacets(ALL)].sort()).toEqual(['context', 'word_meaning']);
    expect(wordFacets(['meaning'])).toEqual([]);
  });

  const at = new Date('2026-03-01T09:00:00.000Z');
  const withStability = (stability: number): Trace => ({
    state: 'graduated',
    step: 'typed',
    memory: { stability, difficulty: 5, lastReviewAt: at, dueAt: at, reps: 1, lapses: 0 },
    dueAt: at,
  });

  it('unlocks recognition when meaning reaches Young (S ≥ 1 day) and not before', () => {
    expect(recognitionUnlocked(null)).toBe(false);
    expect(recognitionUnlocked({ state: 'learning', step: 'mc', memory: null, dueAt: at })).toBe(
      false,
    );
    expect(recognitionUnlocked(withStability(0.99))).toBe(false);
    expect(recognitionUnlocked(withStability(1))).toBe(true);
    expect(recognitionUnlocked(withStability(40))).toBe(true);
  });
});
