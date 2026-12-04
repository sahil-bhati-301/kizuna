export { learningDayOf, learningDayBounds } from './identity/domain/learning-day.js';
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
