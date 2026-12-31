import { FAMILY_PARAMS, retrievability } from '@kizuna/memory';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  forgettingCurve,
  growStability,
  recallProbability,
  reviewGroundTruth,
  startGroundTruth,
  type GroundTruthTrace,
} from './memory.js';
import { DEFAULT_SIM_CONFIG } from './population.js';

// W04-2 AC1, Q1a, W09-6 AC1: ground-truth memory, deliberately not FSRS (spec platform.md#86).
// Stability has the scheduler's meaning: at difficulty 0, recall is 90% after `s` days.
// Expected API (memory.ts), time in days:
//   interface GroundTruthTrace { stability: number; lastReviewAt: Date }   // one per (learner, item, facet)
//   forgettingCurve(t: number, s: number): number           // R = 0.9^(t / s)
//   growStability(s: number, r: number, p: { a: number; b: number; c: number }): number
//     // spacing effect: s · (1 + a · e^(−b·s) · (e^(c·(1 − R)) − 1)); a is the learner's ability
//   startGroundTruth(at: Date, memory: SimConfig['memory']): GroundTruthTrace  // s = initialStability
//   recallProbability(trace, at: Date, item: { difficulty: number }): number
//     // R = 0.9^(t / (s·e^(−d))), t in elapsed days, d = item difficulty
//   reviewGroundTruth(trace, review: { correct: boolean; at: Date; difficulty: number },
//                     params: SimConfig['memory'] & { a: number }): GroundTruthTrace
//     // correct: s ← growStability(s, R at review time); wrong: s ← s · lapseFraction; lastReviewAt = at.
//     // Pure: never mutates `trace`.

const DAY = 86_400_000;
const T0 = new Date('2026-01-05T09:00:00.000Z');
const plusDays = (d: number) => new Date(T0.getTime() + d * DAY);
const trace = (stability: number): GroundTruthTrace => ({ stability, lastReviewAt: T0 });
const params = { ...DEFAULT_SIM_CONFIG.memory, a: 3, b: 0.1, c: 2, lapseFraction: 0.2 };

const stability = fc.double({ min: 0.01, max: 3650, noNaN: true });
const elapsed = fc.double({ min: 0, max: 3650, noNaN: true });
const difficulty = fc.double({ min: -3, max: 3, noNaN: true });
const recall = fc.double({ min: 0, max: 1, noNaN: true });

describe('forgettingCurve: R = 0.9^(t / s) (W09-6 AC1)', () => {
  it.each([
    [0, 5, 1],
    [5, 5, 0.9],
    [10, 5, 0.81],
    [15, 5, 0.729],
    [1, 2, 0.9486832980505138], // sqrt(0.9)
    [3, 10, 0.9688861611972633], // e^(0.3·ln 0.9) = e^−0.03160815
  ])('t=%d, s=%d → %f', (t, s, expected) => {
    expect(forgettingCurve(t, s)).toBeCloseTo(expected, 12);
  });
});

