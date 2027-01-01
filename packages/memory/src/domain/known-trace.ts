import type { LearningContext, Trace } from './learning.js';
import { DEFAULT_RETENTION } from './params.js';
import { reviewAt } from './review-at.js';
import { scheduleTyped } from './schedule.js';

/** Assumed for an item the learner says they know: days until recall falls to 90% (spec §4.5). */
export const KNOWN_STABILITY_DAYS = 14;

/**
 * A trace for an item the learner says they know already (W10-6): graduated, with nothing to show
 * for it yet. The first check comes when recall should have fallen to the target, after about two
 * weeks. The difficulty is the one that a right first answer gives.
 */
export function startKnownTrace(at: Date, ctx: LearningContext): Trace {
  const { difficulty } = scheduleTyped(null, 'good', at, { family: ctx.family });
  const memory = {
    stability: KNOWN_STABILITY_DAYS,
    difficulty,
    lastReviewAt: at,
    dueAt: at,
    reps: 0,
    lapses: 0,
  };
  const trace: Trace = { state: 'graduated', step: 'typed', memory, dueAt: at };
  const dueAt = reviewAt(trace, ctx.family, ctx.retention ?? DEFAULT_RETENTION, ctx.learningDay);
  return { ...trace, memory: { ...memory, dueAt }, dueAt };
}
