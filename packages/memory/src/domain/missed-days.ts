import type { Grade } from './grade.js';
import type { LearningDay } from './learning.js';

/** A stored answer that counts for scheduling: typed and no practice. */
export interface CountingAnswer {
  readonly sessionId: string;
  /** Clamped client time. */
  readonly occurredAt: Date;
  readonly grade: Grade;
}

/** The item's card was shown again. */
export interface TaughtAgain {
  readonly sessionId: string | null;
  /** Used until the session has a counting answer. */
  readonly occurredAt: Date;
}

/**
 * On how many learning days in a row the first counting answer was wrong, up to the latest day with
 * an answer, since the item was last taught again (W10-5). Days without an answer change nothing.
 * It depends on when answers were given and never on the order they come in: a card is shown before
 * its session's first question, so its time is that answer's, and at the same instant a right
 * answer wins.
 */
export function missedDays(
  answers: readonly CountingAnswer[],
  lessons: readonly TaughtAgain[],
  learningDay: LearningDay,
): number {
  const taughtAt = lessons.map(({ sessionId, occurredAt }) => {
    const ofSession = answers.filter((a) => a.sessionId === sessionId);
    return ofSession.length === 0
      ? occurredAt.getTime()
      : ofSession.reduce((min, a) => Math.min(min, a.occurredAt.getTime()), Infinity);
  });
  const since = taughtAt.reduce((a, b) => Math.max(a, b), -Infinity);
  // The latest first; at the same instant a right answer comes last, as the first of its day.
  const newestFirst = answers
    .filter((a) => a.occurredAt.getTime() >= since)
    .sort(
      (a, b) =>
        b.occurredAt.getTime() - a.occurredAt.getTime() ||
        Number(a.grade === 'good') - Number(b.grade === 'good'),
    );
  let days = 0;
  for (let i = 0; i < newestFirst.length; days++) {
    const dayStart = learningDay(newestFirst[i]!.occurredAt, 0);
    while (i < newestFirst.length && newestFirst[i]!.occurredAt >= dayStart) i++;
    if (newestFirst[i - 1]!.grade === 'good') break;
  }
  return days;
}
