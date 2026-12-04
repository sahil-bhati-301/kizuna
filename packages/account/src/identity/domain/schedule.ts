import { learningDayBounds, learningDayOf } from './learning-day.js';
import type { Schedule } from './schedule-entry.js';
import { validateDayStartHour, validateTimezone } from './settings.js';

export type { Schedule, ScheduleEntry } from './schedule-entry.js';

export interface ScheduleChange {
  readonly timezone: string;
  readonly dayStartHour: number;
}

/**
 * Returns a new schedule with `change` appended, effective from the end of the learning day
 * containing `at` (W06-2 AC4, Q1a). Never mutates `schedule`. Throws a ValidationError naming
 * the field for an invalid timezone or day start hour.
 */
export function changeSchedule(schedule: Schedule, change: ScheduleChange, at: Date): Schedule {
  const timezone = validateTimezone(change.timezone);
  const dayStartHour = validateDayStartHour(change.dayStartHour);
  const { end } = learningDayBounds(learningDayOf(at, schedule), schedule);
  return [...schedule, { effectiveFrom: end, timezone, dayStartHour }];
}
