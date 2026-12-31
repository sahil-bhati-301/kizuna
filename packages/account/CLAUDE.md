# account: rules for Claude

Identity, engagement and billing (arch §2.2), shipped as one package with a sub-folder per area. Spec digest: docs/specs/account.md. May depend on `kernel` only (runtime; `drizzle-orm` and `@types/pg` are dev-only). v1 so far has `identity` (W06-2); engagement (W14) and billing come later.

## Public API (import from `@kizuna/account` only; `src/index.ts` is the single entry)
- Learning day: `LocalDate` (`YYYY-MM-DD`), `LearningDayBounds` (`start`, `end`, `closesAt = end + 6 h`, `skipped`), `learningDayOf(instant, schedule)`, `learningDayBounds(localDate, schedule)`, `nthLearningDayStart(from, n, schedule)` (0 is the day that holds `from`; skipped dates do not count).
- Schedule: `ScheduleEntry` (`effectiveFrom`, `timezone`, `dayStartHour`), `Schedule` (append-only, strictly ordered by `effectiveFrom`, oldest first; an empty or unordered schedule is a `ValidationError` with field `schedule`), `ScheduleChange`, `changeSchedule(schedule, change, at)`.
- Settings: `Settings`, `SettingsField`, `DailyGoal`, `Track`, `DAILY_GOALS`, `TRACKS`, the `DEFAULT_*` values, `defaultSettings(tz)` and one `validate*` per field. Each rejection is a kernel `ValidationError` with `details.field`.
- Sign-up (W06-1, server only: takes a `UserTx` from `@kizuna/kernel/db`): `registerUser(tx, { newId, clock }, { userId, method })` writes the new user's settings (W06-2 defaults) and a `UserRegistered` event (`{ userId, method: 'magic_link' | 'google' }`) on the caller's transaction, which already holds the `identity.user` row and has `app.user_id` = the new user. `signUpTimezone(value)`: a valid IANA zone, else `UTC` (Q4a). Types `SignUpMethod`, `UserRegisteredPayload`.
- Repository: `userSettingsRepo.create(tx, settings)` (no RETURNING: `kizuna_auth` may insert, not read) and `get(tx)`, both for the transaction's user (`app.user_id`). `StoredSettings`. Both are in the isolation registry (`identity.user_settings.*`).

- Settings endpoints (W06-5, server only, take a `UserTx`): `getMe(tx)`, `updateSettings(tx, { newId, clock }, patch)` (validates with the W06-2 validators, merges `reminders` and `ui` key by key, writes nothing and returns no `event` when nothing differs, else returns a `SettingsChanged` event for the caller to `emit`; a timezone or day-start change appends to the schedule history through `changeSchedule`, replacing a pending entry, and records the latest values on the user). Repositories: `userSettingsRepo.getRecord/update`, `userProfileRepo.get/setSchedule` (over the `identity.user_profile` view), `scheduleHistoryRepo.list/upsert`. All in the isolation registry.
- Study settings (W08-3, server only): `getStudySettings(tx)` returns retention, daily goal, daily limit of new items and `learningDay(from, n)` under the user's schedule history.

## Layout
- `src/identity/domain/`: pure code. `zone.ts` (Intl time zone maths, not exported), `learning-day.ts`, `schedule-entry.ts` (types), `schedule.ts`, `settings.ts`. Goldens in `__golden__/` are hand-computed: never regenerate them from the code.
- `src/identity/app/register-user.ts`, `src/identity/infra/user-settings-repo.ts` (W06-1); W06-5 adds the settings endpoints.
- `src/identity/schema/tables.ts`: Drizzle source of the identity schema (`user`, `session`, `account`, `verification`, `user_settings`), read only by drizzle-kit (`drizzle.config.ts`). Migration `0008_identity_schema.sql` adds the `kizuna_auth` role, grants and RLS by hand. Better Auth owns the first four (apps/server/CLAUDE.md, Auth). `user_settings.user_id` references `user` (ON DELETE CASCADE). `daily_goal_minutes` is text (`5`, `10`, `20`, `clear-all-due`); check constraints mirror the W06-2 ranges.
- Areas may call each other directly (account.md §2.2); other modules use `src/index.ts`.

## Decisions (W06-2)
- Schedule history (Q1a): a timezone or day-start change appends an entry effective at the end of the learning day it was made in. Old days are recomputed with the zone in force then; closed days never move.
- DST (Q2a): a day starts at the first instant whose wall time is ≥ `day_start_hour:00` on that date.
- Allowed values (Q3a, Q5a): IANA names only (each segment starts with a capital letter; `+09:00` rejected), `day_start_hour` integer 0–12, retention 0.80–0.95 (same as memory), new per day 0–50, goal 5/10/20/`clear-all-due`, track `default`/`jlpt`/`kyoiku`.
- After a change (Q4a, Q6a): the next day runs from the old boundary to where that date ends in the new zone (short east, long west). If that end is at or before the old boundary, it ends at the first new-zone boundary after it and the dates between are skipped. `learningDayBounds` returns a skipped date with `skipped: true` and zero length (`start = end` = the change point); no instant maps to it. For W14: `skipped` is true exactly when a day has zero length, and a single-entry schedule never skips; W14 decides how a skipped date counts for streaks.
- A second change in the same learning day replaces the pending entry, which never took effect (Q8, provisional until the owner answers). A change dated before the pending one is rejected (field `at`).
- Before the first entry (Q7a): the first entry applies.
- Time zone maths uses `Intl.DateTimeFormat` only (Node 22 bundled tzdata); no library.

## Rules
- `domain/` imports only its own folder and `@kizuna/kernel`: no I/O, no `Date.now()`, no `Math.random()`, no `new Date()` without arguments (ESLint and dependency-cruiser enforce it; `src/boundaries.test.ts` and test/boundaries check the rules).
- Never mutate an input schedule; return new arrays.

## How to test
- `pnpm verify:affected` from the repo root. Tests are `src/**/*.test.ts` (Vitest, fast-check for properties).

## Schedule history and the profile view (W06-5, migration 0009)
- `identity.user_schedule_history(user_id, effective_from, timezone, day_start_hour)`: user-owned, RLS, PK (user_id, effective_from). Before a user's first change there are no rows; the first change seeds a baseline row (epoch, the old values) so the schedule is never empty (Q7a).
- `identity.user_profile` view: only the row of `app.user_id` (email, name, locale, timezone, day start); `kizuna_app` may SELECT it and UPDATE timezone, day_start_hour, updated_at, and still has nothing on `identity.user` itself. `identity.user` holds the learner's latest chosen zone; the history decides which zone a past day used.

## Onboarding flag (W06-8, migration 0010)
- `identity.user_settings.onboarded_at` (nullable) replaces the old `ui.onboarded` key (backfilled and removed by the migration). `updateSettings` takes `completeOnboarding: true` only (anything else is a `ValidationError` on that field); `userSettingsRepo.markOnboarded(tx, now)` sets it only while null, and only a first set adds `onboardedAt` to `changed`. `SettingsRecord.onboardedAt` feeds `onboarded` on `GET /v1/me` and the PATCH answer.
