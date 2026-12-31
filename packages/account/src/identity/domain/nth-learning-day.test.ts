import { describe, expect, it } from 'vitest';
import { nthLearningDayStart } from './learning-day.js';

const entry = (effectiveFrom: string, timezone: string, dayStartHour = 4) => ({
  effectiveFrom: new Date(effectiveFrom),
  timezone,
  dayStartHour,
});
const utc = [entry('1970-01-01T00:00:00Z', 'UTC')];
const start = (from: string, n: number, schedule = utc) =>
  nthLearningDayStart(new Date(from), n, schedule).toISOString();

describe('nthLearningDayStart (W08-3)', () => {
  it('0 is the day that holds the instant, which begins at the day-start hour', () => {
    expect(start('2026-12-31T04:00:00Z', 0)).toBe('2026-12-31T04:00:00.000Z');
    expect(start('2026-12-31T03:59:59Z', 0)).toBe('2026-12-30T04:00:00.000Z');
  });

  it('counts learning days, not 24-hour steps', () => {
    expect(start('2026-12-31T23:00:00Z', 1)).toBe('2027-01-01T04:00:00.000Z');
    expect(start('2026-12-31T03:00:00Z', 1)).toBe('2026-12-31T04:00:00.000Z');
    expect(start('2026-12-31T23:00:00Z', 2)).toBe('2027-01-02T04:00:00.000Z');
  });

  it('follows summer time: the night of 28 March 2027 in Lisbon is an hour shorter', () => {
    const lisbon = [entry('1970-01-01T00:00:00Z', 'Europe/Lisbon')];
    expect(start('2027-03-27T12:00:00Z', 0, lisbon)).toBe('2027-03-27T04:00:00.000Z');
    expect(start('2027-03-27T12:00:00Z', 1, lisbon)).toBe('2027-03-28T03:00:00.000Z');
  });

  it('goes on in the new zone after a change, and never stands still', () => {
    // The change takes effect at the end of the learning day of 30 December (UTC).
    const moved = [...utc, entry('2026-12-31T04:00:00Z', 'Pacific/Kiritimati')];
    const starts = [0, 1, 2, 3].map((n) => start('2026-12-30T12:00:00Z', n, moved));
    expect(starts[0]).toBe('2026-12-30T04:00:00.000Z');
    expect(starts[1]).toBe('2026-12-31T04:00:00.000Z');
    expect(starts.slice(2).every((s) => s.endsWith('T14:00:00.000Z'))).toBe(true);
    expect([...new Set(starts)].sort()).toEqual(starts);
  });
});
