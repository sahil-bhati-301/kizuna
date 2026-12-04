import type { UserTx } from '@kizuna/kernel/db';
import type { Schedule, ScheduleEntry } from '../domain/schedule-entry.js';

interface Row {
  effective_from: Date;
  timezone: string;
  day_start_hour: number;
}

/**
 * identity.user_schedule_history (W06-5): the transaction's user's schedule entries. User-owned,
 * every method takes a `UserTx`, and all are in the isolation registry.
 */
export const scheduleHistoryRepo = {
  /** The user's entries, oldest first (empty until the first change). */
  async list(tx: UserTx): Promise<Schedule> {
    const { rows } = await tx.query<Row>(
      `SELECT effective_from, timezone, day_start_hour
         FROM identity.user_schedule_history
        WHERE user_id = nullif(current_setting('app.user_id', true), '')::uuid
        ORDER BY effective_from`,
    );
    return rows.map((r) => ({
      effectiveFrom: r.effective_from,
      timezone: r.timezone,
      dayStartHour: Number(r.day_start_hour),
    }));
  },

  /**
   * Appends an entry, or replaces the one with the same `effectiveFrom`: a second change in the same
   * learning day replaces the pending entry (W06-2 Q8).
   */
  async upsert(tx: UserTx, entry: ScheduleEntry, now: Date): Promise<void> {
    await tx.query(
      `INSERT INTO identity.user_schedule_history
         (user_id, effective_from, timezone, day_start_hour, created_at, updated_at)
       VALUES (nullif(current_setting('app.user_id', true), '')::uuid, $1, $2, $3, $4, $4)
       ON CONFLICT (user_id, effective_from)
       DO UPDATE SET timezone = EXCLUDED.timezone, day_start_hour = EXCLUDED.day_start_hour,
                     updated_at = EXCLUDED.updated_at`,
      [entry.effectiveFrom, entry.timezone, entry.dayStartHour, now],
    );
  },
};
