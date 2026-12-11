import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

// Drizzle source for the identity schema (account.md §7.5, W06-1 Q1a). Only drizzle-kit reads this
// file (drizzle.config.ts); it is not part of the package entry. Migrations: 0008_identity_schema.sql and 0009_identity_schedule_history.sql,
// which adds the roles, grants and RLS by hand.
//
// `user`, `session`, `account` and `verification` are Better Auth's tables (Q1a): Better Auth maps
// its camelCase fields onto these snake_case columns (apps/server/src/auth). IDs are UUIDv7 from
// the server's generator. No RLS on those four tables (Q2a): only `kizuna_auth` reaches them.
export const identitySchema = pgSchema('identity');

const tstz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const user = identitySchema.table(
  'user',
  {
    id: uuid('id').primaryKey(),
    email: text('email').notNull().unique(),
    emailVerified: boolean('email_verified').notNull().default(false),
    displayName: text('display_name'),
    image: text('image'),
    locale: text('locale'),
    timezone: text('timezone').notNull().default('UTC'),
    dayStartHour: integer('day_start_hour').notNull().default(4),
    createdAt: tstz('created_at').notNull().defaultNow(),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
    deletedAt: tstz('deleted_at'),
  },
  (t) => [check('user_day_start_hour_range', sql`${t.dayStartHour} BETWEEN 0 AND 12`)],
);

export const session = identitySchema.table(
  'session',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    token: text('token').notNull().unique(),
    expiresAt: tstz('expires_at').notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    createdAt: tstz('created_at').notNull().defaultNow(),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [index('session_user_id_idx').on(t.userId)],
);

export const account = identitySchema.table(
  'account',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: tstz('access_token_expires_at'),
    refreshTokenExpiresAt: tstz('refresh_token_expires_at'),
    scope: text('scope'),
    password: text('password'),
    createdAt: tstz('created_at').notNull().defaultNow(),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    unique('account_provider_account_unique').on(t.providerId, t.accountId),
    index('account_user_id_idx').on(t.userId),
  ],
);

export const verification = identitySchema.table(
  'verification',
  {
    id: uuid('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: tstz('expires_at').notNull(),
    createdAt: tstz('created_at').notNull().defaultNow(),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [index('verification_identifier_idx').on(t.identifier)],
);

/** One row per user (account.md §7.5). User-owned: RLS via `kernel.enable_user_rls`. */
export const userSettings = identitySchema.table(
  'user_settings',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => user.id, { onDelete: 'cascade' }),
    /** `5`, `10`, `20` or `clear-all-due` (W06-2 Q3a), so text. */
    dailyGoalMinutes: text('daily_goal_minutes').notNull().default('10'),
    desiredRetention: doublePrecision('desired_retention').notNull().default(0.9),
    newPerDayMax: integer('new_per_day_max').notNull().default(5),
    track: text('track').notNull().default('default'),
    reminders: jsonb('reminders').notNull().default({}),
    ui: jsonb('ui').notNull().default({}),
    experimentsOptOut: boolean('experiments_opt_out').notNull().default(false),
    /** When the learner finished goal onboarding (W06-8); null until then. */
    onboardedAt: tstz('onboarded_at'),
    createdAt: tstz('created_at').notNull().defaultNow(),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check(
      'user_settings_daily_goal_allowed',
      sql`${t.dailyGoalMinutes} IN ('5', '10', '20', 'clear-all-due')`,
    ),
    check('user_settings_retention_range', sql`${t.desiredRetention} BETWEEN 0.80 AND 0.95`),
    check('user_settings_new_per_day_range', sql`${t.newPerDayMax} BETWEEN 0 AND 50`),
    check('user_settings_track_allowed', sql`${t.track} IN ('default', 'jlpt', 'kyoiku')`),
  ],
);

/**
 * Append-only schedule history (W06-2 Q1a, W06-5): one row per timezone or day-start entry, oldest
 * first. The entry with the latest `effective_from` may still be pending; a second change in the
 * same learning day replaces it (Q8). User-owned: RLS via `kernel.enable_user_rls`.
 */
export const userScheduleHistory = identitySchema.table(
  'user_schedule_history',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    effectiveFrom: tstz('effective_from').notNull(),
    timezone: text('timezone').notNull(),
    dayStartHour: integer('day_start_hour').notNull(),
    createdAt: tstz('created_at').notNull().defaultNow(),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.effectiveFrom] }),
    check('user_schedule_history_day_start_hour_range', sql`${t.dayStartHour} BETWEEN 0 AND 12`),
  ],
);
