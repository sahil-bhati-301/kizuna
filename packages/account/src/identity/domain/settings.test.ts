import fc from 'fast-check';
import { ValidationError } from '@kizuna/kernel';
import { describe, expect, it } from 'vitest';
import {
  defaultSettings,
  validateDailyGoal,
  validateDayStartHour,
  validateDesiredRetention,
  validateNewPerDayMax,
  validateTimezone,
  validateTrack,
  type SettingsField,
} from './settings.js';

// W06-2 AC5, Q3a. Spec: account.md §7.5 (identity schema), §7.2 (daily goal).
// Each rejection is a kernel ValidationError with details.field naming the field.

function expectRejected(call: () => unknown, field: SettingsField): void {
  let caught: unknown;
  try {
    call();
  } catch (e) {
    caught = e;
  }
  expect(caught).toBeInstanceOf(ValidationError);
  expect((caught as ValidationError).details?.field).toBe(field);
}

describe('validateTimezone (Q3a: IANA names only)', () => {
  it.each(['UTC', 'Asia/Tokyo', 'America/New_York', 'Europe/London', 'Asia/Kathmandu'])(
    'accepts %s',
    (tz) => expect(validateTimezone(tz)).toBe(tz),
  );
  it.each([
    'Mars/Olympus',
    'Asia/Atlantis',
    '+09:00',
    '-05:00',
    'UTC+9',
    'GMT+09:00',
    '',
    42,
    null,
  ])('rejects %s', (tz) => expectRejected(() => validateTimezone(tz), 'timezone'));
});

describe('validateDayStartHour (Q3a: integer 0-12)', () => {
  it('accepts every integer 0 to 12', () => {
    for (let h = 0; h <= 12; h++) expect(validateDayStartHour(h)).toBe(h);
  });
  it.each([-1, 13, 23, 4.5, Number.NaN, Number.POSITIVE_INFINITY, '4', null])('rejects %s', (h) =>
    expectRejected(() => validateDayStartHour(h), 'dayStartHour'),
  );
  it('rejects every integer outside 0-12 (property)', () => {
    fc.assert(
      fc.property(
        fc.integer().filter((n) => n < 0 || n > 12),
        (h) => expectRejected(() => validateDayStartHour(h), 'dayStartHour'),
      ),
    );
  });
});

describe('validateDailyGoal: 5, 10, 20 minutes or clear all due', () => {
  it.each([5, 10, 20, 'clear-all-due'] as const)('accepts %s', (g) =>
    expect(validateDailyGoal(g)).toBe(g),
  );
  it.each([0, 1, 15, 30, -5, 10.5, '10', 'clear_all_due', null])('rejects %s', (g) =>
    expectRejected(() => validateDailyGoal(g), 'dailyGoal'),
  );
});

describe('validateDesiredRetention: [0.80, 0.95] (Q5a)', () => {
  it.each([0.8, 0.9, 0.95])('accepts %s', (r) => expect(validateDesiredRetention(r)).toBe(r));
  it.each([0.7999, 0.9501, 0.7, 0.97, 0, 1, -0.9, Number.NaN, '0.9', null])('rejects %s', (r) =>
    expectRejected(() => validateDesiredRetention(r), 'desiredRetention'),
  );
  it('accepts exactly the closed interval (property)', () => {
    fc.assert(
      fc.property(fc.double({ min: -2, max: 2, noNaN: true }), (r) => {
        if (r >= 0.8 && r <= 0.95) expect(validateDesiredRetention(r)).toBe(r);
        else expectRejected(() => validateDesiredRetention(r), 'desiredRetention');
      }),
    );
  });
});

describe('validateNewPerDayMax: integer 0-50', () => {
  it.each([0, 5, 50])('accepts %s', (n) => expect(validateNewPerDayMax(n)).toBe(n));
  it.each([-1, 51, 2.5, Number.NaN, '5', null])('rejects %s', (n) =>
    expectRejected(() => validateNewPerDayMax(n), 'newPerDayMax'),
  );
  it('accepts exactly the integers 0-50 (property)', () => {
    fc.assert(
      fc.property(fc.integer({ min: -1000, max: 1000 }), (n) => {
        if (n >= 0 && n <= 50) expect(validateNewPerDayMax(n)).toBe(n);
        else expectRejected(() => validateNewPerDayMax(n), 'newPerDayMax');
      }),
    );
  });
});

describe('validateTrack: default, jlpt, kyoiku', () => {
  it.each(['default', 'jlpt', 'kyoiku'] as const)('accepts %s', (t) =>
    expect(validateTrack(t)).toBe(t),
  );
  it.each(['JLPT', 'n5', '', 'custom', null])('rejects %s', (t) =>
    expectRejected(() => validateTrack(t), 'track'),
  );
});

describe('defaultSettings (AC5, ADR-0002)', () => {
  it('uses the caller timezone and the documented defaults', () => {
    expect(defaultSettings('Asia/Tokyo')).toEqual({
      timezone: 'Asia/Tokyo',
      dayStartHour: 4,
      dailyGoal: 10,
      desiredRetention: 0.9,
      newPerDayMax: 5,
      track: 'default',
    });
  });
  it('rejects an invalid caller timezone', () => {
    expectRejected(() => defaultSettings('+09:00'), 'timezone');
  });
});
