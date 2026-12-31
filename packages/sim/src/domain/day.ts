import type { FacetFamily } from '@kizuna/memory';
import type { ExerciseMode } from './planner.js';

/**
 * One simulated prompt on a study day. Q2a: `learning` (a due Learning trace), `review` (a
 * graduated trace with R ≤ r) and `relearn` (a step for an item failed that day) are review
 * time; `lesson` (the first lesson of a new item) is study time only.
 */
export interface DayItem {
  readonly kind: 'learning' | 'review' | 'relearn' | 'lesson';
  readonly traceId: string;
  readonly facet: FacetFamily;
  readonly mode: ExerciseMode;
  /** MC only: number of choices k. */
  readonly choices?: number;
  readonly correct: boolean;
  /** Simulated latency in whole ms. */
  readonly latencyMs: number;
  /** Ground-truth stability in days after this prompt (Q8a: at most one lapse a day). */
  readonly truthStability: number;
  /**
   * `review` only: prompt time minus the due time before the prompt, in fractional days (negative
   * when early). Null for every other kind.
   */
  readonly lateDays: number | null;
}

export interface DayTime {
  /** Q2a: learning, review and relearn latencies. */
  readonly reviewMs: number;
  /** Everything studied that day, lessons included (reported alongside, Q2a). */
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
