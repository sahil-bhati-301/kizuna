import fc from 'fast-check';
import { ValidationError } from '@kizuna/kernel';
import { describe, expect, it } from 'vitest';
import { learningDayBounds, learningDayOf, type LocalDate } from './learning-day.js';
import { changeSchedule, type Schedule } from './schedule.js';

// Review follow-ups to W06-2: the `skipped` flag on bounds (Q6a), schedule ordering, and a
// second change in the same learning day (Q8, provisional).

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const EPOCH = new Date('1970-01-01T00:00:00.000Z');
const at = (s: string) => new Date(s);
const single = (timezone: string, dayStartHour: number): Schedule => [
  { effectiveFrom: EPOCH, timezone, dayStartHour },
];
function addDays(date: LocalDate, days: number): LocalDate {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}
function expectField(call: () => unknown, field: string): void {
  let caught: unknown;
  try {
    call();
  } catch (e) {
    caught = e;
  }
  expect(caught).toBeInstanceOf(ValidationError);
  expect((caught as ValidationError).details?.field).toBe(field);
}

describe('skipped learning days (Q6a)', () => {
  const kiritimati = changeSchedule(
    single('Pacific/Honolulu', 4),
    { timezone: 'Pacific/Kiritimati', dayStartHour: 4 },
    at('2026-03-10T00:00:00.000Z'),
  );

  it('flags the jumped-over date as skipped, with zero length at the change point', () => {
    expect(learningDayBounds('2026-03-10', kiritimati)).toEqual({
      start: at('2026-03-10T14:00:00.000Z'),
      end: at('2026-03-10T14:00:00.000Z'),
      closesAt: at('2026-03-10T20:00:00.000Z'),
      skipped: true,
    });
  });

  it('does not flag the days either side', () => {
    expect(learningDayBounds('2026-03-09', kiritimati).skipped).toBe(false);
    expect(learningDayBounds('2026-03-11', kiritimati).skipped).toBe(false);
  });

  it('no instant maps to a skipped date', () => {
    const before = learningDayOf(at('2026-03-10T13:59:59.999Z'), kiritimati);
    const after = learningDayOf(at('2026-03-10T14:00:00.000Z'), kiritimati);
    expect([before, after]).toEqual(['2026-03-09', '2026-03-11']);
  });

  it('skipped is true exactly when a day has zero length (property)', () => {
    const zones = fc.constantFrom(
      'UTC',
      'Asia/Tokyo',
      'America/New_York',
      'Pacific/Auckland',
      'Pacific/Honolulu',
      'Pacific/Kiritimati',
    );
    fc.assert(
      fc.property(
        zones,
        fc.integer({ min: 0, max: 12 }),
        zones,
        fc.integer({ min: 0, max: 12 }),
        fc.date({
          min: at('2000-01-01T00:00:00.000Z'),
          max: at('2100-01-01T00:00:00.000Z'),
          noInvalidDate: true,
        }),
        fc.integer({ min: -3, max: 3 }),
        (tz1, h1, tz2, h2, t, k) => {
          const s = changeSchedule(single(tz1, h1), { timezone: tz2, dayStartHour: h2 }, t);
          const b = learningDayBounds(addDays(learningDayOf(t, single(tz1, h1)), k), s);
          expect(b.skipped).toBe(b.end.getTime() === b.start.getTime());
          if (!b.skipped) expect(b.end.getTime()).toBeGreaterThan(b.start.getTime());
        },
      ),
    );
  });

  it('a single-entry schedule never skips (property)', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('UTC', 'Europe/London', 'America/Sao_Paulo', 'Australia/Sydney'),
        fc.integer({ min: 0, max: 12 }),
        fc.date({
          min: at('2000-01-01T00:00:00.000Z'),
          max: at('2100-01-01T00:00:00.000Z'),
          noInvalidDate: true,
        }),
        (tz, h, t) => {
          const s = single(tz, h);
          expect(learningDayBounds(learningDayOf(t, s), s).skipped).toBe(false);
        },
      ),
    );
  });
});

