import type { Trace } from './learning.js';
import { checkRetention, FAMILY_PARAMS, type FacetFamily } from './params.js';
import { nextInterval } from './schedule.js';

const DAY_MS = 86_400_000;

/**
 * When a trace is due (W08-3 Q1a): in Learning its rule-based date, after graduation the first
 * millisecond at which predicted recall is at or below the target, without fuzz or whole days.
 */
export function reviewAt(trace: Trace, family: FacetFamily, retention: number): Date {
  const target = checkRetention(retention);
  if (trace.state === 'learning' || trace.memory === null) return trace.dueAt;
  const { stability, lastReviewAt } = trace.memory;
  // The 21st FSRS-6 weight is the decay.
  const days = nextInterval(stability, target, FAMILY_PARAMS[family].w[20]!);
  return new Date(lastReviewAt.getTime() + Math.ceil(days * DAY_MS));
}
