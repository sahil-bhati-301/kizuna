import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import golden from './__golden__/learning-day.json' with { type: 'json' };
import { learningDayBounds, learningDayOf, type LocalDate } from './learning-day.js';
import type { Schedule } from './schedule.js';

// W06-2 AC2 (golden) and AC3 (properties). Spec: account.md §2.2, §7.2, §7.5.
// Q2a: a day starts at the first instant whose local wall time is >= dayStartHour:00 on that
// date (a skipped hour moves the start later; a repeated hour uses the first occurrence).
// closesAt = end + 6 h. Expected values in __golden__/learning-day.json are hand-computed.

const HOUR = 3_600_000;
const EPOCH = new Date('1970-01-01T00:00:00.000Z');

/** A schedule with one entry; the first entry governs every earlier instant. */
function single(timezone: string, dayStartHour: number): Schedule {
  return [{ effectiveFrom: EPOCH, timezone, dayStartHour }];
}

/** Calendar arithmetic on YYYY-MM-DD, independent of any zone. */
function addDays(date: LocalDate, days: number): LocalDate {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Fixed IANA list for properties: DST north and south, half- and quarter-hour offsets,
 *  midnight DST (Sao Paulo to 2019). Spread is under 24 h (Honolulu -10 to Auckland +13). */
const ZONES = [
  'UTC',
  'Asia/Tokyo',
  'America/New_York',
  'Europe/London',
  'Europe/Berlin',
  'America/Los_Angeles',
  'America/Sao_Paulo',
  'America/St_Johns',
  'Australia/Sydney',
  'Pacific/Auckland',
  'Pacific/Honolulu',
  'Asia/Kolkata',
  'Asia/Kathmandu',
] as const;

const zoneArb = fc.constantFrom(...ZONES);
const hourArb = fc.integer({ min: 0, max: 12 });
const instantArb = fc.date({
  min: new Date('2000-01-01T00:00:00.000Z'),
  max: new Date('2100-01-01T00:00:00.000Z'),
  noInvalidDate: true,
});

const iso = (d: Date) => d.toISOString();

describe('learningDayBounds golden (AC2)', () => {
  it.each(golden.bounds)('$case', (g) => {
    const b = learningDayBounds(g.localDate, single(g.timezone, g.dayStartHour));
    expect({ start: iso(b.start), end: iso(b.end), closesAt: iso(b.closesAt) }).toEqual({
      start: g.start,
      end: g.end,
      closesAt: g.closesAt,
    });
  });
});

describe('learningDayOf golden (AC2)', () => {
  it.each(golden.dayOf)('$case', (g) => {
    expect(learningDayOf(new Date(g.instant), single(g.timezone, g.dayStartHour))).toBe(
      g.localDate,
    );
  });
});

describe('learning-day properties (AC3)', () => {
  it('returns a YYYY-MM-DD date and closesAt = end + 6 h', () => {
    fc.assert(
      fc.property(zoneArb, hourArb, instantArb, (tz, h, t) => {
        const s = single(tz, h);
        const d = learningDayOf(t, s);
        expect(d).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        const b = learningDayBounds(d, s);
        expect(b.closesAt.getTime()).toBe(b.end.getTime() + 6 * HOUR);
      }),
    );
  });

  it('bounds are contiguous: the end of one day is the start of the next', () => {
    fc.assert(
      fc.property(zoneArb, hourArb, instantArb, (tz, h, t) => {
        const s = single(tz, h);
        const d = learningDayOf(t, s);
        expect(learningDayBounds(addDays(d, 1), s).start.getTime()).toBe(
          learningDayBounds(d, s).end.getTime(),
        );
        expect(learningDayBounds(addDays(d, -1), s).end.getTime()).toBe(
          learningDayBounds(d, s).start.getTime(),
        );
      }),
    );
  });

  it('every instant falls in exactly one day', () => {
    fc.assert(
      fc.property(zoneArb, hourArb, instantArb, (tz, h, t) => {
        const s = single(tz, h);
        const d = learningDayOf(t, s);
        const ms = t.getTime();
        const inside = (date: LocalDate) => {
          const b = learningDayBounds(date, s);
          return b.start.getTime() <= ms && ms < b.end.getTime();
        };
        expect(inside(d)).toBe(true);
        expect(inside(addDays(d, -1))).toBe(false);
        expect(inside(addDays(d, 1))).toBe(false);
      }),
    );
  });

  it('learningDayOf(start) = localDate and learningDayOf(end - 1 ms) = localDate', () => {
    fc.assert(
      fc.property(zoneArb, hourArb, instantArb, (tz, h, t) => {
        const s = single(tz, h);
        const d = learningDayOf(t, s);
        const b = learningDayBounds(d, s);
        expect(learningDayOf(b.start, s)).toBe(d);
        expect(learningDayOf(new Date(b.end.getTime() - 1), s)).toBe(d);
        expect(learningDayOf(b.end, s)).toBe(addDays(d, 1));
      }),
    );
  });

  it('days are 23 to 25 h long outside timezone changes', () => {
    fc.assert(
      fc.property(zoneArb, hourArb, instantArb, (tz, h, t) => {
        const s = single(tz, h);
        const b = learningDayBounds(learningDayOf(t, s), s);
        const length = b.end.getTime() - b.start.getTime();
        expect(length).toBeGreaterThanOrEqual(23 * HOUR);
        expect(length).toBeLessThanOrEqual(25 * HOUR);
      }),
    );
  });
});
