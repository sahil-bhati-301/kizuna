import { createEvent, type DomainEvent, type EventDeps } from '@kizuna/kernel';
import { appendToOutbox, type UserTx } from '@kizuna/kernel/db';
import { defaultSettings, validateTimezone } from '../domain/settings.js';
import { userSettingsRepo } from '../infra/user-settings-repo.js';

/** How a learner signed up; the `method` of `UserRegistered` (contracts). */
export type SignUpMethod = 'magic_link' | 'google';

/** Payload of `UserRegistered` (schema in @kizuna/contracts, schemaVersion 1). */
export interface UserRegisteredPayload {
  readonly userId: string;
  readonly method: SignUpMethod;
}

const FALLBACK_TIMEZONE = 'UTC';

/**
 * The timezone a new user starts with (W06-1 Q4a): the browser's IANA zone sent with the sign-in
 * request when it is valid, else UTC. Onboarding (W06-6) can change it.
 */
export function signUpTimezone(value: unknown): string {
  try {
    return validateTimezone(value);
  } catch {
    return FALLBACK_TIMEZONE;
  }
}

/**
 * The account half of sign-up (W06-1 AC3): the new user's settings with the W06-2 defaults and a
 * `UserRegistered` event in the outbox, on the caller's transaction. The caller has already
 * inserted identity.user in the same transaction, whose `app.user_id` is the new user, so the
 * three rows commit or roll back together.
 */
export async function registerUser(
  tx: UserTx,
  deps: EventDeps,
  input: { readonly userId: string; readonly method: SignUpMethod },
): Promise<DomainEvent<'UserRegistered', UserRegisteredPayload>> {
  const { dailyGoal, desiredRetention, newPerDayMax, track } = defaultSettings(FALLBACK_TIMEZONE);
  await userSettingsRepo.create(tx, { dailyGoal, desiredRetention, newPerDayMax, track });
  const event = createEvent(deps, 'UserRegistered', {
    userId: input.userId,
    method: input.method,
  } satisfies UserRegisteredPayload);
  await appendToOutbox(tx, event);
  return event;
}
