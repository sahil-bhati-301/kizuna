/* eslint-disable @typescript-eslint/no-unused-vars -- stubs until the W06-2 implementation lands */
/** One append-only schedule entry (W06-2 Q1a). */
export interface ScheduleEntry {
  readonly effectiveFrom: Date;
  readonly timezone: string;
  readonly dayStartHour: number;
}

/** Append-only history, oldest first. The first entry governs every earlier instant. */
export type Schedule = readonly ScheduleEntry[];

export interface ScheduleChange {
  readonly timezone: string;
  readonly dayStartHour: number;
}

/**
 * Returns a new schedule with `change` appended, effective from the end of the learning day
 * containing `at` (W06-2 AC4, Q1a). Never mutates `schedule`. Throws a ValidationError naming
 * the field for an invalid timezone or day start hour.
 */
export function changeSchedule(_schedule: Schedule, _change: ScheduleChange, _at: Date): Schedule {
  throw new Error('not implemented');
}
