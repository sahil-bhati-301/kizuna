import fc from 'fast-check';
import { ValidationError } from '@kizuna/kernel';
import { describe, expect, it } from 'vitest';
import golden from './__golden__/learning-day.json' with { type: 'json' };
import { learningDayBounds, learningDayOf, type LocalDate } from './learning-day.js';
import { changeSchedule, type Schedule, type ScheduleChange } from './schedule.js';

// W06-2 AC4. Q1a: the schedule is an append-only history of (effectiveFrom, timezone,
// dayStartHour); a change made during learning day D takes effect at the end of D.
// Q4a: the next day runs from the old boundary to the end of that (next) local date in the
// new zone, so it may be short (east) or long (west). Q6a: if that end is at or before the old
// boundary, the day ends at the first new-zone boundary after it and the dates between are skipped.
// Q7a: the first entry applies to all earlier instants.
// Spec: account.md §7.2 (never reopens a closed day), §7.5 (days close 6 h after they end).

const HOUR = 3_600_000;
const EPOCH = new Date('1970-01-01T00:00:00.000Z');
const single = (timezone: string, dayStartHour: number): Schedule => [
  { effectiveFrom: EPOCH, timezone, dayStartHour },
];
function addDays(date: LocalDate, days: number): LocalDate {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}
// Same fixed list as learning-day.test.ts; spread under 24 h (Honolulu -10 to Auckland +13).
const zoneArb = fc.constantFrom(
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
);
const hourArb = fc.integer({ min: 0, max: 12 });
const instantArb = fc.date({
  min: new Date('2000-01-01T00:00:00.000Z'),
  max: new Date('2100-01-01T00:00:00.000Z'),
  noInvalidDate: true,
});
const DAY = 24 * HOUR;
const iso = (d: Date) => d.toISOString();
const at = (s: string) => new Date(s);

function last(s: Schedule) {
  const e = s[s.length - 1];
  if (e === undefined) throw new Error('empty schedule');
  return e;
}

describe('changeSchedule (AC4, Q1a)', () => {
  it('appends one entry effective at the end of the current learning day, without mutating', () => {
    const before = single('UTC', 4);
    const copy = structuredClone(before);
    const after = changeSchedule(
      before,
      { timezone: 'Asia/Tokyo', dayStartHour: 4 },
      at('2026-03-10T12:00:00.000Z'),
    );
    expect(before).toEqual(copy);
    expect(after).toHaveLength(2);
    expect(after[0]).toEqual(before[0]);
    expect(last(after)).toEqual({
      effectiveFrom: at('2026-03-11T04:00:00.000Z'),
      timezone: 'Asia/Tokyo',
      dayStartHour: 4,
    });
  });

  it('a change at the very start of a day takes effect at that day’s end', () => {
    const after = changeSchedule(
      single('UTC', 4),
      { timezone: 'UTC', dayStartHour: 0 },
      at('2026-03-10T04:00:00.000Z'),
    );
    expect(last(after).effectiveFrom).toEqual(at('2026-03-11T04:00:00.000Z'));
  });

  it.each([
    ['+09:00', 4, 'timezone'],
    ['Mars/Olympus', 4, 'timezone'],
    ['Asia/Tokyo', 13, 'dayStartHour'],
    ['Asia/Tokyo', -1, 'dayStartHour'],
    ['Asia/Tokyo', 4.5, 'dayStartHour'],
  ] as const)(
    'rejects %s / %s with a ValidationError naming %s',
    (timezone, dayStartHour, field) => {
      const call = () =>
        changeSchedule(
          single('UTC', 4),
          { timezone, dayStartHour },
          at('2026-03-10T12:00:00.000Z'),
        );
      expect(call).toThrow(ValidationError);
      try {
        call();
      } catch (e) {
        expect((e as ValidationError).details?.field).toBe(field);
      }
    },
  );
});

describe('instants before the first entry (Q7a)', () => {
  it('the first entry applies to all earlier instants', () => {
    const s: Schedule = [
      { effectiveFrom: at('2026-01-01T00:00:00.000Z'), timezone: 'Asia/Tokyo', dayStartHour: 4 },
    ];
    expect(learningDayOf(at('2020-06-15T00:00:00.000Z'), s)).toBe('2020-06-15');
    expect(learningDayOf(at('2020-06-14T18:59:59.999Z'), s)).toBe('2020-06-14');
    const b = learningDayBounds('2020-06-15', s);
    expect({ start: iso(b.start), end: iso(b.end), closesAt: iso(b.closesAt) }).toEqual({
      start: '2020-06-14T19:00:00.000Z',
      end: '2020-06-15T19:00:00.000Z',
      closesAt: '2020-06-16T01:00:00.000Z',
    });
  });
});

describe('schedule change golden (AC4, Q4a, Q6a)', () => {
  it.each(golden.changes)('$case', (g) => {
    const before = single(g.from.timezone, g.from.dayStartHour);
    const after = changeSchedule(before, g.to, at(g.at));
    expect(iso(last(after).effectiveFrom)).toBe(g.effectiveFrom);
    for (const day of g.days) {
      const b = learningDayBounds(day.localDate, after);
      expect({
        localDate: day.localDate,
        start: iso(b.start),
        end: iso(b.end),
        closesAt: iso(b.closesAt),
      }).toEqual(day);
    }
    for (const p of g.dayOf) {
      expect(learningDayOf(at(p.instant), after)).toBe(p.localDate);
    }
  });
});

