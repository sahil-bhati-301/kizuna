import {
  NotFoundError,
  ValidationError,
  createEvent,
  type DomainEvent,
  type EventDeps,
} from '@kizuna/kernel';
import type { UserTx } from '@kizuna/kernel/db';
import { changeSchedule, type ScheduleEntry } from '../domain/schedule.js';
import {
  validateDailyGoal,
  validateDayStartHour,
  validateDesiredRetention,
  validateNewPerDayMax,
  validateTimezone,
  validateTrack,
} from '../domain/settings.js';
import { scheduleHistoryRepo } from '../infra/schedule-history-repo.js';
import { userProfileRepo, type UserProfile } from '../infra/user-profile-repo.js';
import {
  userSettingsRepo,
  type SettingsRecord,
  type SettingsRecordPatch,
} from '../infra/user-settings-repo.js';

/** The body of `PATCH /v1/me/settings`: every field optional. */
export interface SettingsPatch {
  readonly dailyGoal?: unknown;
  readonly desiredRetention?: unknown;
  readonly newPerDayMax?: unknown;
  readonly track?: unknown;
  readonly reminders?: Readonly<Record<string, unknown>>;
  readonly ui?: Readonly<Record<string, unknown>>;
  readonly timezone?: unknown;
  readonly dayStartHour?: unknown;
  /** Only `true` is valid; it records `onboarded_at` once (W06-8). */
  readonly completeOnboarding?: unknown;
}

export interface UpdateSettingsResult {
  readonly user: UserProfile;
  readonly settings: SettingsRecord;
  /** The schedule entry that has not taken effect yet, or null. */
  readonly pendingSchedule: ScheduleEntry | null;
  /** `SettingsChanged`, present only when something changed. Write it to the outbox. */
  readonly event: DomainEvent<'SettingsChanged', SettingsChangedPayload> | undefined;
}

/** Payload of `SettingsChanged` (schema in @kizuna/contracts, schemaVersion 1). */
export interface SettingsChangedPayload {
  readonly userId: string;
  readonly changed: readonly string[];
}

/** Before the first change the user's schedule is one entry that covers every earlier instant. */
const EPOCH = new Date(0);

const same = (a: unknown, b: unknown): boolean =>
  JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (value !== null && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))
        .map(([k, v]) => [k, sorted(v)]),
    );
  return value;
}

/**
 * Applies a partial settings change for the transaction's user (W06-5 AC3, AC4), on the caller's
 * transaction. Each value goes through its W06-2 validator (a `ValidationError` naming the field).
 * Values equal to the stored ones change nothing, so repeating a PATCH leaves the same rows and
 * writes no event (Q2b). A timezone or day-start change records the new value on the user and
 * appends to the schedule history, effective from the end of the current learning day (a second
 * change in the same day replaces the pending entry, W06-2 Q8). The caller writes `result.event`
 * to the outbox in the same transaction (see `updateSettingsAndEmit`).
 */
export async function updateSettings(
  tx: UserTx,
  deps: EventDeps,
  patch: SettingsPatch,
): Promise<UpdateSettingsResult> {
  const next: { -readonly [K in keyof SettingsRecordPatch]: SettingsRecordPatch[K] } = {};
  const changed: string[] = [];

  // Validate everything first so a bad field changes nothing.
  const dailyGoal = patch.dailyGoal !== undefined ? validateDailyGoal(patch.dailyGoal) : undefined;
  const desiredRetention =
    patch.desiredRetention !== undefined
      ? validateDesiredRetention(patch.desiredRetention)
      : undefined;
  const newPerDayMax =
    patch.newPerDayMax !== undefined ? validateNewPerDayMax(patch.newPerDayMax) : undefined;
  const track = patch.track !== undefined ? validateTrack(patch.track) : undefined;
  const timezone = patch.timezone !== undefined ? validateTimezone(patch.timezone) : undefined;
  const dayStartHour =
    patch.dayStartHour !== undefined ? validateDayStartHour(patch.dayStartHour) : undefined;

  if (patch.completeOnboarding !== undefined && patch.completeOnboarding !== true)
    throw new ValidationError('completeOnboarding can only be true.', {
      details: { field: 'completeOnboarding' },
    });

  const [profile, current] = [await userProfileRepo.get(tx), await userSettingsRepo.getRecord(tx)];
  if (!profile || !current) throw new NotFoundError('No account found for this session.');
  const now = deps.clock.now();

  const setIfChanged = <K extends 'dailyGoal' | 'desiredRetention' | 'newPerDayMax' | 'track'>(
    key: K,
    value: SettingsRecord[K] | undefined,
  ) => {
    if (value === undefined || value === current[key]) return;
    (next as Record<string, unknown>)[key] = value;
    changed.push(key);
  };
  setIfChanged('dailyGoal', dailyGoal);
  setIfChanged('desiredRetention', desiredRetention);
  setIfChanged('newPerDayMax', newPerDayMax);
  setIfChanged('track', track);
  for (const key of ['reminders', 'ui'] as const) {
    const given = patch[key];
    if (given === undefined) continue;
    const merged = { ...current[key], ...given };
    if (same(merged, current[key])) continue;
    next[key] = merged;
    changed.push(key);
  }
  await userSettingsRepo.update(tx, next, now);
  let onboardedAt = current.onboardedAt;
  if (patch.completeOnboarding === true && onboardedAt === null) {
    if (await userSettingsRepo.markOnboarded(tx, now)) {
      onboardedAt = now;
      changed.push('onboardedAt');
    }
  }

  const newTimezone = timezone ?? profile.timezone;
  const newDayStart = dayStartHour ?? profile.dayStartHour;
  let user = profile;
  if (newTimezone !== profile.timezone || newDayStart !== profile.dayStartHour) {
    const stored = await scheduleHistoryRepo.list(tx);
    const base = stored.length
      ? stored
      : [{ effectiveFrom: EPOCH, timezone: profile.timezone, dayStartHour: profile.dayStartHour }];
    const updated = changeSchedule(base, { timezone: newTimezone, dayStartHour: newDayStart }, now);
    if (stored.length === 0) await scheduleHistoryRepo.upsert(tx, base[0]!, now);
    await scheduleHistoryRepo.upsert(tx, updated[updated.length - 1]!, now);
    await userProfileRepo.setSchedule(
      tx,
      { timezone: newTimezone, dayStartHour: newDayStart },
      now,
    );
    user = { ...profile, timezone: newTimezone, dayStartHour: newDayStart };
    if (newTimezone !== profile.timezone) changed.push('timezone');
    if (newDayStart !== profile.dayStartHour) changed.push('dayStartHour');
  }

  const history = await scheduleHistoryRepo.list(tx);
  const last = history[history.length - 1];
  const pendingSchedule = last && last.effectiveFrom.getTime() > now.getTime() ? last : null;

  const event =
    changed.length > 0
      ? createEvent(deps, 'SettingsChanged', {
          userId: profile.id,
          changed,
        } satisfies SettingsChangedPayload)
      : undefined;
  return { user, settings: { ...current, ...next, onboardedAt }, pendingSchedule, event };
}
