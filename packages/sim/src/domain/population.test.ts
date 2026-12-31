import { createSeededRng } from '@kizuna/kernel';
import { FACET_FAMILIES } from '@kizuna/memory';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { recallProbability, startGroundTruth } from './memory.js';
import {
  DEFAULT_SIM_CONFIG,
  drawItemDifficulty,
  drawLearner,
  type SimConfig,
} from './population.js';

// W04-2 AC1 (per-learner ability, population-wide difficulty per facet), Q2a (all values in one
// config object). Expected API (population.ts):
//   interface SimConfig {
//     latency: { typed: { medianMs: number; sigma: number }; mc: { medianMs: number; sigma: number } };
//     adherence: { studyRate: number; meanBreakDays: number; longBreakDays: number; longBreakEveryDays: number };
//     dontKnowRate: number;
//     memory: { b: number; c: number; lapseFraction: number; initialStability: number; ... };  // Q1a
//     facetDifficulty: Record<FacetFamily, number>;  // one injectable population-wide term per facet
//   }
//   DEFAULT_SIM_CONFIG: SimConfig (deep-frozen)
//   drawLearner(rng: Rng, config: SimConfig): { ability: number }   // ability = Q1a growth factor a > 0
//   drawItemDifficulty(rng: Rng, facet: FacetFamily, config: SimConfig): number
//     // per-item difficulty drawn from a seeded distribution plus the facet's population-wide term

describe('DEFAULT_SIM_CONFIG (Q2a values, one object)', () => {
  it('holds the Q2a latency, adherence and "I don\'t know" values exactly', () => {
    expect(DEFAULT_SIM_CONFIG.latency).toEqual({
      typed: { medianMs: 7000, sigma: 0.5 },
      mc: { medianMs: 4000, sigma: 0.5 },
    });
    expect(DEFAULT_SIM_CONFIG.adherence).toEqual({
      studyRate: 0.85,
      meanBreakDays: 1.5,
      longBreakDays: 7,
      longBreakEveryDays: 90,
    });
    expect(DEFAULT_SIM_CONFIG.dontKnowRate).toBe(0.3);
  });

  it('has one numeric population-wide difficulty term for every facet family', () => {
    for (const facet of FACET_FAMILIES) {
      expect(typeof DEFAULT_SIM_CONFIG.facetDifficulty[facet], facet).toBe('number');
      expect(Number.isFinite(DEFAULT_SIM_CONFIG.facetDifficulty[facet]), facet).toBe(true);
    }
  });

  it('has Q1a memory parameters (b, c, lapse fraction in (0, 1), initial stability > 0)', () => {
    const m = DEFAULT_SIM_CONFIG.memory;
    expect(m.b).toBeGreaterThanOrEqual(0);
    expect(m.c).toBeGreaterThan(0);
    expect(m.lapseFraction).toBeGreaterThan(0);
    expect(m.lapseFraction).toBeLessThan(1);
    expect(m.initialStability).toBeGreaterThan(0);
  });

  it('grows stability with c = 5.5; teaching again gives half the first strength (W09-6, W10-5)', () => {
    expect(DEFAULT_SIM_CONFIG.memory).toEqual({
      b: 0.01,
      c: 5.5,
      lapseFraction: 0.3,
      initialStability: 3,
      reteachStrength: 0.5,
    });
  });

  it('is frozen, so a sweep must build a new config instead of mutating the default', () => {
    expect(Object.isFrozen(DEFAULT_SIM_CONFIG)).toBe(true);
    expect(Object.isFrozen(DEFAULT_SIM_CONFIG.latency)).toBe(true);
    expect(Object.isFrozen(DEFAULT_SIM_CONFIG.facetDifficulty)).toBe(true);
  });
});

describe('drawLearner', () => {
  it('draws a positive, finite ability', () => {
    fc.assert(
      fc.property(fc.nat({ max: 0xffff_ffff }), (seed) => {
        const { ability } = drawLearner(createSeededRng(seed), DEFAULT_SIM_CONFIG);
        return Number.isFinite(ability) && ability > 0;
      }),
    );
  });

  it('is deterministic per seed and varies across seeds', () => {
    const a = drawLearner(createSeededRng(7), DEFAULT_SIM_CONFIG);
    const b = drawLearner(createSeededRng(7), DEFAULT_SIM_CONFIG);
    expect(a).toEqual(b);
    const abilities = new Set(
      Array.from(
        { length: 20 },
        (_, i) => drawLearner(createSeededRng(i), DEFAULT_SIM_CONFIG).ability,
      ),
    );
    expect(abilities.size).toBeGreaterThan(1);
  });
});

describe('drawItemDifficulty: population-wide facet term (AC1)', () => {
  it('is deterministic per seed and varies across items', () => {
    const one = drawItemDifficulty(createSeededRng(3), 'meaning', DEFAULT_SIM_CONFIG);
    const two = drawItemDifficulty(createSeededRng(3), 'meaning', DEFAULT_SIM_CONFIG);
    expect(one).toBe(two);
    const rng = createSeededRng(3);
    const draws = new Set(
      Array.from({ length: 20 }, () => drawItemDifficulty(rng, 'meaning', DEFAULT_SIM_CONFIG)),
    );
    expect(draws.size).toBeGreaterThan(1);
  });

  it('an injected harder facet term (kun readings) lowers recall for everyone, same seed', () => {
    const harderKun: SimConfig = {
      ...DEFAULT_SIM_CONFIG,
      facetDifficulty: {
        ...DEFAULT_SIM_CONFIG.facetDifficulty,
        reading_kun: DEFAULT_SIM_CONFIG.facetDifficulty.reading_kun + 1,
      },
    };
    const at0 = new Date('2026-01-05T09:00:00.000Z');
    const at3 = new Date('2026-01-08T09:00:00.000Z');
    const trace = startGroundTruth(at0, DEFAULT_SIM_CONFIG.memory);
    const meanRecall = (config: SimConfig) => {
      const rng = createSeededRng(11);
      let sum = 0;
      for (let i = 0; i < 1000; i++) {
        sum += recallProbability(trace, at3, {
          difficulty: drawItemDifficulty(rng, 'reading_kun', config),
        });
      }
      return sum / 1000;
    };
    expect(meanRecall(harderKun)).toBeLessThan(meanRecall(DEFAULT_SIM_CONFIG));
  });

  it('a facet term changes only that facet', () => {
    const harderKun: SimConfig = {
      ...DEFAULT_SIM_CONFIG,
      facetDifficulty: {
        ...DEFAULT_SIM_CONFIG.facetDifficulty,
        reading_kun: DEFAULT_SIM_CONFIG.facetDifficulty.reading_kun + 1,
      },
    };
    expect(drawItemDifficulty(createSeededRng(5), 'meaning', harderKun)).toBe(
      drawItemDifficulty(createSeededRng(5), 'meaning', DEFAULT_SIM_CONFIG),
    );
  });
});
