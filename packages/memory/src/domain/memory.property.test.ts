// W07-5 AC1 and AC2: the pure memory module over random histories. Spec: platform.md §8.6 (S never
// negative, intervals monotonic in grade), memory.md §4.3 and §7.5 (replay, checkpoints). Practice
// answers (W09-5) are part of every history.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Grade } from './grade.js';
import { startKnownTrace } from './known-trace.js';
import {
  applyAnswer,
  isBeforeStart,
  startTrace,
  type Answer,
  type LearningContext,
  type LearningDay,
  type Trace,
} from './learning.js';
import { FACET_FAMILIES, MAX_RETENTION, MIN_RETENTION } from './params.js';
import { replayTrace, type ReplayStep, type SchedulingEvent } from './replay.js';

const SECOND = 1000;
const MIN = 60 * SECOND;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const YEAR = 365 * DAY;
/** At least 1,000 random histories for each property (AC1, AC2). */
const RUNS = 1000;

const LESSON = new Date('2026-01-05T09:00:00.000Z');
/** Fake rule: a learning day starts at 04:00 UTC. */
const learningDay: LearningDay = (from, n) => {
  const s = new Date(from.getTime() - 4 * HOUR);
  return new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate() + n, 4));
};
const lesson = startTrace(LESSON, { learningDay });

/**
 * One property as one test. On failure the message starts with the command that repeats it; the seed
 * and path come from MEMORY_PROPERTY_SEED and MEMORY_PROPERTY_PATH.
 */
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
            `pnpm --filter @kizuna/memory exec vitest run src/domain/memory.property.test.ts -t '${name}'\n` +
            fc.defaultReportMessage(run),
        );
      },
    });
  });
}

interface HistoryAnswer extends Answer {
  readonly id: string;
  readonly receivedAt: Date;
}

const gap = fc.oneof(
  fc.constant(0),
  fc.integer({ min: 1, max: SECOND }),
  fc.integer({ min: SECOND, max: 30 * MIN }),
  fc.integer({ min: HOUR, max: 60 * DAY }),
  fc.integer({ min: YEAR, max: 10 * YEAR }),
);

/** Spec §7.5 and W07-3 Q1a: occurred_at, then received_at, then ID (three stable sorts). */
const inReplayOrder = <T extends { id: string; receivedAt: Date }>(
  answers: readonly T[],
  occurred: (a: T) => Date,
) =>
  [...answers]
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime())
    .sort((a, b) => occurred(a).getTime() - occurred(b).getTime());

/** 1 to 14 answers in replay order, the first from up to 24 hours before the lesson (clamp edge). */
const history = fc
  .record({
    first: fc.oneof(fc.integer({ min: -DAY, max: 0 }), gap),
    answers: fc.array(
      fc.record({
        gap,
        // Few values, so that equal times often tie here too and the ID decides.
        receivedLater: fc.nat(2),
        idRank: fc.nat(99),
        mode: fc.constantFrom<Answer['mode']>('typed', 'typed', 'mc'),
        grade: fc.constantFrom<Grade>('good', 'good', 'again'),
        practice: fc.constantFrom(undefined, false, true),
      }),
      { minLength: 1, maxLength: 14 },
    ),
  })
  .map(({ first, answers }) => {
    let ms = LESSON.getTime() + first;
    const made = answers.map((a, i): HistoryAnswer => {
      if (i > 0) ms += a.gap;
      return {
        id: `${String(a.idRank).padStart(2, '0')}-${i}`,
        mode: a.mode,
        grade: a.grade,
        practice: a.practice,
        at: new Date(ms),
        receivedAt: new Date(ms + a.receivedLater * HOUR),
      };
    });
    return inReplayOrder(made, (a) => a.at);
  });

const context: fc.Arbitrary<LearningContext> = fc.record({
  family: fc.constantFrom(...FACET_FAMILIES),
  retention: fc.oneof(
    fc.constantFrom(undefined, MIN_RETENTION, MAX_RETENTION),
    fc.double({ min: MIN_RETENTION, max: MAX_RETENTION, noNaN: true }),
  ),
  learningDay: fc.constant(learningDay),
});
/** How the trace starts: with a lesson, or with "I already know this" at the same moment (W10-6). */
const source = fc.constantFrom('lesson', 'self_report');
const startOf = (from: string, ctx: LearningContext): Trace =>
  from === 'lesson' ? lesson : startKnownTrace(LESSON, ctx);
/** What schedules from that start: an answer from before "I already know this" does not. */
const sinceStart = (start: Trace, answers: readonly HistoryAnswer[]) =>
  answers.filter((a) => !isBeforeStart(start, a.at));

/** The reference: the answers one by one, in the order given. */
const oneByOne = (base: Trace, answers: readonly HistoryAnswer[], ctx: LearningContext) => {
  let trace = base;
  const steps = answers.map((a): ReplayStep => {
    const before = trace;
    trace = applyAnswer(before, a, ctx).trace;
    return { eventId: a.id, before, after: trace };
  });
  return { trace, steps };
};
/** The answers that count: typed and no practice. */
const countingOf = (answers: readonly HistoryAnswer[]) =>
  answers.filter((a) => a.mode === 'typed' && !a.practice);
const asEvent = ({ id, at, receivedAt, grade }: HistoryAnswer): SchedulingEvent => ({
  id,
  occurredAt: at,
  receivedAt,
  grade,
});

