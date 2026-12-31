import { createSeededRng } from '@kizuna/kernel';
import type { FacetFamily } from '@kizuna/memory';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { DayItem } from './day.js';
import { summariseRecall } from './recall.js';
import {
  DEFAULT_WORKLOAD_CONFIG,
  runWorkloadGate,
  simulateLearner,
  type SimDay,
} from './workload.js';

// W09-6 AC2 and AC4 (platform §8.6). Counting rules:
//   due, byFacet, byReview: `review` prompts answered within one day of the due date.
//   byReview: the trace's ordinal among all its `review` prompts, late ones included, per learner.
//   stuck: a trace, per learner, whose first prompt of the day was wrong on five study days in a
//   row, counting only days on which it was asked. A later recovery does not undo it.

type Day = Pick<SimDay, 'adherence' | 'items'>;
type Run = { days: Day[] };

const item = (over: Partial<DayItem> = {}): DayItem => ({
  kind: 'review',
  traceId: 'x:meaning',
  facet: 'meaning',
  mode: 'typed',
  practice: false,
  correct: true,
  latencyMs: 1000,
  truthStability: 1,
  lateDays: 0,
  ...over,
});
const other = (kind: 'learning' | 'relearn' | 'lesson' | 'reteach', over: Partial<DayItem> = {}) =>
  item({ kind, lateDays: null, ...over });
const day = (...items: DayItem[]): Day => ({ adherence: 'study', items });
const off: Day = { adherence: 'break', items: [] };
const run = (...days: Day[]): Run => ({ days });
const share = (correct: number, answered: number) => ({
  answered,
  correct,
  share: answered === 0 ? 0 : correct / answered,
});
/** One day per letter: R right, W wrong, '.' not asked (another item is), '-' day off. */
const pattern = (p: string, over: Partial<DayItem> = {}): Run =>
  run(
    ...[...p].map((c) => {
      if (c === '-') return off;
      if (c === '.') return day(item({ traceId: 'other:meaning' }));
      return day(item({ correct: c === 'R', ...over }));
    }),
  );

describe('summariseRecall: due reviews', () => {
  it('is all zero, never NaN, without runs', () => {
    expect(summariseRecall([])).toEqual({
      due: share(0, 0),
      all: share(0, 0),
      dueWithoutStuck: share(0, 0),
      byFacet: {},
      byReview: { first: share(0, 0), second: share(0, 0), later: share(0, 0) },
      stuck: { items: 0, stuck: 0, share: 0 },
    });
  });

  it('counts right answers over all answers', () => {
    // 3 right of 4.
    expect(summariseRecall([pattern('RWRR')]).due).toEqual({
      answered: 4,
      correct: 3,
      share: 0.75,
    });
  });

  it.each([
    [0, 1],
    [1, 1],
    [-1, 1],
    [0.5, 1],
    [1.0001, 0],
    [-1.0001, 0],
    [6, 0],
  ])('lateDays %f: counts %d (within one day, both ends included)', (lateDays, answered) => {
    const s = summariseRecall([run(day(item({ lateDays })))]);
    expect(s.due.answered).toBe(answered);
    expect(s.byFacet.meaning?.answered ?? 0).toBe(answered);
    expect(s.byReview.first.answered).toBe(answered);
  });

  it('ignores lessons, learning and relearn prompts', () => {
    const s = summariseRecall([
      run(
        day(other('lesson', { correct: false }), other('relearn')),
        day(other('learning')),
        day(item({ correct: false }), other('relearn')),
      ),
    ]);
    expect(s.due).toEqual(share(0, 1));
    // Prompts of other kinds do not advance the ordinal either.
    expect(s.byReview.first).toEqual(share(0, 1));
    expect(s.byReview.second).toEqual(share(0, 0));
  });

  it('`all` counts every graduated review, also late and early ones, and nothing else (W09-4)', () => {
    const s = summariseRecall([
      run(
        day(item({ correct: false, lateDays: 9 }), other('lesson'), other('learning')),
        day(item({ lateDays: -4 }), other('relearn', { practice: true })),
        day(item()),
      ),
    ]);
    // 2 right of 3; within a day of the date only the last one.
    expect(s.all).toEqual(share(2, 3));
    expect(s.due).toEqual(share(1, 1));
  });

  it('splits by facet', () => {
    const s = summariseRecall([
      run(
        day(
          item({ traceId: 'a:meaning', facet: 'meaning' }),
          item({ traceId: 'b:meaning', facet: 'meaning', correct: false }),
          item({ traceId: 'w1:context', facet: 'context' }),
          item({ traceId: 'w1:word_meaning', facet: 'word_meaning', correct: false }),
        ),
      ),
    ]);
    expect(s.byFacet).toEqual({
      meaning: share(1, 2),
      context: share(1, 1),
      word_meaning: share(0, 1),
    });
  });
});

