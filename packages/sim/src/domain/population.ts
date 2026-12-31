import type { Rng } from '@kizuna/kernel';
import type { FacetFamily } from '@kizuna/memory';

/** Log-normal latency for one exercise type: median in ms, σ of ln latency. */
export interface LatencyProfile {
  readonly medianMs: number;
  readonly sigma: number;
}

/**
 * Every tunable value of the synthetic learner in one object (W04-2 Q2a), so W04-3 and W04-4 can
 * sweep it. Build a new object for a sweep; `DEFAULT_SIM_CONFIG` is deep-frozen.
 */
export interface SimConfig {
  /** Q2a: log-normal per exercise type. */
  readonly latency: { readonly typed: LatencyProfile; readonly mc: LatencyProfile };
  /**
   * Q2a, Q4: `studyRate` is the overall share of study days, long breaks included. Short breaks are
   * geometric with mean `meanBreakDays`; one `longBreakDays` break falls in every `longBreakEveryDays`.
   */
  readonly adherence: {
    readonly studyRate: number;
    readonly meanBreakDays: number;
    readonly longBreakDays: number;
    readonly longBreakEveryDays: number;
  };
  /** Q2a, Q3: share of failed typed recalls answered "I don't know". MC always guesses. */
  readonly dontKnowRate: number;
  /**
   * Q1a ground-truth memory: R = 0.9^(t / s), so s is the days until recall is 90% (W09-6);
   * growth s · (1 + a · e^(−b·s) · (e^(c·(1 − R)) − 1)); a lapse sets s to `lapseFraction · s`.
   * The lesson starts s at `initialStability` days.
   * The growth factor `a` is per learner (see `learner`).
   */
  readonly memory: {
    readonly b: number;
    readonly c: number;
    readonly lapseFraction: number;
    readonly initialStability: number;
    /**
     * ADR-0003: seeing the card again starts a weaker hidden memory at this share of
     * `initialStability`; 0 means that it does nothing. An assumption, not measured.
     */
    readonly reteachStrength: number;
  };
  /** Per-learner ability `a` (the Q1a growth factor): log-normal with this median and σ of ln a. */
  readonly learner: { readonly abilityMedian: number; readonly abilitySigma: number };
  /** Per-item difficulty: exponential with this mean (d ≥ 0), plus the facet term below. */
  readonly item: { readonly difficultyMean: number };
  /** One injectable population-wide difficulty term per facet (Q5: shrinks s by e^(−d)). */
  readonly facetDifficulty: Readonly<Record<FacetFamily, number>>;
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const v of Object.values(value)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}

/**
 * Defaults. Latency, adherence and "I don't know" are the owner's Q2a values. The memory, learner,
 * item and facet values are not fitted to data. W09-6 (Q1a) set `memory.c` and fixed all of them:
 * a change needs an ADR.
 */
export const DEFAULT_SIM_CONFIG: SimConfig = deepFreeze({
  latency: {
    typed: { medianMs: 7000, sigma: 0.5 },
    mc: { medianMs: 4000, sigma: 0.5 },
  },
  adherence: {
    studyRate: 0.85,
    meanBreakDays: 1.5,
    longBreakDays: 7,
    longBreakEveryDays: 90,
  },
  dontKnowRate: 0.3,
  memory: { b: 0.01, c: 5.5, lapseFraction: 0.3, initialStability: 3, reteachStrength: 0.5 },
  learner: { abilityMedian: 3, abilitySigma: 0.25 },
  item: { difficultyMean: 0.3 },
  facetDifficulty: {
    meaning: 0,
    context: 0.2,
    word_meaning: 0,
    reading_on: 0.2,
    reading_kun: 0.4,
    recognition: 0,
  },
});

/** A standard normal draw (Box–Muller, one of the pair; two `rng.next()` calls). */
export function standardNormal(rng: Rng): number {
  const u1 = 1 - rng.next(); // (0, 1]: ln is finite
  const u2 = rng.next();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

/** A log-normal draw with the given median and σ of the log. */
export function logNormal(rng: Rng, median: number, sigma: number): number {
  return median * Math.exp(sigma * standardNormal(rng));
}

export interface Learner {
  /** Q1a growth factor `a` > 0: higher ability, faster stability growth on a correct review. */
  readonly ability: number;
}

/** Draws one synthetic learner from the population. */
export function drawLearner(rng: Rng, config: SimConfig): Learner {
  const { abilityMedian, abilitySigma } = config.learner;
  return { ability: logNormal(rng, abilityMedian, abilitySigma) };
}

/**
 * Draws one item's ground-truth difficulty for a facet: an exponential per-item term (mean
 * `item.difficultyMean`) plus the facet's population-wide term. One `rng.next()` call.
 */
export function drawItemDifficulty(rng: Rng, facet: FacetFamily, config: SimConfig): number {
  const perItem = -config.item.difficultyMean * Math.log(1 - rng.next());
  return perItem + config.facetDifficulty[facet];
}
