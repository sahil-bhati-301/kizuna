import type { LearningDay, Trace } from './learning.js';
import { checkRetention, FAMILY_PARAMS, type FacetFamily } from './params.js';
import { nextInterval } from './schedule.js';

const DAY_MS = 86_400_000;
/** Longer than any learning day, also one stretched by a new time zone and start hour. */
const LONGEST_DAY_MS = 4 * DAY_MS;

/**
 * When a trace is due (W08-3 Q1a): in Learning its rule-based date, after graduation the first
 * millisecond at which predicted recall is at or below the target, without fuzz or whole days.
 * Never before the learning day after the last typed answer that counts (W09-1 Q2a).
 */
export function reviewAt(
  trace: Trace,
  family: FacetFamily,
  retention: number,
  learningDay: LearningDay,
): Date {
  const target = checkRetention(retention);
  if (trace.memory === null) return trace.dueAt;
  const { stability, lastReviewAt } = trace.memory;
  const byRule =
    trace.state === 'learning'
      ? trace.dueAt
      : // The 21st FSRS-6 weight is the decay.
        new Date(
          lastReviewAt.getTime() +
            Math.ceil(nextInterval(stability, target, FAMILY_PARAMS[family].w[20]!) * DAY_MS),
        );
  // Finding a learning day is slow, and a snapshot holds thousands of traces.
  if (byRule.getTime() - lastReviewAt.getTime() >= LONGEST_DAY_MS) return byRule;
  const nextDay = learningDay(lastReviewAt, 1);
  return byRule > nextDay ? byRule : nextDay;
}