describe('summariseRecall: first, second and later reviews', () => {
  it('numbers the reviews of one item; the third and all after it are "later"', () => {
    expect(summariseRecall([pattern('RWRWW')]).byReview).toEqual({
      first: share(1, 1),
      second: share(0, 1),
      later: share(1, 3),
    });
  });

  it('a late review is not counted but still advances the number', () => {
    const s = summariseRecall([
      run(day(item({ lateDays: 3 })), day(item({ correct: false })), day(item())),
    ]);
    expect(s.byReview).toEqual({ first: share(0, 0), second: share(0, 1), later: share(1, 1) });
  });

  it('numbers each item on its own', () => {
    const a = item({ traceId: 'a:meaning' });
    const b = item({ traceId: 'b:meaning' });
    expect(summariseRecall([run(day(a), day(a, b))]).byReview).toEqual({
      first: share(2, 2),
      second: share(1, 1),
      later: share(0, 0),
    });
  });

  it('starts again for each learner, although item ids repeat', () => {
    expect(summariseRecall([pattern('R'), pattern('W'), pattern('R')]).byReview).toEqual({
      first: share(2, 3),
      second: share(0, 0),
      later: share(0, 0),
    });
  });
});

describe('summariseRecall: stuck items (AC4)', () => {
  const stuck = (...runs: Run[]) => summariseRecall(runs).stuck;

  it.each([
    ['WWWW', 0],
    ['WWWWW', 1],
    ['WWWWWWWWWWW', 1],
    ['WWWWRW', 0],
    ['WWRWWWW', 0],
    ['RWWWWW', 1],
    ['WWWWWRRR', 1],
  ])('%s → %d stuck', (p, n) => {
    expect(stuck(pattern(p))).toEqual({ items: 1, stuck: n, share: n });
  });

  it('days on which the item was not asked, and days off, do not break the streak', () => {
    // items = 2: the item itself and the other one asked on '.' days.
    expect(stuck(pattern('WW.W-W--.W'))).toEqual({ items: 2, stuck: 1, share: 0.5 });
    expect(stuck(pattern('WW.W-W--.'))).toEqual({ items: 2, stuck: 0, share: 0 });
  });

  it('looks only at the first prompt of the day: a right relearn does not reset the streak', () => {
    const d = day(item({ correct: false }), other('relearn', { correct: true }));
    expect(stuck(run(d, d, d, d, d)).stuck).toBe(1);
  });

  it('counts a day once, however many relearn steps were wrong', () => {
    const wrong = other('relearn', { correct: false });
    const d = day(item({ correct: false }), wrong, wrong);
    expect(stuck(run(d, d, d, d)).stuck).toBe(0);
  });

  it('counts prompts of any kind, and late ones', () => {
    const wrong = { correct: false };
    expect(
      stuck(
        run(
          day(other('lesson', wrong)),
          day(other('learning', wrong)),
          day(other('learning', wrong)),
          day(item({ ...wrong, lateDays: 0 })),
          day(item({ ...wrong, lateDays: 9 })),
        ),
      ),
    ).toEqual({ items: 1, stuck: 1, share: 1 });
  });

  it('keeps learners apart: streaks do not join and items count once per learner', () => {
    expect(stuck(pattern('WWW'), pattern('WW'))).toEqual({ items: 2, stuck: 0, share: 0 });
    expect(stuck(pattern('WWWWW'), pattern('RRRRR'))).toEqual({ items: 2, stuck: 1, share: 0.5 });
    expect(stuck(pattern('WWWWW'), pattern('WWWWW'))).toEqual({ items: 2, stuck: 2, share: 1 });
  });

  it('keeps items apart within a learner', () => {
    const a = item({ traceId: 'a:meaning', correct: false });
    const b = item({ traceId: 'b:meaning', correct: false });
    expect(stuck(run(day(a, b), day(a), day(b), day(a, b), day(a)))).toEqual({
      items: 2,
      stuck: 0,
      share: 0,
    });
  });
});

describe('summariseRecall: the choice of an item taught again (W10-5)', () => {
  const choice = (correct: boolean, over: Partial<DayItem> = {}) =>
    other('reteach', { mode: 'mc', correct, ...over });

  it('is no due review and gets no review number', () => {
    const s = summariseRecall([
      run(day(choice(false), item()), day(choice(true), item({ correct: false }))),
    ]);
    expect([s.due, s.all, s.dueWithoutStuck]).toEqual([share(1, 2), share(1, 2), share(1, 2)]);
    expect(s.byFacet).toEqual({ meaning: share(1, 2) });
    expect(s.byReview).toEqual({ first: share(1, 1), second: share(0, 1), later: share(0, 0) });
  });

  it('is not the first question of the day: the typed one after it decides', () => {
    const stuck = (last: DayItem[], days = 5) => {
      const missed = Array.from({ length: days - 1 }, () => day(item({ correct: false })));
      return summariseRecall([run(...missed, day(...last))]).stuck.stuck;
    };
    // Four missed days, then the choice right and the typed question wrong: stuck all the same.
    expect(stuck([choice(true), item({ correct: false })])).toBe(1);
    expect(stuck([choice(true), other('learning', { correct: false })])).toBe(1);
    // A wrong choice does not make a fifth day.
    expect(stuck([choice(false), item()])).toBe(0);
    expect(stuck([choice(false)])).toBe(0);
  });
});

