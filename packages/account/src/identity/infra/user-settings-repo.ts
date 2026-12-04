import type { UserTx } from '@kizuna/kernel/db';
import type { DailyGoal, Settings, Track } from '../domain/settings.js';

/** The stored part of `Settings` (timezone and day start live on identity.user). */
export type StoredSettings = Pick<
  Settings,
  'dailyGoal' | 'desiredRetention' | 'newPerDayMax' | 'track'
>;

interface Row {
  daily_goal_minutes: string;
  desired_retention: number;
  new_per_day_max: number;
  track: string;
}

const fromRow = (row: Row): StoredSettings => ({
  dailyGoal: (/^\d+$/.test(row.daily_goal_minutes)
    ? Number(row.daily_goal_minutes)
    : row.daily_goal_minutes) as DailyGoal,
  desiredRetention: Number(row.desired_retention),
  newPerDayMax: Number(row.new_per_day_max),
  track: row.track as Track,
});

/**
 * identity.user_settings (account.md §7.5). User-owned: every method takes a `UserTx` and acts on
 * the transaction's user (`app.user_id`), so RLS and the query agree. Listed in the isolation
 * registry (packages/persistence/test/isolation.ts).
 */
export const userSettingsRepo = {
  /**
   * Inserts the settings row of the transaction's user. No RETURNING: the sign-up path runs this
   * as `kizuna_auth`, which may insert but not read (W06-1 Q5a).
   */
  async create(tx: UserTx, settings: StoredSettings): Promise<void> {
    await tx.query(
      `INSERT INTO identity.user_settings
         (user_id, daily_goal_minutes, desired_retention, new_per_day_max, track)
       VALUES (nullif(current_setting('app.user_id', true), '')::uuid, $1, $2, $3, $4)`,
      [
        String(settings.dailyGoal),
        settings.desiredRetention,
        settings.newPerDayMax,
        settings.track,
      ],
    );
  },

  /** The transaction's user's settings, or undefined when they have none. */
  async get(tx: UserTx): Promise<StoredSettings | undefined> {
    const { rows } = await tx.query<Row>(
      `SELECT daily_goal_minutes, desired_retention, new_per_day_max, track
         FROM identity.user_settings
        WHERE user_id = nullif(current_setting('app.user_id', true), '')::uuid`,
    );
    return rows[0] ? fromRow(rows[0]) : undefined;
  },
};
