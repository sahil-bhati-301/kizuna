import type { LearningStep, Trace } from './learning.js';
import type { FsrsMemory } from './schedule.js';

export type TraceRecordState = 'new' | 'learning' | 'review' | 'relearning' | 'suspended';

/** The columns of memory.memory_trace that hold a `Trace`. */
export interface TraceRow {
  readonly state: TraceRecordState;
  readonly stability: number | null;
  readonly difficulty: number | null;
  readonly lastReviewAt: Date | null;
  readonly dueAt: Date | null;
  readonly reps: number;
  readonly lapses: number;
  readonly learningStep: LearningStep;
  readonly cameBack: boolean;
}

/** `graduated` is stored as `review`. `memory.dueAt` is not stored: scheduling never reads it. */
export function traceToRow(trace: Trace): TraceRow {
  const { memory } = trace;
  return {
    state: trace.state === 'graduated' ? 'review' : 'learning',
    stability: memory?.stability ?? null,
    difficulty: memory?.difficulty ?? null,
    lastReviewAt: memory?.lastReviewAt ?? null,
    dueAt: trace.dueAt,
    reps: memory?.reps ?? 0,
    lapses: memory?.lapses ?? 0,
    learningStep: trace.step,
    cameBack: trace.cameBack ?? false,
  };
}

/**
 * The stored trace, with `memory.dueAt` filled from the trace's `dueAt`. Throws for a row that has
 * no domain trace: state `new` or `suspended`, no due date, or only part of the FSRS state.
 */
export function rowToTrace(row: TraceRow): Trace {
  if (row.state === 'new' || row.state === 'suspended')
    throw new Error(`memory_trace: a trace in state "${row.state}" cannot take answers`);
  if (row.dueAt === null) throw new Error(`memory_trace: state "${row.state}" without a due date`);
  const memory = rowToMemory(row, row.dueAt);
  if (row.state !== 'learning' && memory === null)
    throw new Error(`memory_trace: state "${row.state}" without stability`);
  return {
    state: row.state === 'learning' ? 'learning' : 'graduated',
    step: row.learningStep,
    memory,
    dueAt: row.dueAt,
    cameBack: row.cameBack,
  };
}

function rowToMemory(row: TraceRow, dueAt: Date): FsrsMemory | null {
  const { stability, difficulty, lastReviewAt, reps, lapses } = row;
  if (stability === null && difficulty === null && lastReviewAt === null) return null;
  if (stability === null || difficulty === null || lastReviewAt === null)
    throw new Error('memory_trace: stability, difficulty and last review must be set together');
  return { stability, difficulty, lastReviewAt, dueAt, reps, lapses };
}