// Any combination of zone and start hour, including moves that trigger Q6a (the next day would
// end at or before the old boundary, so it ends at the first new-zone boundary after it and the
// dates in between are skipped). Kiritimati (+14) with Honolulu (-10) gives a 24 h move east.
const changeZoneArb = fc.constantFrom(
  'UTC',
  'Asia/Tokyo',
  'America/New_York',
  'Europe/London',
  'Pacific/Auckland',
  'Pacific/Honolulu',
  'Pacific/Kiritimati',
  'America/St_Johns',
  'Asia/Kathmandu',
);
const changeArb = (from: ScheduleChange): fc.Arbitrary<ScheduleChange> =>
  fc.oneof(
    zoneArb.map((timezone) => ({ timezone, dayStartHour: from.dayStartHour })),
    hourArb.map((dayStartHour) => ({ timezone: from.timezone, dayStartHour })),
    fc.record({ timezone: changeZoneArb, dayStartHour: hourArb }),
  );

const scenarioArb = fc
  .record({ timezone: fc.oneof(zoneArb, changeZoneArb), dayStartHour: hourArb })
  .chain((from) =>
    fc.record({
      from: fc.constant(from),
      to: changeArb(from),
      at: instantArb,
      // Offsets in ms from the change time, up to 60 days either side.
      offset: fc.integer({ min: -60 * DAY, max: 60 * DAY }),
      back: fc.integer({ min: 1, max: 30 }),
    }),
  );

function setup(sc: { from: ScheduleChange; to: ScheduleChange; at: Date }) {
  const before = single(sc.from.timezone, sc.from.dayStartHour);
  const after = changeSchedule(before, sc.to, sc.at);
  const current = learningDayOf(sc.at, before);
  return { before, after, current, eff: last(after).effectiveFrom.getTime() };
}

describe('schedule change properties (AC4)', () => {
  it('takes effect at the end of the learning day the change was made in', () => {
    fc.assert(
      fc.property(scenarioArb, (sc) => {
        const { before, current, eff } = setup(sc);
        expect(eff).toBe(learningDayBounds(current, before).end.getTime());
      }),
    );
  });

  it('no instant before the effective point maps to a different day than before the change', () => {
    fc.assert(
      fc.property(scenarioArb, (sc) => {
        const { before, after, eff } = setup(sc);
        const u = new Date(Math.min(sc.at.getTime() + sc.offset, eff - 1));
        expect(learningDayOf(u, after)).toBe(learningDayOf(u, before));
      }),
    );
  });

  it('a day that has closed (closesAt <= change time) keeps the same bounds', () => {
    fc.assert(
      fc.property(scenarioArb, (sc) => {
        const { before, after, current } = setup(sc);
        const past = addDays(current, -sc.back);
        const old = learningDayBounds(past, before);
        fc.pre(old.closesAt.getTime() <= sc.at.getTime());
        expect(learningDayBounds(past, after)).toEqual(old);
      }),
    );
  });

  it('moving the clock east or west cannot make a missed past day count again', () => {
    fc.assert(
      fc.property(scenarioArb, (sc) => {
        const { after, current } = setup(sc);
        // Any instant from the change on lands in an open day no earlier than the current one.
        const u = new Date(sc.at.getTime() + Math.abs(sc.offset));
        const d = learningDayOf(u, after);
        expect(d >= current).toBe(true);
        expect(learningDayBounds(d, after).closesAt.getTime()).toBeGreaterThan(sc.at.getTime());
        // Days stay contiguous with positive length across the change; dates only move forward
        // (Q6a may skip dates, so the next day is the one containing this day's end).
        let day: LocalDate = addDays(current, -2);
        for (let k = 0; k < 6; k++) {
          const b = learningDayBounds(day, after);
          expect(b.end.getTime()).toBeGreaterThan(b.start.getTime());
          expect(learningDayOf(b.start, after)).toBe(day);
          const next = learningDayOf(b.end, after);
          expect(next > day).toBe(true);
          expect(learningDayBounds(next, after).start).toEqual(b.end);
          day = next;
        }
      }),
    );
  }, 30_000);

  it('a second change keeps every day before the first change as it was (whole history)', () => {
    fc.assert(
      fc.property(
        scenarioArb,
        zoneArb,
        fc.integer({ min: 2, max: 60 }),
        fc.integer({ min: 1, max: 30 }),
        (sc, tz2, gapDays, back) => {
          const { before, after, current, eff } = setup(sc);
          const at2 = new Date(eff + gapDays * DAY);
          const twice = changeSchedule(
            after,
            { timezone: tz2, dayStartHour: sc.to.dayStartHour },
            at2,
          );
          expect(twice).toHaveLength(3);
          expect(twice.slice(0, 2)).toEqual(after);
          const past = addDays(current, -back);
          expect(learningDayBounds(past, twice)).toEqual(learningDayBounds(past, before));
          const u = new Date(eff - 1 - (back - 1) * HOUR);
          expect(learningDayOf(u, twice)).toBe(learningDayOf(u, before));
        },
      ),
    );
  });
});