describe('W07-5 AC1: scheduling over random histories', () => {
  property(
    'S stays finite and above 0, D finite and within 1 to 10',
    fc.record({ history, context, source }),
    ({ history: given, context: ctx, source: from }) => {
      const start = startOf(from, ctx);
      const answers = sinceStart(start, given);
      for (const { after } of oneByOne(start, answers, ctx).steps) {
        expect(Number.isFinite(after.dueAt.getTime())).toBe(true);
        if (after.memory === null) continue;
        const { stability, difficulty } = after.memory;
        expect(Number.isFinite(stability)).toBe(true);
        expect(stability).toBeGreaterThan(0);
        expect(Number.isFinite(difficulty)).toBe(true);
        expect(difficulty).toBeGreaterThanOrEqual(1);
        expect(difficulty).toBeLessThanOrEqual(10);
      }
    },
  );

  property(
    'from any graduated state the interval after Good is at least the one after Again',
    fc.record({ history, context, source, wait: gap }),
    ({ history: given, context: ctx, source: from, wait }) => {
      const start = startOf(from, ctx);
      const answers = sinceStart(start, given);
      const end = new Date(Math.max(LESSON.getTime(), given.at(-1)!.at.getTime()));
      // A last Good typed answer, so that every history reaches a graduated state.
      const graduates = {
        ...given.at(-1)!,
        at: end,
        mode: 'typed',
        grade: 'good',
        practice: false,
      } as const;
      for (const { after: state } of oneByOne(start, [...answers, graduates], ctx).steps) {
        if (state.state !== 'graduated') continue;
        const at = new Date(state.memory!.lastReviewAt.getTime() + wait);
        const interval = (grade: Grade) =>
          applyAnswer(state, { mode: 'typed', grade, at }, ctx).trace.dueAt.getTime() -
          at.getTime();
        expect(interval('good')).toBeGreaterThanOrEqual(interval('again'));
      }
    },
  );

  property(
    'multiple choice and practice added or removed change no S, D or due date',
    fc.record({
      history,
      context,
      source,
      extra: fc.array(
        fc.record({
          place: fc.nat(14),
          grade: fc.constantFrom<Grade>('good', 'again'),
          kind: fc.constantFrom(
            { mode: 'mc' as const },
            { mode: 'typed' as const, practice: true },
          ),
        }),
        { maxLength: 5 },
      ),
    }),
    ({ history: given, context: ctx, source: from, extra }) => {
      const start = startOf(from, ctx);
      const answers = sinceStart(start, given);
      /** S, D and due date after each answer that counts, and at the end. */
      const schedule = (list: readonly HistoryAnswer[]) => {
        const figures = (t: Trace) => ({
          s: t.memory?.stability,
          d: t.memory?.difficulty,
          dueAt: t.dueAt,
        });
        const counting = new Set(countingOf(list).map((a) => a.id));
        const { trace, steps } = oneByOne(start, list, ctx);
        return [
          ...steps.filter((s) => counting.has(s.eventId)).map((s) => figures(s.after)),
          figures(trace),
        ];
      };
      const more = [...answers];
      for (const [i, { place, grade, kind }] of extra.entries()) {
        const at = more[Math.min(place, more.length - 1)]?.at ?? LESSON;
        more.splice(place, 0, { id: `extra-${i}`, ...kind, grade, at, receivedAt: at });
      }
      const expected = schedule(countingOf(answers));
      expect(schedule(answers)).toEqual(expected);
      expect(schedule(more)).toEqual(expected);
    },
  );
});

describe('W07-5 AC2: replay over random histories', () => {
  const shuffledHistory = history.chain((answers) => {
    const typed = countingOf(answers);
    return fc.record({
      typed: fc.constant(typed),
      delivered: fc.shuffledSubarray(typed.map(asEvent), { minLength: typed.length }),
    });
  });

  property(
    'a replay in any order of arrival equals the answers one by one',
    fc.record({ shuffledHistory, context, source }),
    ({ shuffledHistory: { typed, delivered }, context: ctx, source: from }) => {
      const start = startOf(from, ctx);
      const expected = oneByOne(start, sinceStart(start, typed), ctx);
      expect(replayTrace({ trace: start }, delivered, ctx)).toEqual(expected);
    },
  );

  property(
    'a replay from a checkpoint at any time equals the replay from the start',
    fc.record({
      shuffledHistory,
      context,
      source,
      // At an answer's own time, just beside it, or well away from it.
      split: fc.record({
        near: fc.nat(13),
        offset: fc.oneof(
          fc.constantFrom(-1, 0, 1),
          fc.integer({ min: -YEAR, max: YEAR }),
          fc.constantFrom(-100 * YEAR, 100 * YEAR),
        ),
      }),
    }),
    ({ shuffledHistory: { typed: given, delivered }, context: ctx, source: from, split }) => {
      const start = startOf(from, ctx);
      const typed = sinceStart(start, given);
      const near = typed[split.near % Math.max(1, typed.length)]?.at ?? LESSON;
      const asOf = new Date(near.getTime() + split.offset);
      const older = typed.filter((a) => a.at < asOf);
      const checkpoint = oneByOne(start, older, ctx).trace;
      const full = replayTrace({ trace: start }, delivered, ctx);
      const resumed = replayTrace({ trace: checkpoint, asOf }, delivered, ctx);
      expect(resumed.trace).toEqual(full.trace);
      expect(resumed.steps).toEqual(full.steps.slice(older.length));
    },
  );
});
