/* eslint-disable @typescript-eslint/no-unused-vars -- stubs until the W06-2 implementation lands */
export type DailyGoal = 5 | 10 | 20 | 'clear-all-due';
export type Track = 'default' | 'jlpt' | 'kyoiku';
export type SettingsField =
  'timezone' | 'dayStartHour' | 'dailyGoal' | 'desiredRetention' | 'newPerDayMax' | 'track';

export interface Settings {
  readonly timezone: string;
  readonly dayStartHour: number;
  readonly dailyGoal: DailyGoal;
  readonly desiredRetention: number;
  readonly newPerDayMax: number;
  readonly track: Track;
}

export const DAILY_GOALS: readonly DailyGoal[] = [5, 10, 20, 'clear-all-due'];
export const TRACKS: readonly Track[] = ['default', 'jlpt', 'kyoiku'];
export const DEFAULT_DAY_START_HOUR = 4;
export const DEFAULT_DAILY_GOAL: DailyGoal = 10;
export const DEFAULT_DESIRED_RETENTION = 0.9;
export const DEFAULT_NEW_PER_DAY_MAX = 5;
export const DEFAULT_TRACK: Track = 'default';

// Every validator returns its input typed, or throws a kernel ValidationError whose
// `details.field` names the SettingsField (W06-2 AC5).
export function validateTimezone(_value: unknown): string {
  throw new Error('not implemented');
}
export function validateDayStartHour(_value: unknown): number {
  throw new Error('not implemented');
}
export function validateDailyGoal(_value: unknown): DailyGoal {
  throw new Error('not implemented');
}
export function validateDesiredRetention(_value: unknown): number {
  throw new Error('not implemented');
}
export function validateNewPerDayMax(_value: unknown): number {
  throw new Error('not implemented');
}
export function validateTrack(_value: unknown): Track {
  throw new Error('not implemented');
}

/** Defaults with the caller's timezone (validated). */
export function defaultSettings(_timezone: string): Settings {
  throw new Error('not implemented');
}
