import type { UserTx } from '@kizuna/kernel/db';

/** The learner's own profile row (W06-5). */
export interface UserProfile {
  readonly id: string;
  readonly email: string;
  readonly displayName: string | null;
  readonly locale: string | null;
  readonly timezone: string;
  readonly dayStartHour: number;
}

interface Row {
  id: string;
  email: string;
  display_name: string | null;
  locale: string | null;
  timezone: string;
  day_start_hour: number;
}

/**
 * The transaction's user's `identity.user` row, through the `identity.user_profile` view (migration
 * 0009): it shows and changes only the row of `app.user_id`, and `kizuna_app` has no privilege on
 * the table itself (W06-1 Q2a). Listed in the isolation registry.
 */
export const userProfileRepo = {
  async get(tx: UserTx): Promise<UserProfile | undefined> {
    const { rows } = await tx.query<Row>(
      `SELECT id, email, display_name, locale, timezone, day_start_hour FROM identity.user_profile`,
    );
    const row = rows[0];
    return row
      ? {
          id: row.id,
          email: row.email,
          displayName: row.display_name,
          locale: row.locale,
          timezone: row.timezone,
          dayStartHour: Number(row.day_start_hour),
        }
      : undefined;
  },

  /** Records the latest chosen timezone and day start. The schedule history decides old days. */
  async setSchedule(
    tx: UserTx,
    value: { readonly timezone: string; readonly dayStartHour: number },
    now: Date,
  ): Promise<void> {
    await tx.query(
      `UPDATE identity.user_profile SET timezone = $1, day_start_hour = $2, updated_at = $3`,
      [value.timezone, value.dayStartHour, now],
    );
  },
};
