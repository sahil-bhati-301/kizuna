// W10-5 AC1: on how many learning days in a row the first counting answer of a trace was wrong, since
// its item was last taught. Rules: "Design pins" in docs/plan/wp/W10-5.md.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Grade } from './grade.js';
import { countsForScheduling, type Answer, type LearningDay } from './learning.js';
import { missedDays } from './missed-days.js';

type Answers = Parameters<typeof missedDays>[0];
type Lessons = Parameters<typeof missedDays>[1];

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** Fake rule: a learning day starts at 04:00 UTC. */
const learningDay: LearningDay = (from, n) => {
  const s = new Date(from.getTime() - 4 * HOUR);
  return new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate() + n, 4));
};
const at = (day: number, time = '09:00') =>
  new Date(Date.parse(`2026-12-01T${time}:00.000Z`) + day * DAY);

const answer = (grade: Grade, occurredAt: Date, sessionId = 'other'): Answers[number] => ({
  sessionId,
  occurredAt,
  grade,
});
const lesson = (occurredAt: Date, sessionId: string | null = null): Lessons[number] => ({
  sessionId,
  occurredAt,
});
/** One answer a day at 09:00: W wrong, R right, '.' none. Each day is a session: s0, s1, … */
const days = (pattern: string) =>
  [...pattern].flatMap((c, d) =>
    c === '.' ? [] : [answer(c === 'W' ? 'again' : 'good', at(d), `s${d}`)],
  );
const count = (answers: Answers, lessons: Lessons = []) =>
  missedDays(answers, lessons, learningDay);

describe('missedDays by hand (W10-5 AC1)', () => {
  it.each([
    ['', 0],
    ['R', 0],
    ['W', 1],
    ['WWW', 3],
    ['WWWWWWW', 7],
    ['WWWR', 0],
    ['WWRW', 1],
    ['RWWW', 3],
    // Days without an answer neither count nor break the row.
    ['W..W.W...', 3],
    ['WR.W...W', 2],
  ])('%s: %d', (pattern, expected) => {
    expect(count(days(pattern))).toBe(expected);
  });

  it('the first answer of a day decides it', () => {
    const later = [answer('good', at(2, '09:01')), answer('good', at(2, '23:00'))];
    expect(count([...days('WWW'), ...later])).toBe(3);
    // Right first and then missed: that day is not missed, and it ends the row.
    expect(count([...days('WWW'), answer('good', at(2, '08:59'))])).toBe(0);
    expect(count([...days('WWW'), answer('good', at(1, '08:59'))])).toBe(1);
  });

  it('a day is a learning day, from 04:00 to 04:00', () => {
    const [night, morning] = [answer('again', at(1, '03:59')), answer('again', at(1, '04:00'))];
    expect(count([answer('again', at(0)), night])).toBe(1);
    expect(count([answer('again', at(0)), morning])).toBe(2);
    // The right answer of the evening came first; the night belongs to the same day.
    expect(count([answer('good', at(0, '22:00')), night])).toBe(0);
    expect(count([answer('good', at(0, '22:00')), night, morning])).toBe(1);
  });

  it('at the same instant right wins, whichever comes first', () => {
    const both = [answer('again', at(3)), answer('good', at(3))];
    expect(count([...days('WWW'), ...both])).toBe(0);
    expect(count([...both.reverse(), ...days('WWW')])).toBe(0);
  });

  it('an answer at an earlier time changes the number, however late it arrives', () => {
    const row = days('W.WW');
    expect(count(row)).toBe(3);
    expect(count([...row, answer('good', at(1))])).toBe(2);
    expect(count([...row, answer('again', at(1))])).toBe(4);
  });

  it('only answers since the last lesson count', () => {
    const row = days('WWWWW');
    expect(count(row, [lesson(at(2, '20:00'))])).toBe(2);
    // Whichever order the lessons come in, the latest decides.
    expect(count(row, [lesson(at(3, '20:00')), lesson(at(0))])).toBe(1);
    expect(count(row, [lesson(at(0)), lesson(at(3, '20:00'))])).toBe(1);
    expect(count(row, [lesson(at(4, '20:00'))])).toBe(0);
    // From the very instant of the lesson on.
    expect(count(row, [lesson(at(3))])).toBe(2);
    expect(count(row, [lesson(at(3, '09:01'))])).toBe(1);
    // Before the first answer it changes nothing.
    expect(count(row, [lesson(at(-1))])).toBe(5);
  });

  it('answers of the day from before the lesson are left out', () => {
    const today = [answer('good', at(3, '08:00')), answer('again', at(3, '12:00'))];
    expect(count([...days('WWW'), ...today])).toBe(0);
    expect(count([...days('WWW'), ...today], [lesson(at(3, '10:00'))])).toBe(1);
  });

  it("a lesson's time is the first answer of this item in its session", () => {
    const row = [
      ...days('WW'),
      answer('again', at(2, '09:00'), 'phone'),
      answer('again', at(3, '09:00'), 'tablet'),
      answer('again', at(4, '09:00'), 'tablet'),
    ];
    // The tablet's session began on day 1, but it was answered on days 3 and 4 only.
    expect(count(row, [lesson(at(1, '20:00'), 'tablet')])).toBe(2);
    // An answer may lie before its session's start (a clock that is behind).
    expect(count(row, [lesson(at(4, '20:00'), 'tablet')])).toBe(2);
    // A session without a counting answer of this item: the time of the lesson itself.
    expect(count(row, [lesson(at(1, '20:00'), 'laptop')])).toBe(3);
    // The latest by these times, not by when the sessions began.
    const lessons = [lesson(at(1), 'tablet'), lesson(at(2, '08:00'), 'phone')];
    expect(count(row, lessons)).toBe(2);
    expect(count(row, lessons.reverse())).toBe(2);
  });
});

