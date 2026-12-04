import { ValidationError } from '@kizuna/kernel';
import { isKnownTimezone } from './zone.js';

// Profile and settings rules (W06-2 AC5; account.md §7.2, §7.5; Q3a, Q5a; ADR-0002).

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

const MIN_DAY_START_HOUR = 0;
const MAX_DAY_START_HOUR = 12;
// Same range as packages/memory (MIN_RETENTION, MAX_RETENTION), per Q5a.
const MIN_RETENTION = 0.8;
const MAX_RETENTION = 0.95;
const MAX_NEW_PER_DAY = 50;

/** IANA shape: segments start with a capital letter; no `+09:00`-style offsets (Q3a). */
const IANA_NAME = /^[A-Z][A-Za-z0-9_+-]*(\/[A-Z][A-Za-z0-9_+-]*)*$/;

function reject(field: SettingsField, message: string, value: unknown): never {
  throw new ValidationError(message, { details: { field, value } });
}

const isInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value);

// Every validator returns its input typed, or throws a kernel ValidationError whose
// `details.field` names the SettingsField (W06-2 AC5).
export function validateTimezone(value: unknown): string {
  if (typeof value !== 'string' || !IANA_NAME.test(value) || !isKnownTimezone(value)) {
    return reject('timezone', 'Timezone must be an IANA zone name such as Asia/Tokyo.', value);
  }
  return value;
}

export function validateDayStartHour(value: unknown): number {
  if (!isInteger(value) || value < MIN_DAY_START_HOUR || value > MAX_DAY_START_HOUR) {
    return reject('dayStartHour', 'Day start hour must be a whole hour from 0 to 12.', value);
  }
  return value;
}

export function validateDailyGoal(value: unknown): DailyGoal {
  if (!DAILY_GOALS.includes(value as DailyGoal)) {
    return reject('dailyGoal', 'Daily goal must be 5, 10 or 20 minutes, or clear-all-due.', value);
  }
  return value as DailyGoal;
}

export function validateDesiredRetention(value: unknown): number {
  if (typeof value !== 'number' || !(value >= MIN_RETENTION && value <= MAX_RETENTION)) {
    return reject('desiredRetention', 'Desired retention must be from 0.80 to 0.95.', value);
  }
  return value;
}

export function validateNewPerDayMax(value: unknown): number {
  if (!isInteger(value) || value < 0 || value > MAX_NEW_PER_DAY) {
    return reject('newPerDayMax', 'New items per day must be a whole number from 0 to 50.', value);
  }
  return value;
}

export function validateTrack(value: unknown): Track {
  if (!TRACKS.includes(value as Track)) {
    return reject('track', 'Track must be default, jlpt or kyoiku.', value);
  }
  return value as Track;
}

/** Defaults with the caller's timezone (validated). */
export function defaultSettings(timezone: string): Settings {
  return {
    timezone: validateTimezone(timezone),
    dayStartHour: DEFAULT_DAY_START_HOUR,
    dailyGoal: DEFAULT_DAILY_GOAL,
    desiredRetention: DEFAULT_DESIRED_RETENTION,
    newPerDayMax: DEFAULT_NEW_PER_DAY_MAX,
    track: DEFAULT_TRACK,
  };
}
