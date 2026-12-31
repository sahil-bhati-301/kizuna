import { ValidationError } from '@kizuna/kernel';
import type { Schedule, ScheduleEntry } from './schedule-entry.js';
import { dayContaining, dayStart, formatDay, HOUR_MS, parseDay } from './zone.js';

// The learning day (W06-2 AC2–AC4; account.md §7.2, §7.5).
// One schedule entry: day D runs from dayStart(D) to dayStart(D + 1) in that zone (Q2a).
// A later entry starts a segment at its effectiveFrom (the end of the day the change was made
// in). The segment's first day continues the date sequence: it is the day after the last old
// day, ending where that date ends in the new zone (Q4a). If that end is at or before the
// segment start, the first day is the new-zone day containing the start, and the dates in
// between are skipped (Q6a). Later days follow the new zone. The first entry also governs every
// instant before it (Q7a).

/** A learning day's local date, `YYYY-MM-DD`. */
export type LocalDate = string;

/**
 * `[start, end)` of a learning day; `closesAt = end + 6 h` (account.md §7.5). `skipped` is true
 * for a date a schedule change jumped over (Q6a): it has zero length (`start = end` = the change
 * point) and no instant maps to it.
 */
export interface LearningDayBounds {
  readonly start: Date;
  readonly end: Date;
  readonly closesAt: Date;
  readonly skipped: boolean;
}

const CLOSE_AFTER_MS = 6 * HOUR_MS;

interface Segment {
  readonly entry: ScheduleEntry;
  /** Epoch ms where the segment starts; -Infinity for the first entry (Q7a). */
  readonly from: number;
  /** Day number of the segment's first learning day; -Infinity for the first entry. */
  readonly firstDay: number;
}

const startOf = (day: number, e: ScheduleEntry) => dayStart(day, e.dayStartHour, e.timezone);

function dayIn(ms: number, segments: readonly Segment[]): number {
  let k = segments.length - 1;
  while (k > 0 && (segments[k]?.from ?? Infinity) > ms) k -= 1;
  const seg = segments[k];
  if (seg === undefined) throw new Error('empty schedule');
  const { entry, firstDay } = seg;
  if (k > 0 && ms < startOf(firstDay + 1, entry)) return firstDay;
  return dayContaining(ms, entry.dayStartHour, entry.timezone);
}

function segmentsOf(schedule: Schedule): Segment[] {
  const [first, ...rest] = schedule;
  if (first === undefined) {
    throw new ValidationError('A schedule needs at least one entry.', {
      details: { field: 'schedule' },
    });
  }
  let previous = -Infinity;
  for (const [index, entry] of schedule.entries()) {
    const from = entry.effectiveFrom.getTime();
    // NaN (an invalid Date) fails this test too.
    if (!(from > previous)) {
      throw new ValidationError('Schedule entries must be strictly ordered by effectiveFrom.', {
        details: { field: 'schedule', index },
      });
    }
    previous = from;
  }
  const segments: Segment[] = [{ entry: first, from: -Infinity, firstDay: -Infinity }];
  for (const entry of rest) {
    const from = entry.effectiveFrom.getTime();
    const lastOld = dayIn(from - 1, segments);
    const firstDay = Math.max(lastOld + 1, dayContaining(from, entry.dayStartHour, entry.timezone));
    segments.push({ entry, from, firstDay });
  }
  return segments;
}

/** Local date of the learning day containing `instant` (W06-2 AC2). */
export function learningDayOf(instant: Date, schedule: Schedule): LocalDate {
  return formatDay(dayIn(instant.getTime(), segmentsOf(schedule)));
}

/**
 * Bounds of the learning day `localDate` under `schedule` (W06-2 AC2, Q2a, Q4a). A date skipped
 * by a change (Q6a) has zero length, starting and ending where the new segment starts, and
 * `skipped: true`. Throws a ValidationError (field `schedule`) for an empty or unordered schedule.
 */
export function learningDayBounds(localDate: LocalDate, schedule: Schedule): LearningDayBounds {
  const day = parseDay(localDate);
  if (day === undefined) {
    throw new ValidationError('Local date must be a calendar date, YYYY-MM-DD.', {
      details: { field: 'localDate', value: localDate },
    });
  }
  const segments = segmentsOf(schedule);
  let k = segments.length - 1;
  while (k > 0 && (segments[k]?.firstDay ?? Infinity) > day) k -= 1;
  const seg = segments[k];
  if (seg === undefined) throw new Error('empty schedule');
  let start = day === seg.firstDay ? seg.from : startOf(day, seg.entry);
  let end = startOf(day + 1, seg.entry);
  const cap = segments[k + 1]?.from;
  if (cap !== undefined) {
    start = Math.min(start, cap);
    end = Math.min(end, cap);
  }
  return {
    start: new Date(start),
    end: new Date(end),
    closesAt: new Date(end + CLOSE_AFTER_MS),
    skipped: end === start,
  };
}

/**
 * Start of the n-th learning day after the one containing `from` (n = 0: that day itself). Dates
 * that a schedule change skipped do not count.
 */
export function nthLearningDayStart(from: Date, n: number, schedule: Schedule): Date {
  let { start, end } = learningDayBounds(learningDayOf(from, schedule), schedule);
  for (let i = 0; i < n; i++)
    ({ start, end } = learningDayBounds(learningDayOf(end, schedule), schedule));
  return start;
}
