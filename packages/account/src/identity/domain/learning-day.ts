/* eslint-disable @typescript-eslint/no-unused-vars -- stubs until the W06-2 implementation lands */
import type { Schedule } from './schedule.js';

/** A learning day's local date, `YYYY-MM-DD`. */
export type LocalDate = string;

/** `[start, end)` of a learning day; `closesAt = end + 6 h` (account.md §7.5). */
export interface LearningDayBounds {
  readonly start: Date;
  readonly end: Date;
  readonly closesAt: Date;
}

/** Local date of the learning day containing `instant` (W06-2 AC2). */
export function learningDayOf(_instant: Date, _schedule: Schedule): LocalDate {
  throw new Error('not implemented');
}

/** Bounds of the learning day `localDate` under `schedule` (W06-2 AC2, Q2a, Q4a). */
export function learningDayBounds(_localDate: LocalDate, _schedule: Schedule): LearningDayBounds {
  throw new Error('not implemented');
}
