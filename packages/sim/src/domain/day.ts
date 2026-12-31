import type { FacetFamily } from '@kizuna/memory';

export type ExerciseMode = 'typed' | 'mc';

/**
 * One simulated answer. Q2a: `learning` (a Learning trace), `review` (a graduated one) and `relearn`
 * (a question that came back after a miss) are review time; `lesson` (the first questions of a new
 * item) is study time only. `reteach` (the choice after a card shown again, also when it returns) is
 * review time, but no review: the card has just given the answer.
 */
export interface DayItem {
  readonly kind: 'learning' | 'review' | 'relearn' | 'reteach' | 'lesson';
  readonly traceId: string;
  readonly facet: FacetFamily;
  readonly mode: ExerciseMode;
  /** MC only: number of choices k. */
  readonly choices?: number;
  readonly correct: boolean;
  /** A repeat that does not change the schedule (W09-5). */
  readonly practice: boolean;
  /** Simulated latency in whole ms. */
  readonly latencyMs: number;
  /** Ground-truth stability in days after this prompt (Q8a: at most one lapse a day). */
  readonly truthStability: number;
  /**
   * `review` only: answer time minus `reviewAt` before the answer, in fractional days (negative
   * when early). Null for every other kind.
   */
  readonly lateDays: number | null;
}

export interface DayTime {
  /** Q2a: learning, review, relearn and reteach latencies. */
  readonly reviewMs: number;
  /** Every answer, lessons included. */
  readonly totalMs: number;
}

/** AC2, Q2a: daily review time and total study time as sums of item latencies. */
export function dayTime(items: readonly Pick<DayItem, 'kind' | 'latencyMs'>[]): DayTime {
  let reviewMs = 0;
  let totalMs = 0;
  for (const item of items) {
    totalMs += item.latencyMs;
    if (item.kind !== 'lesson') reviewMs += item.latencyMs;
  }
  return { reviewMs, totalMs };
}
