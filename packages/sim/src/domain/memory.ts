import type { SimConfig } from './population.js';

const DAY_MS = 86_400_000;

/**
 * Hidden ground-truth state of one (learner, item, facet). Time is in days. `stability` has the
 * scheduler's meaning: at difficulty 0, days until recall is 90%.
 */
export interface GroundTruthTrace {
  readonly stability: number;
  readonly lastReviewAt: Date;
}

export interface GrowthParams {
  /** Learner ability (growth factor). */
  readonly a: number;
  /** Diminishing growth at high stability. */
  readonly b: number;
  /** Spacing effect: lower R at review gives more growth. */
  readonly c: number;
}

/**
 * W09-6 Q1a: exponential forgetting, R = 0.9^(t / s), so recall is 90% after s days, as in FSRS.
 * Deliberately not the FSRS power law: the two curves part after t = s.
 */
export function forgettingCurve(t: number, s: number): number {
  return Math.pow(0.9, t / s);
}

/** Q1a: stability after a correct review at recall R: s · (1 + a · e^(−b·s) · (e^(c·(1 − R)) − 1)). */
export function growStability(s: number, r: number, p: GrowthParams): number {
  return s * (1 + p.a * Math.exp(-p.b * s) * (Math.exp(p.c * (1 - r)) - 1));
}

/** The lesson starts the hidden state at the configured initial stability. */
export function startGroundTruth(at: Date, memory: SimConfig['memory']): GroundTruthTrace {
  return { stability: memory.initialStability, lastReviewAt: new Date(at.getTime()) };
}

/** ADR-0003: the card shown again. A memory that is stronger already stays as it is. */
export function reteachGroundTruth(
  trace: GroundTruthTrace,
  at: Date,
  { reteachStrength, initialStability }: SimConfig['memory'],
): GroundTruthTrace {
  const stability = reteachStrength * initialStability;
  return trace.stability < stability ? { stability, lastReviewAt: new Date(at.getTime()) } : trace;
}

/**
 * Ground-truth recall probability at `at`. Q5: difficulty d shrinks stability,
 * R = 0.9^(t / (s · e^(−d))), t in elapsed days (never negative).
 */
export function recallProbability(
  trace: GroundTruthTrace,
  at: Date,
  item: { readonly difficulty: number },
): number {
  const t = Math.max(0, (at.getTime() - trace.lastReviewAt.getTime()) / DAY_MS);
  return forgettingCurve(t, trace.stability * Math.exp(-item.difficulty));
}

/**
 * Applies one review. Correct: s grows with R at review time; wrong: s ← s · lapseFraction.
 * Returns a new trace; never mutates the input.
 */
export function reviewGroundTruth(
  trace: GroundTruthTrace,
  review: { readonly correct: boolean; readonly at: Date; readonly difficulty: number },
  params: SimConfig['memory'] & { readonly a: number },
): GroundTruthTrace {
  const stability = review.correct
    ? growStability(
        trace.stability,
        recallProbability(trace, review.at, { difficulty: review.difficulty }),
        params,
      )
    : trace.stability * params.lapseFraction;
  return { stability, lastReviewAt: new Date(review.at.getTime()) };
}
