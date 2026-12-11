import { z } from 'zod';
import type { Route } from './route.js';

// GET /v1/me and PATCH /v1/me/settings (W06-5; web.md §7.3, account.md §7.5). Value ranges are
// enforced by the account validators (W06-2), so an out-of-range value answers 400 naming the
// field; the schemas here only fix the types.

const dailyGoalSchema = z.union([
  z.literal(5),
  z.literal(10),
  z.literal(20),
  z.literal('clear-all-due'),
]);

export const userProfileSchema = z
  .object({
    id: z.uuid(),
    email: z.string(),
    displayName: z.string().nullable(),
    locale: z.string().nullable(),
    /** The learner's latest chosen zone; the schedule history decides which zone a day used. */
    timezone: z.string(),
    dayStartHour: z.number().int(),
  })
  .meta({ id: 'UserProfile' });

export const userSettingsSchema = z
  .object({
    dailyGoal: dailyGoalSchema,
    desiredRetention: z.number(),
    newPerDayMax: z.number().int(),
    track: z.enum(['default', 'jlpt', 'kyoiku']),
    reminders: z.record(z.string(), z.unknown()),
    ui: z.record(z.string(), z.unknown()),
  })
  .meta({ id: 'UserSettings' });

/** A timezone or day-start change that has not taken effect yet. */
export const pendingScheduleSchema = z
  .object({
    effectiveFrom: z.iso.datetime(),
    timezone: z.string(),
    dayStartHour: z.number().int(),
  })
  .meta({ id: 'PendingSchedule' });

export const meResponseSchema = z
  .object({
    user: userProfileSchema,
    settings: userSettingsSchema,
    /** Entitlement keys; empty until W27. */
    entitlements: z.array(z.string()),
    /** True once the learner has finished goal onboarding (`onboarded_at` is set; W06-8). */
    onboarded: z.boolean(),
    release: z.object({ semver: z.string() }),
  })
  .meta({ id: 'Me' });

/** Partial body: only the fields sent change (reminders and ui merge key by key). */
export const updateSettingsBodySchema = z
  .object({
    dailyGoal: dailyGoalSchema,
    desiredRetention: z.number(),
    newPerDayMax: z.number().int(),
    track: z.enum(['default', 'jlpt', 'kyoiku']),
    reminders: z.record(z.string(), z.unknown()),
    ui: z.record(z.string(), z.unknown()),
    timezone: z.string(),
    dayStartHour: z.number().int(),
    /** Only `true` is accepted; records when onboarding finished, once (W06-8). */
    completeOnboarding: z.literal(true),
  })
  .partial()
  .meta({ id: 'UpdateSettings' });

export const updateSettingsResponseSchema = z
  .object({
    user: userProfileSchema,
    settings: userSettingsSchema,
    /** The schedule entry that takes effect at the end of the current learning day, if any. */
    pendingSchedule: pendingScheduleSchema.nullable(),
    /** The same flag as `GET /v1/me`, so the web can refresh its cached profile. */
    onboarded: z.boolean(),
  })
  .meta({ id: 'UpdateSettingsResult' });

export const getMeRoute = {
  operationId: 'getMe',
  method: 'get',
  path: '/v1/me',
  summary: 'The signed-in learner: profile, settings, entitlements and the content release',
  response: meResponseSchema,
  successStatus: 200,
  errorStatuses: [401],
} as const satisfies Route;

export const updateSettingsRoute = {
  operationId: 'updateSettings',
  method: 'patch',
  path: '/v1/me/settings',
  summary: 'Change settings, goal and timezone',
  body: updateSettingsBodySchema,
  response: updateSettingsResponseSchema,
  successStatus: 200,
  errorStatuses: [400, 401],
} as const satisfies Route;
