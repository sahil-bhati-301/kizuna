import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Grade } from './grade.js';
import { applyAnswer, startTrace, type LearningDay, type Trace } from './learning.js';
import { scheduleTyped } from './schedule.js';

// W04-1 AC2, spec memory.md#43, WP Q4a. Expected API (learning.ts):
//   type LearningDay = (from: Date, n: number) => Date   // start of the n-th learning day after `from`;
//                                                        // injected (day-close rule is account's, W14)
//   interface Trace { state: 'learning' | 'graduated'; step: 'mc' | 'typed';
//                     memory: FsrsMemory | null;  // null = no S or D yet
//                     dueAt: Date }
//   startTrace(lessonAt: Date, ctx: { learningDay: LearningDay }): Trace
//   applyAnswer(trace: Trace, answer: { mode: 'mc' | 'typed'; grade: Grade; at: Date },
//               ctx: { family: FacetFamily; retention?: number; learningDay: LearningDay })
//     : { trace: Trace; countsForScheduling: boolean }
// Q4a: the lesson sets due_at to the next learning day; a wrong typed answer on the first come-back day
// (or later) sets due_at two learning days later, and every later wrong answer keeps the 2-day step.
// An unstudied due trace simply stays due.

const MIN = 60_000;
const DAY = 86_400_000;
// Fake learning-day rule: a learning day starts at 04:00 UTC.
const learningDay: LearningDay = (from, n) => {
  const shifted = new Date(from.getTime() - 4 * 3_600_000);
  return new Date(
    Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate() + n, 4),
  );
};
const ctx = { family: 'meaning' as const, retention: 0.9, learningDay };
const opts = { family: 'meaning' as const, retention: 0.9 };

const L = new Date('2026-01-05T09:00:00.000Z'); // lesson
const LD1 = new Date('2026-01-06T04:00:00.000Z'); // next learning day after L

const at = (base: Date, ms: number) => new Date(base.getTime() + ms);
const answer = (mode: 'mc' | 'typed', grade: Grade, when: Date) => ({ mode, grade, at: when });

// Fixture chain used by the table.
const started = startTrace(L, { learningDay });
const afterMcGood = applyAnswer(started, answer('mc', 'good', at(L, 5 * MIN)), ctx).trace;
const lessonMissAt = at(L, 10 * MIN);
const afterLessonMiss = applyAnswer(afterMcGood, answer('typed', 'again', lessonMissAt), ctx).trace;
const comeBackAt = at(LD1, 2 * 3_600_000);
const afterComeBackMiss = applyAnswer(
  afterLessonMiss,
  answer('typed', 'again', comeBackAt),
  ctx,
).trace;
const graduatedAt = at(L, 10 * MIN);
const graduated = applyAnswer(afterMcGood, answer('typed', 'good', graduatedAt), ctx).trace;

interface Row {
  name: string;
  from: Trace;
  ans: { mode: 'mc' | 'typed'; grade: Grade; at: Date };
  expect: (
    prev: Trace,
    ans: Row['ans'],
  ) => {
    state: Trace['state'];
    step?: Trace['step'];
    memoryNull?: true;
    memory?: ReturnType<typeof scheduleTyped>;
    dueAt: Date;
    counts: boolean;
  };
}

