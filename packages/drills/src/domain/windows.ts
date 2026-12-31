const DAY_MS = 86_400_000;

/** An unfinished session can be resumed and completed for at most this long (§7.5). */
export const RESUME_DAYS = 7;

const ageMs = (startedAt: Date, now: Date): number => now.getTime() - startedAt.getTime();

/** True up to and including exactly 7 days after the start. Server times only. */
export const canResume = (startedAt: Date, now: Date): boolean =>
  ageMs(startedAt, now) <= RESUME_DAYS * DAY_MS;

/** Answers are accepted for at most this long after the start of their session (§7.5). */
export const ANSWER_DAYS = 28;

/** True up to and including exactly 28 days after the start. Server times only. */
export const acceptsAnswers = (startedAt: Date, now: Date): boolean =>
  ageMs(startedAt, now) <= ANSWER_DAYS * DAY_MS;
