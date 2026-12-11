import type { UserTx } from '@kizuna/kernel/db';
import type { DailyGoal, Settings, Track } from '../domain/settings.js';

/** The stored part of `Settings` (timezone and day start live on identity.user). */
export type StoredSettings = Pick<
  Settings,
  'dailyGoal' | 'desiredRetention' | 'newPerDayMax' | 'track'
>;

/** Every stored setting the API shows and changes (W06-5). */
export interface SettingsRecord extends StoredSettings {
  readonly reminders: Readonly<Record<string, unknown>>;
  readonly ui: Readonly<Record<string, unknown>>;
  /** When goal onboarding finished (W06-8), or null. */
  readonly onboardedAt: Date | null;
}

/** A partial change to the stored settings; `reminders` and `ui` are the merged, final objects. */
export type SettingsRecordPatch = Partial<Omit<SettingsRecord, 'onboardedAt'>>;

interface Row {
  daily_goal_minutes: string;
  desired_retention: number;
  new_per_day_max: number;
  track: string;
}

interface FullRow extends Row {
  reminders: Record<string, unknown>;
  ui: Record<string, unknown>;
  onboarded_at: Date | null;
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

  /** All stored settings of the transaction's user, or undefined when they have none. */
  async getRecord(tx: UserTx): Promise<SettingsRecord | undefined> {
    const { rows } = await tx.query<FullRow>(
      `SELECT daily_goal_minutes, desired_retention, new_per_day_max, track, reminders, ui, onboarded_at
         FROM identity.user_settings
        WHERE user_id = nullif(current_setting('app.user_id', true), '')::uuid`,
    );
    const row = rows[0];
    return row
      ? { ...fromRow(row), reminders: row.reminders, ui: row.ui, onboardedAt: row.onboarded_at }
      : undefined;
  },

  /**
   * Sets `onboarded_at` to `now` for the transaction's user only while it is null. Returns true
   * when this call set it (false: already onboarded, or no row).
   */
  async markOnboarded(tx: UserTx, now: Date): Promise<boolean> {
    const { rowCount } = await tx.query(
      `UPDATE identity.user_settings SET onboarded_at = $1, updated_at = $1
        WHERE user_id = nullif(current_setting('app.user_id', true), '')::uuid
          AND onboarded_at IS NULL`,
      [now],
    );
    return (rowCount ?? 0) > 0;
  },

  /** Writes the fields present in `patch` on the transaction's user's row (one UPDATE). */
  async update(tx: UserTx, patch: SettingsRecordPatch, now: Date): Promise<void> {
    const sets: string[] = [];
    const values: unknown[] = [];
    const add = (column: string, value: unknown, cast = '') => {
      values.push(value);
      sets.push(`${column} = $${values.length}${cast}`);
    };
    if (patch.dailyGoal !== undefined) add('daily_goal_minutes', String(patch.dailyGoal));
    if (patch.desiredRetention !== undefined) add('desired_retention', patch.desiredRetention);
    if (patch.newPerDayMax !== undefined) add('new_per_day_max', patch.newPerDayMax);
    if (patch.track !== undefined) add('track', patch.track);
    if (patch.reminders !== undefined) add('reminders', JSON.stringify(patch.reminders), '::jsonb');
    if (patch.ui !== undefined) add('ui', JSON.stringify(patch.ui), '::jsonb');
    if (sets.length === 0) return;
    add('updated_at', now);
    await tx.query(
      `UPDATE identity.user_settings SET ${sets.join(', ')}
        WHERE user_id = nullif(current_setting('app.user_id', true), '')::uuid`,
      values,
    );
  },
};