const rows: Row[] = [
  {
    name: 'learning/mc + MC again: nothing long-term moves',
    from: started,
    ans: answer('mc', 'again', at(L, 3 * MIN)),
    expect: (p) => ({
      state: 'learning',
      step: 'mc',
      memoryNull: true,
      dueAt: p.dueAt,
      counts: false,
    }),
  },
  {
    name: 'learning/mc + MC good: only the in-session step moves to typed',
    from: started,
    ans: answer('mc', 'good', at(L, 3 * MIN)),
    expect: (p) => ({
      state: 'learning',
      step: 'typed',
      memoryNull: true,
      dueAt: p.dueAt,
      counts: false,
    }),
  },
  {
    name: 'learning/typed + first typed Good: first FSRS rating, graduates, FSRS due_at',
    from: afterMcGood,
    ans: answer('typed', 'good', at(L, 10 * MIN)),
    expect: (_p, a) => {
      const m = scheduleTyped(null, 'good', a.at, opts);
      return { state: 'graduated', memory: m, dueAt: m.dueAt, counts: true };
    },
  },
  {
    name: 'learning/typed + first typed Again on lesson day: S, D set, stays learning, due next learning day',
    from: afterMcGood,
    ans: answer('typed', 'again', at(L, 10 * MIN)),
    expect: (_p, a) => ({
      state: 'learning',
      step: 'typed',
      memory: scheduleTyped(null, 'again', a.at, opts),
      dueAt: LD1,
      counts: true,
    }),
  },
  {
    name: 'lesson day, second typed Again (before come-back): still next learning day',
    from: afterLessonMiss,
    ans: answer('typed', 'again', at(L, 30 * MIN)),
    expect: (p, a) => ({
      state: 'learning',
      step: 'typed',
      memory: scheduleTyped(p.memory, 'again', a.at, opts),
      dueAt: learningDay(a.at, 1),
      counts: true,
    }),
  },
  {
    name: 'come-back day typed Again: due two learning days later',
    from: afterLessonMiss,
    ans: answer('typed', 'again', comeBackAt),
    expect: (p, a) => ({
      state: 'learning',
      step: 'typed',
      memory: scheduleTyped(p.memory, 'again', a.at, opts),
      dueAt: learningDay(a.at, 2),
      counts: true,
    }),
  },
  {
    name: 'come-back day, second typed Again in the same session: keeps the 2-day step',
    from: afterComeBackMiss,
    ans: answer('typed', 'again', at(comeBackAt, 20 * MIN)),
    expect: (p, a) => ({
      state: 'learning',
      memory: scheduleTyped(p.memory, 'again', a.at, opts),
      dueAt: learningDay(a.at, 2),
      counts: true,
    }),
  },
  {
    name: 'later come-back typed Again: keeps the 2-day step',
    from: afterComeBackMiss,
    ans: answer('typed', 'again', at(afterComeBackMiss.dueAt, 3_600_000)),
    expect: (p, a) => ({
      state: 'learning',
      memory: scheduleTyped(p.memory, 'again', a.at, opts),
      dueAt: learningDay(a.at, 2),
      counts: true,
    }),
  },
  {
    name: 'learning with S + typed Good: graduates with FSRS due_at',
    from: afterComeBackMiss,
    ans: answer('typed', 'good', at(afterComeBackMiss.dueAt, 3_600_000)),
    expect: (p, a) => {
      const m = scheduleTyped(p.memory, 'good', a.at, opts);
      return { state: 'graduated', memory: m, dueAt: m.dueAt, counts: true };
    },
  },
  {
    name: 'overdue learning trace + MC Good: S, D and due_at unchanged',
    from: afterLessonMiss,
    ans: answer('mc', 'good', at(LD1, 3 * DAY)),
    expect: (p) => ({ state: 'learning', memory: p.memory!, dueAt: p.dueAt, counts: false }),
  },
  {
    name: 'graduated + MC Again: never changes S, D or due_at',
    from: graduated,
    ans: answer('mc', 'again', at(graduated.dueAt, 0)),
    expect: (p) => ({ state: 'graduated', memory: p.memory!, dueAt: p.dueAt, counts: false }),
  },
  {
    name: 'graduated + typed Again: stays graduated, scheduled by FSRS',
    from: graduated,
    ans: answer('typed', 'again', at(graduated.dueAt, 0)),
    expect: (p, a) => {
      const m = scheduleTyped(p.memory, 'again', a.at, opts);
      return { state: 'graduated', memory: m, dueAt: m.dueAt, counts: true };
    },
  },
];

