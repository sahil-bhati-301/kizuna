import { createSeededRng, type Rng } from '@kizuna/kernel';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { simulateAnswer, type AnswerResult } from './answer.js';
import { DEFAULT_SIM_CONFIG } from './population.js';

// W04-2 AC2, spec memory.md#43 (γ = 1/k, p = γ + (1 − γ)·R), Q2a ("I don't know" on 30% of failed
// recalls). Expected API (answer.ts):
//   type AnswerResult = 'correct' | 'wrong' | 'dont_know'      // same values as memory's AnswerFacts.result
//   simulateAnswer(rng: Rng,
//                  prompt: { mode: 'typed'; recall: number } | { mode: 'mc'; recall: number; k: number },
//                  config: { dontKnowRate: number }): AnswerResult
//     typed: correct with probability R; a failed recall is 'dont_know' with probability dontKnowRate.
//     mc:    correct with probability γ + (1 − γ)·R, γ = 1/k; never 'dont_know' (Q3, owner: typed only);
//            k < 2 throws RangeError.
// Tolerance: ±5% (relative) of the expected rate over the stated number of seeded draws.

// 40,000 draws keep a correct implementation more than 5 standard errors inside ±5% even at p = 0.2.
const N = 40_000;
const cfg = { dontKnowRate: DEFAULT_SIM_CONFIG.dontKnowRate };

function rates(rng: Rng, n: number, draw: (rng: Rng) => AnswerResult) {
  const counts = { correct: 0, wrong: 0, dont_know: 0 };
  for (let i = 0; i < n; i++) counts[draw(rng)]++;
  return counts;
}

const within5pct = (actual: number, expected: number) => {
  expect(actual).toBeGreaterThanOrEqual(expected * 0.95);
  expect(actual).toBeLessThanOrEqual(expected * 1.05);
};

describe('typed answers: correct with probability R', () => {
  it.each([0.2, 0.6, 0.9])('R = %f over 40,000 draws', (r) => {
    const c = rates(createSeededRng(101), N, (rng) =>
      simulateAnswer(rng, { mode: 'typed', recall: r }, cfg),
    );
    within5pct(c.correct / N, r);
  });

  it('R = 1 is always correct; R = 0 is never correct', () => {
    const rng = createSeededRng(5);
    for (let i = 0; i < 1000; i++) {
      expect(simulateAnswer(rng, { mode: 'typed', recall: 1 }, cfg)).toBe('correct');
      expect(simulateAnswer(rng, { mode: 'typed', recall: 0 }, cfg)).not.toBe('correct');
    }
  });
});

describe('"I don\'t know": 30% of failed recalls (Q2a)', () => {
  it('typed, R = 0.2, 40,000 draws: dont_know / failures ≈ 0.30', () => {
    const n = N;
    const c = rates(createSeededRng(202), n, (rng) =>
      simulateAnswer(rng, { mode: 'typed', recall: 0.2 }, cfg),
    );
    const failures = c.wrong + c.dont_know;
    within5pct(c.dont_know / failures, 0.3);
    // Unconditional: 0.3 · (1 − 0.2) = 0.24 dont_know, 0.7 · 0.8 = 0.56 wrong.
    within5pct(c.dont_know / n, 0.24);
    within5pct(c.wrong / n, 0.56);
  });

  it('never when recall succeeds (R = 1)', () => {
    const c = rates(createSeededRng(9), 2000, (rng) =>
      simulateAnswer(rng, { mode: 'typed', recall: 1 }, cfg),
    );
    expect(c.dont_know).toBe(0);
  });

  it('follows the configured rate (dontKnowRate = 0 never, 1 on every failure)', () => {
    const none = rates(createSeededRng(3), 2000, (rng) =>
      simulateAnswer(rng, { mode: 'typed', recall: 0 }, { dontKnowRate: 0 }),
    );
    expect(none).toEqual({ correct: 0, wrong: 2000, dont_know: 0 });
    const all = rates(createSeededRng(3), 2000, (rng) =>
      simulateAnswer(rng, { mode: 'typed', recall: 0 }, { dontKnowRate: 1 }),
    );
    expect(all).toEqual({ correct: 0, wrong: 0, dont_know: 2000 });
  });
});

describe('MC answers: p = γ + (1 − γ)·R, γ = 1/k (spec §4.3)', () => {
  // Hand-computed: k=4, R=0.5 → 0.25 + 0.75·0.5 = 0.625; k=5, R=0.5 → 0.2 + 0.8·0.5 = 0.6;
  // k=4, R=0 → 0.25; k=5, R=0.8 → 0.2 + 0.8·0.8 = 0.84.
  it.each([
    [4, 0.5, 0.625],
    [5, 0.5, 0.6],
    [4, 0, 0.25],
    [5, 0.8, 0.84],
  ])('k=%d, R=%f → p=%f over 40,000 draws', (k, r, p) => {
    const c = rates(createSeededRng(303), N, (rng) =>
      simulateAnswer(rng, { mode: 'mc', recall: r, k }, cfg),
    );
    within5pct(c.correct / N, p);
  });

  it('R = 1 is always correct', () => {
    const rng = createSeededRng(8);
    for (let i = 0; i < 1000; i++) {
      expect(simulateAnswer(rng, { mode: 'mc', recall: 1, k: 4 }, cfg)).toBe('correct');
    }
  });

  // Q3 (owner): "I don't know" is typed only. k=4, R=0.2 → 0.25 + 0.75·0.2 = 0.4.
  it('never returns "I don\'t know"; accuracy k=4, R=0.2 → 0.4 over 40,000 draws', () => {
    const c = rates(createSeededRng(404), N, (rng) =>
      simulateAnswer(rng, { mode: 'mc', recall: 0.2, k: 4 }, cfg),
    );
    expect(c.dont_know).toBe(0);
    within5pct(c.correct / N, 0.4);
    const none = rates(createSeededRng(405), N, (rng) =>
      simulateAnswer(rng, { mode: 'mc', recall: 0, k: 4 }, { dontKnowRate: 1 }),
    );
    expect(none.dont_know).toBe(0);
  });

  it('rejects k < 2', () => {
    expect(() =>
      simulateAnswer(createSeededRng(1), { mode: 'mc', recall: 0.5, k: 1 }, cfg),
    ).toThrow(RangeError);
  });
});

describe('determinism (AC5)', () => {
  const run = (seed: number) => {
    const rng = createSeededRng(seed);
    return Array.from({ length: 200 }, (_, i) =>
      simulateAnswer(
        rng,
        i % 2 === 0 ? { mode: 'typed', recall: 0.5 } : { mode: 'mc', recall: 0.5, k: 4 },
        cfg,
      ),
    );
  };

  it('property: same seed gives identical answers', () => {
    fc.assert(
      fc.property(fc.nat({ max: 0xffff_ffff }), (seed) => {
        expect(run(seed)).toEqual(run(seed));
      }),
      { numRuns: 25 },
    );
  });

  it('different seeds differ', () => {
    expect(run(1)).not.toEqual(run(2));
  });
});