describe('summariseRecall: properties', () => {
  const itemArb = fc
    .record({
      kind: fc.constantFrom<DayItem['kind']>('learning', 'review', 'relearn', 'lesson', 'reteach'),
      facet: fc.constantFrom<FacetFamily>('meaning', 'context', 'word_meaning'),
      n: fc.nat({ max: 3 }),
      correct: fc.boolean(),
      late: fc.double({ min: -3, max: 3, noNaN: true }),
    })
    .map(({ kind, facet, n, correct, late }) =>
      item({
        kind,
        facet,
        traceId: `${n}:${facet}`,
        correct,
        lateDays: kind === 'review' ? late : null,
      }),
    );
  const runArb = fc
    .array(fc.array(itemArb, { maxLength: 8 }), { maxLength: 15 })
    .map((days) => run(...days.map((items) => day(...items))));
  const runsArb = fc.array(runArb, { maxLength: 4 });

  it('the facet split and the review split both add up to the total', () => {
    fc.assert(
      fc.property(runsArb, (runs) => {
        const { due, byFacet, byReview, stuck } = summariseRecall(runs);
        for (const parts of [Object.values(byFacet), Object.values(byReview)]) {
          expect(parts.reduce((n, p) => n + p.answered, 0)).toBe(due.answered);
          expect(parts.reduce((n, p) => n + p.correct, 0)).toBe(due.correct);
        }
        for (const p of [due, ...Object.values(byFacet), ...Object.values(byReview)]) {
          expect(p.correct).toBeLessThanOrEqual(p.answered);
          expect(p.share).toBeCloseTo(p.answered === 0 ? 0 : p.correct / p.answered, 12);
        }
        expect(stuck.stuck).toBeLessThanOrEqual(stuck.items);
      }),
    );
  });

  it('is the same without the choices of items taught again (W10-5)', () => {
    fc.assert(
      fc.property(runsArb, (runs) => {
        const without = runs.map(({ days }) =>
          run(...days.map((d) => day(...d.items.filter((i) => i.kind !== 'reteach')))),
        );
        expect(summariseRecall(runs)).toEqual(summariseRecall(without));
      }),
    );
  });

  it('counts for several learners are the sums of the counts for each', () => {
    fc.assert(
      fc.property(runsArb, (runs) => {
        const all = summariseRecall(runs);
        const each = runs.map((r) => summariseRecall([r]));
        const sum = (f: (s: ReturnType<typeof summariseRecall>) => number) =>
          each.reduce((n, s) => n + f(s), 0);
        for (const f of [
          (s: typeof all) => s.due.answered,
          (s: typeof all) => s.due.correct,
          (s: typeof all) => s.byReview.first.answered,
          (s: typeof all) => s.byReview.second.answered,
          (s: typeof all) => s.stuck.items,
          (s: typeof all) => s.stuck.stuck,
        ])
          expect(f(all)).toBe(sum(f));
      }),
    );
  });
});

describe('runWorkloadGate: summary.recall (AC2)', () => {
  it('covers the gated learners and leaves out the adherent one', () => {
    const lit = (i: number) => String.fromCodePoint(0x4e00 + i);
    const curriculum = {
      format: 'kizuna-sim-curriculum@1' as const,
      release: { semver: '0.0.0', fingerprintSha256: '0'.repeat(64) },
      kanji: Array.from({ length: 300 }, (_, i) => ({
        literal: lit(i),
        order: i + 1,
        hasCoreOn: true,
        hasCoreKun: false,
        coreReadings: [],
      })),
      words: [],
    };
    const config = { ...DEFAULT_WORKLOAD_CONFIG, learners: 3, days: 40 };
    const { summary } = runWorkloadGate(createSeededRng(5), config, curriculum);
    // The gate draws one seed per learner from its RNG, in order.
    const rng = createSeededRng(5);
    const seeds = Array.from({ length: 3 }, () => rng.nextUint32());
    const runs = seeds.map((s) => simulateLearner(createSeededRng(s), config, curriculum));
    expect(summary.recall).toEqual(summariseRecall(runs));
    expect(summary.recall.due.answered).toBeGreaterThan(0);
  }, 30_000);
});
