import { betaQuantile } from './beta.js';
import type { Answer } from './learning.js';
import { FAMILY_PARAMS, type FacetFamily } from './params.js';
import { retrievability } from './schedule.js';

const DAY_MS = 86_400_000;

/** h: after this many days a piece of evidence counts e^(−1) of its weight (spec memory.md §4.4). */
export const EVIDENCE_FADE_DAYS = 60;
/** κ₀: the weight of the FSRS estimate itself, before any answer. */
export const BASE_EVIDENCE = 2;
/** p₀ for every trace until abilities and difficulties are fitted (W07-4 Q3a). */
export const DEFAULT_PRIOR = 0.5;

const WEIGHT: Readonly<Record<Answer['mode'], number>> = { typed: 1, mc: 0.5 };

/** Effective evidence `nEff` as of `nEffAt`, the newest graded answer; null before the first one. */
export interface Evidence {
  readonly nEff: number;
  readonly nEffAt: Date | null;
}

const fade = (weight: number, from: Date, to: Date) =>
  weight * Math.exp((from.getTime() - to.getTime()) / (EVIDENCE_FADE_DAYS * DAY_MS));

/**
 * Adds one graded answer: `n_eff · e^(−Δt/h) + w`. An answer older than `nEffAt` adds its weight
 * already faded to that time, so the sum is the same in any order of arrival (W07-4 Q1a). Pure.
 */
export function addEvidence(
  e: Evidence,
  answer: { readonly mode: Answer['mode']; readonly at: Date },
): Evidence {
  const weight = WEIGHT[answer.mode];
  if (e.nEffAt === null) return { nEff: weight, nEffAt: answer.at };
  if (answer.at >= e.nEffAt)
    return { nEff: fade(e.nEff, e.nEffAt, answer.at) + weight, nEffAt: answer.at };
  return { nEff: e.nEff + fade(weight, answer.at, e.nEffAt), nEffAt: e.nEffAt };
}

/** `nEff` faded to `now` (W07-4 Q2a); unchanged for a `now` before the last answer. */
export function fadeEvidence(e: Evidence, now: Date): number {
  return e.nEffAt === null || now <= e.nEffAt ? e.nEff : fade(e.nEff, e.nEffAt, now);
}

export interface BeliefTrace extends Evidence {
  readonly facet: FacetFamily;
  /** null until the first FSRS rating. */
  readonly stability: number | null;
  readonly lastReviewAt: Date | null;
  readonly priorP: number | null;
}

/** What we believe about recall right now: Beta(alpha, beta) (spec §4.4). */
export interface RecallBelief {
  /** R, or the prior p₀ while the trace has no stability. */
  readonly recall: number;
  readonly alpha: number;
  readonly beta: number;
  /** Central 80% interval, to show to learners. Close to 0 or 1 it can lie beside `recall`. */
  readonly low: number;
  readonly high: number;
  /** Standard deviation: rank "how unsure are we" by this one (W07-4 Q5a). */
  readonly sd: number;
}

/** Predicted recall at `now`; a `now` before the last review counts as that review's moment. */
export function recallAt(
  memory: { readonly stability: number; readonly lastReviewAt: Date },
  family: FacetFamily,
  now: Date,
): number {
  const days = Math.max(0, now.getTime() - memory.lastReviewAt.getTime()) / DAY_MS;
  // The 21st FSRS-6 weight is the decay.
  return retrievability(days, memory.stability, FAMILY_PARAMS[family].w[20]!);
}

export function recallBelief(trace: BeliefTrace, now: Date): RecallBelief {
  const { facet, stability, lastReviewAt, priorP } = trace;
  const recall =
    stability === null || lastReviewAt === null
      ? (priorP ?? DEFAULT_PRIOR)
      : recallAt({ stability, lastReviewAt }, facet, now);
  const kappa = BASE_EVIDENCE + fadeEvidence(trace, now);
  const alpha = recall * kappa;
  const beta = (1 - recall) * kappa;
  // At exactly 0 or 1 the Beta distribution is a single point.
  if (alpha <= 0 || beta <= 0) return { recall, alpha, beta, low: recall, high: recall, sd: 0 };
  const low = betaQuantile(0.1, alpha, beta);
  return {
    recall,
    alpha,
    beta,
    low,
    // Both ends can fall within rounding of 0 or 1; keep them in order.
    high: Math.max(low, betaQuantile(0.9, alpha, beta)),
    sd: Math.sqrt((recall * (1 - recall)) / (kappa + 1)),
  };
}
