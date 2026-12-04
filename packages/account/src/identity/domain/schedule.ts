import { ValidationError } from '@kizuna/kernel';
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
 * the field for an invalid timezone or day start hour, or an empty or unordered schedule.
 *
 * A second change in the same learning day replaces the pending entry, which has not taken
 * effect yet, so entries stay strictly ordered (W06-2 Q8, provisional). A change whose
 * effective point would fall before the last entry's (`at` out of order) is rejected (`at`).
 */
export function changeSchedule(schedule: Schedule, change: ScheduleChange, at: Date): Schedule {
  const timezone = validateTimezone(change.timezone);
  const dayStartHour = validateDayStartHour(change.dayStartHour);
  const { end } = learningDayBounds(learningDayOf(at, schedule), schedule);
  const entry = { effectiveFrom: end, timezone, dayStartHour };
  const last = schedule[schedule.length - 1];
  const lastFrom = last?.effectiveFrom.getTime() ?? -Infinity;
  if (end.getTime() > lastFrom) return [...schedule, entry];
  if (end.getTime() === lastFrom && schedule.length > 1) return [...schedule.slice(0, -1), entry];
  throw new ValidationError('A schedule change must come after the last entry took effect.', {
    details: { field: 'at', value: at.toISOString() },
  });
}