/** At least 1,000 random histories for each property (AC1). */
const RUNS = 1000;
/** As in memory.property.test.ts: on failure the message starts with the command that repeats it. */
function property<T>(name: string, input: fc.Arbitrary<T>, check: (value: T) => void) {
  const { MEMORY_PROPERTY_SEED: seed, MEMORY_PROPERTY_PATH: path } = process.env;
  it(name, { timeout: 60_000 }, () => {
    fc.assert(fc.property(input, check), {
      numRuns: RUNS,
      includeErrorInReport: true,
      ...(seed ? { seed: Number(seed) } : {}),
      ...(path ? { path } : {}),
      reporter: (run) => {
        if (!run.failed) return;
        throw new Error(
          `Repeat with: MEMORY_PROPERTY_SEED=${run.seed} MEMORY_PROPERTY_PATH=${run.counterexamplePath ?? ''} ` +
            `pnpm --filter @kizuna/memory exec vitest run src/domain/missed-days.test.ts -t '${name}'\n` +
            fc.defaultReportMessage(run),
        );
      },
    });
  });
}

interface Sent extends Answer {
  readonly key: string;
  readonly sessionId: string;
}

/** Often 0, often within a day, now and then weeks. */
const gap = fc.oneof(
  fc.constant(0),
  fc.integer({ min: 1, max: 30 * MIN }),
  fc.integer({ min: 12 * HOUR, max: 36 * HOUR }),
  fc.integer({ min: 12 * HOUR, max: 36 * HOUR }),
  fc.integer({ min: DAY, max: 40 * DAY }),
);
const sessionId = fc.constantFrom('a', 'b', 'c', 'd');
/** Up to 14 answers, choices and practice included, mostly wrong; and up to 3 lessons. */
const history = fc
  .record({
    answers: fc.array(
      fc.record({
        gap,
        sessionId,
        mode: fc.constantFrom<Answer['mode']>('typed', 'typed', 'typed', 'mc'),
        grade: fc.constantFrom<Grade>('again', 'again', 'again', 'good'),
        practice: fc.constantFrom(undefined, false, false, true),
        copies: fc.constantFrom(1, 1, 1, 2, 3),
      }),
      // By default fast-check would keep the lists short.
      { maxLength: 14, size: 'max' },
    ),
    lessons: fc.array(
      fc.record({
        sessionId: fc.option(sessionId),
        /** At an answer's own time, just beside it, or well away from it. */
        near: fc.nat(13),
        offset: fc.oneof(fc.constantFrom(-1, 0, 1), fc.integer({ min: -10 * DAY, max: 10 * DAY })),
      }),
      { maxLength: 3 },
    ),
  })
  .chain(({ answers, lessons }) => {
    let ms = at(0).getTime();
    const sent = answers.map(({ gap: wait, copies, ...a }, i) => {
      ms += wait;
      return { answer: { ...a, key: `k${i}`, at: new Date(ms) } satisfies Sent, copies };
    });
    const delivered = sent.flatMap(({ answer: a, copies }) =>
      Array.from({ length: copies }, () => a),
    );
    const taught = lessons.map(({ sessionId: id, near, offset }): Lessons[number] => {
      const beside = sent[near % Math.max(1, sent.length)]?.answer.at ?? at(0);
      return lesson(new Date(beside.getTime() + offset), id);
    });
    return fc.record({
      answers: fc.constant(sent.map((s) => s.answer)),
      delivered: fc.shuffledSubarray(delivered, { minLength: delivered.length }),
      lessons: fc.constant(taught),
      lessonsInAnyOrder: fc.shuffledSubarray(taught, { minLength: taught.length }),
    });
  });

