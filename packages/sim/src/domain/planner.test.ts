import type { Trace } from '@kizuna/memory';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  budgetToItems,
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

const DAY = 86_400_000;
const NOW = new Date('2026-03-02T09:00:00.000Z');
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);
const RETENTION = 0.9;

const learning = (id: string, dueAt: Date): PlannerTrace => ({
  id,
  state: 'learning',
  dueAt,
  retrievability: null,
});
const graduated = (id: string, retrievability: number): PlannerTrace => ({
  id,
  state: 'graduated',
  dueAt: ago(1),
  retrievability,
});
const ids = (traces: readonly PlannerTrace[]) => traces.map((t) => t.id);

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
      capacity: 10,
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
      capacity: 10,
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
      capacity: 10,
      newLimit: 0,
      retention: RETENTION,
    });
    expect(plan.due).toEqual([]);
  });
});

describe('planDay: new kanji (AC1, Q1)', () => {
  it('adds new kanji in curriculum order up to the daily new limit while time remains', () => {
    const plan = planDay({
      now: NOW,
      traces: [learning('L1', ago(1)), graduated('G', 0.5)],
      curriculum: ['a', 'b', 'c', 'd', 'e'],
      capacity: 50,
      newLimit: 3,
      retention: RETENTION,
    });
    expect(plan.newKanji).toEqual(['a', 'b', 'c']);
  });

  it('adds no new kanji when due items fill the budget', () => {
    const traces = Array.from({ length: 5 }, (_, i) => graduated(`G${i}`, 0.5 + i / 100));
    const plan = planDay({
      now: NOW,
      traces,
      curriculum: ['a', 'b'],
      capacity: 5,
      newLimit: 10,
      retention: RETENTION,
    });
    expect(plan.due).toHaveLength(5);
    expect(plan.newKanji).toEqual([]);
    expect(plan.catchUp).toBe(false);
  });

  it('stops at the end of the curriculum', () => {
    const plan = planDay({
      now: NOW,
      traces: [],
      curriculum: ['a'],
      capacity: 50,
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
      capacity: 5,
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
      capacity: 5,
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
      capacity: 5,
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
      capacity: 2,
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
      capacity: 2,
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
    }),
    fc.record({
      state: fc.constant('graduated' as const),
      r: fc.double({ min: 0, max: 1, noNaN: true }),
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
            ? learning(`L${i}`, new Date(NOW.getTime() + t.dueOffsetMin * 60_000))
            : graduated(`G${i}`, t.r),
        );
        const curriculum = Array.from({ length: curriculumSize }, (_, i) => `k${i}`);
        const plan = planDay({ now: NOW, traces, curriculum, capacity, newLimit, retention });

        const eligible = traces.filter((t) =>
          t.state === 'learning'
            ? t.dueAt.getTime() <= NOW.getTime()
            : (t.retrievability ?? 1) <= retention,
        );
        const dueIds = ids(plan.due);
        expect(new Set(dueIds).size).toBe(dueIds.length);
        const eligibleIds = new Set(ids(eligible));
        for (const id of dueIds) expect(eligibleIds.has(id)).toBe(true);

        expect(plan.due.length + plan.newKanji.length).toBeLessThanOrEqual(capacity);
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
