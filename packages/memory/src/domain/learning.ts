import type { Grade } from './grade.js';
import type { FacetFamily } from './params.js';
import { scheduleTyped, type FsrsMemory } from './schedule.js';

/**
 * Start of the n-th learning day after `from`. Injected: the day-close rule belongs to account
 * (W14), so this module has no time zone logic.
 */
export type LearningDay = (from: Date, n: number) => Date;

export type TraceState = 'learning' | 'graduated';
export type LearningStep = 'mc' | 'typed';

export interface Trace {
  readonly state: TraceState;
  /** In-session step: MC first, typed once answered correctly as MC. */
  readonly step: LearningStep;
  /** null until the first FSRS rating (no S or D yet). */
  readonly memory: FsrsMemory | null;
  readonly dueAt: Date;
  /**
   * Learning only: true once a typed answer fell on or after the first come-back day. Wrong typed
   * answers before that keep the next learning day (Q7); from then on they set two learning days
   * (Q4a). Absent means false.
   */
  readonly cameBack?: boolean;
}

export interface Answer {
  readonly mode: 'mc' | 'typed';
  readonly grade: Grade;
  readonly at: Date;
  /** A repeat that must not schedule again (W09-5). Absent means false. */
  readonly practice?: boolean | undefined;
}

export interface LearningContext {
  readonly family: FacetFamily;
  readonly retention?: number | undefined;
  readonly learningDay: LearningDay;
}

export interface AnswerOutcome {
  readonly trace: Trace;
  /** false for MC and practice: they never change S, D or due_at and stay out of the FSRS fit. */
  readonly countsForScheduling: boolean;
}

/** The lesson starts the trace in Learning, no S or D, due the next learning day (spec §4.3). */
export function startTrace(lessonAt: Date, ctx: { learningDay: LearningDay }): Trace {
  return { state: 'learning', step: 'mc', memory: null, dueAt: ctx.learningDay(lessonAt, 1) };
}

/**
 * Whether an answer is from before the moment its trace starts from (W10-6). Only a trace that
 * starts with a memory has such a moment: for a lesson the first answer may be older than its trace.
 * These answers never schedule. `start` is the creation state, so the order of arrival plays no part.
 */
export const isBeforeStart = (start: Trace, at: Date): boolean =>
  start.memory !== null && at.getTime() < start.memory.lastReviewAt.getTime();

/** Whether an answer is an FSRS rating: typed and no practice. The one definition of it. */
export function countsForScheduling({ mode, practice }: Pick<Answer, 'mode' | 'practice'>) {
  return mode === 'typed' && practice !== true;
}

/** Applies one answer to a trace (spec memory.md §4.3, W04-1 Q4a and Q7). Pure. */
export function applyAnswer(trace: Trace, answer: Answer, ctx: LearningContext): AnswerOutcome {
  if (answer.mode === 'mc') {
    const step = trace.state === 'learning' && answer.grade === 'good' ? 'typed' : trace.step;
    return { trace: { ...trace, step }, countsForScheduling: false };
  }
  if (!countsForScheduling(answer)) return { trace, countsForScheduling: false };

  const memory = scheduleTyped(trace.memory, answer.grade, answer.at, {
    family: ctx.family,
    retention: ctx.retention,
  });

  if (trace.state === 'graduated' || answer.grade === 'good') {
    return {
      trace: { state: 'graduated', step: 'typed', memory, dueAt: memory.dueAt },
      countsForScheduling: true,
    };
  }

  const cameBack = trace.cameBack === true || answer.at.getTime() >= trace.dueAt.getTime();
  const dueAt = ctx.learningDay(answer.at, cameBack ? 2 : 1);
  return {
    trace: { state: 'learning', step: 'typed', memory, dueAt, cameBack },
    countsForScheduling: true,
  };
}