/** The reference: goes through the days one by one, the oldest first. `answers` are in order. */
function simple(answers: readonly Sent[], lessons: Lessons): number {
  const counting = answers.filter((a) => a.mode === 'typed' && !a.practice);
  const taughtAt = lessons.map((l) => {
    const own = counting.find((a) => a.sessionId === l.sessionId);
    return (own?.at ?? l.occurredAt).getTime();
  });
  const since = Math.max(-Infinity, ...taughtAt);
  let row = 0;
  /** The day so far, and the time of its first answer. */
  let [today, first] = [NaN, NaN];
  for (const a of counting) {
    const ms = a.at.getTime();
    if (ms < since) continue;
    const start = learningDay(a.at, 0).getTime();
    if (start !== today) {
      [today, first] = [start, ms];
      row = a.grade === 'again' ? row + 1 : 0;
    } else if (ms === first && a.grade === 'good') row = 0;
  }
  return row;
}

/** What the store keeps: each key once. */
const stored = (delivered: readonly Sent[]) =>
  [...new Map(delivered.map((a) => [a.key, a])).values()].filter(countsForScheduling);
const asAnswer = (a: Sent) => answer(a.grade, a.at, a.sessionId);

describe('missedDays over random histories (W10-5 AC1)', () => {
  property(
    'any order of arrival, with duplicates, gives the number of the simple reference',
    history,
    ({ answers, delivered, lessons, lessonsInAnyOrder }) => {
      expect(count(stored(delivered).map(asAnswer), lessonsInAnyOrder)).toBe(
        simple(answers, lessons),
      );
    },
  );

  it('the histories hold rows of three and more, with and without a lesson', () => {
    const sample = fc.sample(history, { numRuns: 500, seed: 1 });
    const long = sample.filter((h) => simple(h.answers, h.lessons) >= 3);
    expect(long.filter((h) => h.lessons.length === 0).length).toBeGreaterThan(20);
    expect(long.filter((h) => h.lessons.length > 0).length).toBeGreaterThan(20);
    const changed = sample.filter((h) => simple(h.answers, h.lessons) !== simple(h.answers, []));
    expect(changed.length).toBeGreaterThan(50);
  });

  it('changes neither list', () => {
    const [answers, lessons] = [days('WRWW').reverse(), [lesson(at(2)), lesson(at(0))]];
    const before = structuredClone({ answers, lessons });
    count(Object.freeze(answers), Object.freeze(lessons));
    expect({ answers, lessons }).toEqual(before);
  });
});