describe('growStability: spacing effect (Q1a)', () => {
  // Hand-computed: s · (1 + a · e^(−b·s) · (e^(c·(1 − R)) − 1)).
  it('s=2, R=0.5, a=3, b=0.1, c=2 → 2·(1 + 3·e^−0.2·(e^1 − 1)) = 10.44086105', () => {
    expect(growStability(2, 0.5, { a: 3, b: 0.1, c: 2 })).toBeCloseTo(10.440861052486914, 9);
  });

  it('s=10, R=0.9, a=2, b=0.05, c=1.5 → 10·(1 + 2·e^−0.5·(e^0.15 − 1)) = 11.96314860', () => {
    expect(growStability(10, 0.9, { a: 2, b: 0.05, c: 1.5 })).toBeCloseTo(11.9631486001216, 9);
  });

  it('R = 1 at review gives no growth', () => {
    expect(growStability(5, 1, { a: 3, b: 0.1, c: 2 })).toBeCloseTo(5, 12);
  });

  it('property: a right answer never shrinks stability, whatever the settings', () => {
    fc.assert(
      fc.property(
        stability,
        recall,
        fc.double({ min: 0, max: 20, noNaN: true }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.double({ min: 0, max: 10, noNaN: true }),
        (s, r, a, b, c) => growStability(s, r, { a, b, c }) >= s,
      ),
    );
  });

  it('property: lower R at review gives more growth (spacing effect)', () => {
    fc.assert(
      fc.property(stability, recall, recall, (s, r1, r2) => {
        fc.pre(r1 < r2);
        return growStability(s, r1, params) >= growStability(s, r2, params);
      }),
    );
  });
});

describe('curve shape differs from FSRS (W09-6 AC1)', () => {
  // Both curves pass through R(S) = 0.9, so one stability compares directly. At t = 3·S the ground
  // truth is 0.9^3 = 0.729; the FSRS-6 power law (default decay w[20] = 0.1542) gives 0.80938.
  const decay = FAMILY_PARAMS.meaning.w[20]!;

  it.each([1, 3, 10, 120])('agrees with FSRS at t = S (S=%d): 90%%', (S) => {
    expect(forgettingCurve(S, S)).toBeCloseTo(0.9, 12);
    expect(forgettingCurve(S, S)).toBeCloseTo(retrievability(S, S, decay), 9);
  });

  it.each([1, 3, 10, 120])('is at least 5 points below FSRS at t = 3·S (S=%d)', (S) => {
    expect(forgettingCurve(3 * S, S)).toBeCloseTo(0.729, 12);
    expect(retrievability(3 * S, S, decay) - forgettingCurve(3 * S, S)).toBeGreaterThanOrEqual(
      0.05,
    );
  });
});

describe('recallProbability (AC1)', () => {
  it('an item of difficulty 0 is recalled at 90% after s days (W09-6 AC1)', () => {
    for (const s of [1, 3, 4, 30])
      expect(recallProbability(trace(s), plusDays(s), { difficulty: 0 })).toBeCloseTo(0.9, 12);
  });

  it('with difficulty 0 equals 0.9^(elapsed days / s)', () => {
    // s=4, t=2: sqrt(0.9).
    expect(recallProbability(trace(4), plusDays(2), { difficulty: 0 })).toBeCloseTo(
      0.9486832980505138,
      12,
    );
    expect(recallProbability(trace(4), T0, { difficulty: 0 })).toBeCloseTo(1, 12);
  });

  // Difficulty shrinks stability: R = 0.9^(t / (s·e^(−d))). Hand-computed:
  //   s=4, t=2, d=0.5:  4·e^−0.5 = 2.42612264; 2 / 2.42612264 = 0.82436064; 0.9^0.82436064 = 0.91680997
  //   s=5, t=3, d=1:    5·e^−1 = 1.83939721; 3 / 1.83939721 = 1.63096910; 0.9^1.63096910 = 0.84211412
  it.each([
    [4, 2, 0.5, 0.9168099669474317],
    [5, 3, 1, 0.8421141152775262],
  ])('s=%d, t=%d, d=%f → R=%f (0.9^(t / (s·e^(−d))))', (s, t, d, expected) => {
    expect(recallProbability(trace(s), plusDays(t), { difficulty: d })).toBeCloseTo(expected, 12);
  });

  it('property: stays in [0, 1]', () => {
    fc.assert(
      fc.property(stability, elapsed, difficulty, (s, t, d) => {
        const r = recallProbability(trace(s), plusDays(t), { difficulty: d });
        return r >= 0 && r <= 1;
      }),
    );
  });

  it('property: falls with elapsed time', () => {
    fc.assert(
      fc.property(stability, elapsed, elapsed, difficulty, (s, t1, t2, d) => {
        fc.pre(t1 < t2);
        const r1 = recallProbability(trace(s), plusDays(t1), { difficulty: d });
        const r2 = recallProbability(trace(s), plusDays(t2), { difficulty: d });
        return r2 <= r1;
      }),
    );
  });

  it('property: a harder item never has higher recall, and is strictly lower somewhere', () => {
    fc.assert(
      fc.property(stability, elapsed, difficulty, difficulty, (s, t, d1, d2) => {
        fc.pre(d1 < d2);
        const r1 = recallProbability(trace(s), plusDays(t), { difficulty: d1 });
        const r2 = recallProbability(trace(s), plusDays(t), { difficulty: d2 });
        return r2 <= r1;
      }),
    );
    expect(recallProbability(trace(5), plusDays(3), { difficulty: 1 })).toBeLessThan(
      recallProbability(trace(5), plusDays(3), { difficulty: 0 }),
    );
  });
});

describe('startGroundTruth', () => {
  it('starts at the configured initial stability, last reviewed at the lesson', () => {
    const t = startGroundTruth(T0, DEFAULT_SIM_CONFIG.memory);
    expect(t.stability).toBe(DEFAULT_SIM_CONFIG.memory.initialStability);
    expect(t.lastReviewAt.getTime()).toBe(T0.getTime());
  });
});

describe('reviewGroundTruth (AC1: grows on review)', () => {
  it('correct review: s ← growStability(s, R at review time)', () => {
    // s=2, reviewed 2 days later at difficulty 0: R = 0.9.
    const next = reviewGroundTruth(
      trace(2),
      { correct: true, at: plusDays(2), difficulty: 0 },
      params,
    );
    expect(next.stability).toBeCloseTo(growStability(2, 0.9, params), 9);
    // Hand-computed: 2·(1 + 3·e^−0.2·(e^(2·0.1) − 1)) = 2·(1 + 3·(1 − e^−0.2)) = 3.08761548
    expect(next.stability).toBeCloseTo(3.087615481532109, 9);
    expect(next.lastReviewAt.getTime()).toBe(plusDays(2).getTime());
  });

  it('a lapse resets s to the configured fraction', () => {
    const next = reviewGroundTruth(
      trace(10),
      { correct: false, at: plusDays(4), difficulty: 0 },
      params,
    );
    expect(next.stability).toBeCloseTo(10 * 0.2, 12);
    expect(next.lastReviewAt.getTime()).toBe(plusDays(4).getTime());
  });

  it('does not mutate the input trace', () => {
    const before = trace(3);
    const frozen = Object.freeze({ ...before });
    reviewGroundTruth(frozen, { correct: true, at: plusDays(1), difficulty: 0 }, params);
    expect(frozen).toEqual(before);
  });

  it('property: recall rises after a correct review (any later time, vs no review)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0.1, max: 365, noNaN: true }),
        fc.double({ min: 0.01, max: 60, noNaN: true }),
        fc.double({ min: 0.01, max: 60, noNaN: true }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        (s, reviewAfter, lookAfter, d) => {
          const reviewed = reviewGroundTruth(
            trace(s),
            { correct: true, at: plusDays(reviewAfter), difficulty: d },
            params,
          );
          const later = plusDays(reviewAfter + lookAfter);
          return (
            recallProbability(reviewed, later, { difficulty: d }) >
            recallProbability(trace(s), later, { difficulty: d })
          );
        },
      ),
    );
  });

  it('property: higher learner ability (a) gives higher later recall after the same review', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0.1, max: 365, noNaN: true }),
        fc.double({ min: 0.5, max: 30, noNaN: true }),
        fc.double({ min: 0.1, max: 5, noNaN: true }),
        fc.double({ min: 0.1, max: 5, noNaN: true }),
        (s, reviewAfter, a1, a2) => {
          fc.pre(a1 < a2);
          const review = { correct: true, at: plusDays(reviewAfter), difficulty: 0 };
          const low = reviewGroundTruth(trace(s), review, { ...params, a: a1 });
          const high = reviewGroundTruth(trace(s), review, { ...params, a: a2 });
          const later = plusDays(reviewAfter + 5);
          return (
            recallProbability(high, later, { difficulty: 0 }) >=
            recallProbability(low, later, { difficulty: 0 })
          );
        },
      ),
    );
  });
});