describe('Learning flow (Q4a)', () => {
  it('a lesson starts the trace in learning, no S or D, due the next learning day, MC step', () => {
    expect(started.state).toBe('learning');
    expect(started.memory).toBeNull();
    expect(started.step).toBe('mc');
    expect(started.dueAt.getTime()).toBe(LD1.getTime());
  });

  it('fixture: first typed Good on lesson day graduated the trace', () => {
    expect(graduated.state).toBe('graduated');
  });

  it.each(rows)('$name', ({ from, ans, expect: exp }) => {
    const want = exp(from, ans);
    const { trace, countsForScheduling } = applyAnswer(from, ans, ctx);
    expect(countsForScheduling).toBe(want.counts);
    expect(trace.state).toBe(want.state);
    if (want.step) expect(trace.step).toBe(want.step);
    if (want.memoryNull) expect(trace.memory).toBeNull();
    if (want.memory) expect(trace.memory).toEqual(want.memory);
    expect(trace.dueAt.getTime()).toBe(want.dueAt.getTime());
  });
});

describe('practice: a repeat that does not count (W09-5)', () => {
  it.each([
    ['not answered yet', started],
    ['missed in Learning, now due', afterComeBackMiss],
    ['graduated, now due', graduated],
  ])('%s: a typed answer leaves the trace as it is', (_name, from) => {
    for (const grade of ['again', 'good'] as const)
      expect(
        applyAnswer(from, { ...answer('typed', grade, from.dueAt), practice: true }, ctx),
      ).toEqual({ trace: from, countsForScheduling: false });
  });

  it('changes nothing for multiple choice, and false is the same as absent', () => {
    const [mc, typed] = (['mc', 'typed'] as const).map((m) => answer(m, 'good', lessonMissAt));
    expect(applyAnswer(started, { ...mc!, practice: true }, ctx)).toEqual({
      trace: { ...started, step: 'typed' },
      countsForScheduling: false,
    });
    expect(applyAnswer(started, { ...typed!, practice: false }, ctx)).toEqual(
      applyAnswer(started, typed!, ctx),
    );
  });
});

describe('Learning flow invariants (property)', () => {
  const steps = fc.array(
    fc.record({
      mode: fc.constantFrom<'mc' | 'typed'>('mc', 'typed'),
      grade: fc.constantFrom<Grade>('again', 'good'),
      gapMs: fc.integer({ min: 0, max: 10 * DAY }),
    }),
    { maxLength: 12 },
  );

  function walk(s: ReadonlyArray<{ mode: 'mc' | 'typed'; grade: Grade; gapMs: number }>) {
    let t = started;
    let when = L;
    const out: Array<{ trace: Trace; countsForScheduling: boolean }> = [];
    for (const x of s) {
      when = at(when, x.gapMs);
      const r = applyAnswer(t, answer(x.mode, x.grade, when), ctx);
      out.push(r);
      t = r.trace;
    }
    return { t, when, out };
  }

  it('an MC answer never changes S, D or due_at and never counts for scheduling', () => {
    fc.assert(
      fc.property(
        steps,
        fc.constantFrom<Grade>('again', 'good'),
        fc.integer({ min: 0, max: 5 * DAY }),
        (s, g, gap) => {
          const { t, when } = walk(s);
          const r = applyAnswer(t, answer('mc', g, at(when, gap)), ctx);
          expect(r.countsForScheduling).toBe(false);
          expect(r.trace.memory).toEqual(t.memory);
          expect(r.trace.dueAt.getTime()).toBe(t.dueAt.getTime());
          expect(r.trace.state).toBe(t.state);
        },
      ),
    );
  });

  it('a typed answer always counts for scheduling and leaves S and D set', () => {
    fc.assert(
      fc.property(steps, fc.constantFrom<Grade>('again', 'good'), (s, g) => {
        const { t, when } = walk(s);
        const r = applyAnswer(t, answer('typed', g, at(when, MIN)), ctx);
        expect(r.countsForScheduling).toBe(true);
        expect(r.trace.memory).not.toBeNull();
      }),
    );
  });

  it('same answers give the same traces (determinism)', () => {
    fc.assert(
      fc.property(steps, (s) => {
        expect(walk(s).out).toEqual(walk(s).out);
      }),
    );
  });
});
