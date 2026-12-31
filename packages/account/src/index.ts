export {
  learningDayOf,
  learningDayBounds,
  nthLearningDayStart,
} from './identity/domain/learning-day.js';
export type { LocalDate, LearningDayBounds } from './identity/domain/learning-day.js';
export { changeSchedule } from './identity/domain/schedule.js';
export type { Schedule, ScheduleEntry, ScheduleChange } from './identity/domain/schedule.js';
export {
  DAILY_GOALS,
  TRACKS,
  DEFAULT_DAY_START_HOUR,
  DEFAULT_DAILY_GOAL,
  DEFAULT_DESIRED_RETENTION,
  DEFAULT_NEW_PER_DAY_MAX,
  DEFAULT_TRACK,
  defaultSettings,
  validateTimezone,
  validateDayStartHour,
  validateDailyGoal,
  validateDesiredRetention,
  validateNewPerDayMax,
  validateTrack,
} from './identity/domain/settings.js';
export type { DailyGoal, Track, Settings, SettingsField } from './identity/domain/settings.js';
// W06-1: sign-up and the user_settings repository (server only: they take a `UserTx`).
export { registerUser, signUpTimezone } from './identity/app/register-user.js';
export type { SignUpMethod, UserRegisteredPayload } from './identity/app/register-user.js';
export { userSettingsRepo } from './identity/infra/user-settings-repo.js';
export type { StoredSettings } from './identity/infra/user-settings-repo.js';
// W06-5: GET /v1/me and PATCH /v1/me/settings (server only: they take a `UserTx`).
export { getMe } from './identity/app/get-me.js';
export type { Me } from './identity/app/get-me.js';
export { updateSettings } from './identity/app/update-settings.js';
export type {
  SettingsPatch,
  SettingsChangedPayload,
  UpdateSettingsResult,
} from './identity/app/update-settings.js';
export { userProfileRepo } from './identity/infra/user-profile-repo.js';
export type { UserProfile } from './identity/infra/user-profile-repo.js';
export { scheduleHistoryRepo } from './identity/infra/schedule-history-repo.js';
export type { SettingsRecord } from './identity/infra/user-settings-repo.js';
// W08-3: what planning a session needs (server only: takes a `UserTx`).
export { getStudySettings } from './identity/app/get-study-settings.js';
export type { StudySettings } from './identity/app/get-study-settings.js';