describe('schedule shape', () => {
  const tokyo = { timezone: 'Asia/Tokyo', dayStartHour: 4 };
  const unordered: Schedule = [
    { effectiveFrom: at('2026-03-10T00:00:00.000Z'), ...tokyo },
    { effectiveFrom: at('2026-03-01T00:00:00.000Z'), timezone: 'UTC', dayStartHour: 4 },
  ];
  const duplicate: Schedule = [
    { effectiveFrom: at('2026-03-10T00:00:00.000Z'), ...tokyo },
    { effectiveFrom: at('2026-03-10T00:00:00.000Z'), timezone: 'UTC', dayStartHour: 4 },
  ];
  const invalidDate: Schedule = [{ effectiveFrom: new Date(Number.NaN), ...tokyo }];
  const instant = at('2026-03-20T00:00:00.000Z');

  it.each([
    ['empty', [] as Schedule],
    ['out of order', unordered],
    ['two entries at the same instant', duplicate],
    ['an invalid effectiveFrom', invalidDate],
  ])('rejects a schedule that is %s, naming the schedule field', (_name, schedule) => {
    expectField(() => learningDayOf(instant, schedule), 'schedule');
    expectField(() => learningDayBounds('2026-03-20', schedule), 'schedule');
    expectField(() => changeSchedule(schedule, tokyo, instant), 'schedule');
  });

  it('rejects a malformed local date, naming the localDate field', () => {
    for (const d of ['2026-3-1', '2026-02-30', 'tomorrow']) {
      expectField(() => learningDayBounds(d, single('UTC', 4)), 'localDate');
    }
  });
});

describe('a second change in the same learning day (Q8, provisional)', () => {
  it('replaces the pending entry, which has not taken effect yet', () => {
    const once = changeSchedule(
      single('UTC', 4),
      { timezone: 'Asia/Tokyo', dayStartHour: 4 },
      at('2026-03-10T12:00:00.000Z'),
    );
    const twice = changeSchedule(
      once,
      { timezone: 'Europe/London', dayStartHour: 6 },
      at('2026-03-10T20:00:00.000Z'),
    );
    expect(twice).toEqual([
      once[0],
      { effectiveFrom: at('2026-03-11T04:00:00.000Z'), timezone: 'Europe/London', dayStartHour: 6 },
    ]);
  });

  it('appends once the pending entry is in force', () => {
    const once = changeSchedule(
      single('UTC', 4),
      { timezone: 'UTC', dayStartHour: 0 },
      at('2026-03-10T12:00:00.000Z'),
    );
    const twice = changeSchedule(
      once,
      { timezone: 'UTC', dayStartHour: 4 },
      at('2026-03-11T05:00:00.000Z'),
    );
    expect(twice).toHaveLength(3);
    expect(twice[2]?.effectiveFrom).toEqual(at('2026-03-12T00:00:00.000Z'));
  });

  it('rejects a change dated before the pending entry was made (out of order), naming at', () => {
    const once = changeSchedule(
      single('UTC', 4),
      { timezone: 'UTC', dayStartHour: 0 },
      at('2026-03-10T12:00:00.000Z'),
    );
    expectField(
      () =>
        changeSchedule(once, { timezone: 'UTC', dayStartHour: 4 }, at('2026-03-08T12:00:00.000Z')),
      'at',
    );
  });

  it('never yields an unordered schedule for a run of changes (property)', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            gap: fc.integer({ min: 0, max: 3 * DAY }),
            timezone: fc.constantFrom(
              'UTC',
              'Asia/Tokyo',
              'America/New_York',
              'Pacific/Kiritimati',
            ),
            dayStartHour: fc.integer({ min: 0, max: 12 }),
          }),
          { minLength: 1, maxLength: 6 },
        ),
        (steps) => {
          let s = single('Pacific/Honolulu', 4);
          let t = at('2026-01-01T00:00:00.000Z').getTime();
          for (const { gap, timezone, dayStartHour } of steps) {
            t += gap;
            s = changeSchedule(s, { timezone, dayStartHour }, new Date(t));
          }
          for (let i = 1; i < s.length; i++) {
            expect(s[i]!.effectiveFrom.getTime()).toBeGreaterThan(
              s[i - 1]!.effectiveFrom.getTime(),
            );
          }
          expect(learningDayOf(new Date(t), s)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        },
      ),
    );
  }, 30_000);
});
