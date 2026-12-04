/** One append-only schedule entry (W06-2 Q1a). */
export interface ScheduleEntry {
  readonly effectiveFrom: Date;
  readonly timezone: string;
  readonly dayStartHour: number;
}

/** Append-only history, oldest first. The first entry governs every earlier instant (Q7a). */
export type Schedule = readonly ScheduleEntry[];
