// W07-2: memory_trace row <-> `Trace`. The row uses the names of `TraceProgress` (trace-repo.ts).
// `graduated` is stored as `review`; `memory.dueAt` is not stored, so it comes back as the trace's.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Trace } from './learning.js';
import { rowToTrace, traceToRow } from './row-mapping.js';

const reviewed = new Date('2026-12-10T08:00:00.000Z');
const fsrsDue = new Date('2026-12-13T08:00:00.000Z');
const traceDue = new Date('2026-12-11T04:00:00.000Z');
const memory = {
  stability: 2.5,
  difficulty: 6.25,
  lastReviewAt: reviewed,
  dueAt: fsrsDue,
  reps: 3,
  lapses: 1,
};

/** Absent `cameBack` means false (learning.ts). */
const normal = (t: Trace): Trace => ({ ...t, cameBack: t.cameBack ?? false });

describe('traceToRow', () => {
  it('stores a trace with no rating with null S, D and last review', () => {
    expect(
      traceToRow({ state: 'learning', step: 'mc', memory: null, dueAt: traceDue }),
    ).toMatchObject({
      state: 'learning',
      stability: null,
      difficulty: null,
      lastReviewAt: null,
      dueAt: traceDue,
      reps: 0,
      lapses: 0,
      learningStep: 'mc',
      cameBack: false,
    });
  });

  it('stores a rated Learning trace with the rule-based due date, not the FSRS one', () => {
    expect(
      traceToRow({ state: 'learning', step: 'typed', memory, dueAt: traceDue, cameBack: true }),
    ).toMatchObject({
      state: 'learning',
      stability: 2.5,
      difficulty: 6.25,
      lastReviewAt: reviewed,
      dueAt: traceDue,
      reps: 3,
      lapses: 1,
      learningStep: 'typed',
      cameBack: true,
    });
  });

  it('stores graduated as review', () => {
    const row = traceToRow({ state: 'graduated', step: 'typed', memory, dueAt: fsrsDue });
    expect(row).toMatchObject({ state: 'review', dueAt: fsrsDue, stability: 2.5 });
  });
});

describe('rowToTrace', () => {
  it('fills memory.dueAt with the due date of the trace', () => {
    const trace: Trace = { state: 'learning', step: 'typed', memory, dueAt: traceDue };
    const back = rowToTrace(traceToRow(trace));
    expect(back.dueAt).toEqual(traceDue);
    expect(back.memory?.dueAt).toEqual(traceDue);
  });

  it('round-trips every trace, apart from the memory.dueAt rule', () => {
    const date = fc
      .integer({ min: Date.UTC(2026, 0, 1), max: Date.UTC(2036, 0, 1) })
      .map((t) => new Date(t));
    const fsrs = fc.record({
      stability: fc.double({ min: 0.001, max: 36500, noNaN: true }),
      difficulty: fc.double({ min: 1, max: 10, noNaN: true }),
      lastReviewAt: date,
      dueAt: date,
      reps: fc.integer({ min: 1, max: 500 }),
      lapses: fc.integer({ min: 0, max: 100 }),
    });
    const learning = fc.record<Trace>({
      state: fc.constant('learning'),
      step: fc.constantFrom('mc', 'typed'),
      memory: fc.option(fsrs, { nil: null }),
      dueAt: date,
      cameBack: fc.boolean(),
    });
    const graduated = fc.record<Trace>({
      state: fc.constant('graduated'),
      step: fc.constant('typed'),
      memory: fsrs,
      dueAt: date,
    });
    fc.assert(
      fc.property(fc.oneof(learning, graduated), (trace) => {
        const expected = {
          ...trace,
          memory: trace.memory && { ...trace.memory, dueAt: trace.dueAt },
        };
        expect(normal(rowToTrace(traceToRow(trace)))).toEqual(normal(expected));
      }),
    );
  });
});
