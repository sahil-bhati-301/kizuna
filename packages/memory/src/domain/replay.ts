import type { Grade } from './grade.js';
import { applyAnswer, isBeforeStart, type LearningContext, type Trace } from './learning.js';

/** A stored typed answer that counts (no practice), as far as a replay needs it. */
export interface SchedulingEvent {
  readonly id: string;
  /** Clamped client time. */
  readonly occurredAt: Date;
  readonly receivedAt: Date;
  readonly grade: Grade;
}

/** Where a replay starts: the trace's creation state, or a checkpoint. */
export interface ReplayBase {
  readonly trace: Trace;
  /** Checkpoint only: `trace` already holds every answer that occurred before this time. */
  readonly asOf?: Date | undefined;
}

export interface ReplayStep {
  readonly eventId: string;
  readonly before: Trace;
  readonly after: Trace;
}

export interface ReplayResult {
  readonly trace: Trace;
  /** One per applied event, in replay order. */
  readonly steps: ReplayStep[];
}

/** Replay order (W07-3 Q1a): `occurred_at`, then `received_at`, then event ID. */
function compareEvents(a: SchedulingEvent, b: SchedulingEvent): number {
  return (
    a.occurredAt.getTime() - b.occurredAt.getTime() ||
    a.receivedAt.getTime() - b.receivedAt.getTime() ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

/**
 * Rebuilds a trace from its counting answers, given in any order (spec memory.md §7.5). Events from
 * before `base.asOf` are left out: the checkpoint already holds them. So are those from before the
 * moment the trace itself starts from (`isBeforeStart`). Pure.
 */
export function replayTrace(
  base: ReplayBase,
  events: readonly SchedulingEvent[],
  ctx: LearningContext,
): ReplayResult {
  const from = base.asOf?.getTime() ?? -Infinity;
  const ordered = events
    .filter((e) => e.occurredAt.getTime() >= from && !isBeforeStart(base.trace, e.occurredAt))
    .sort(compareEvents);
  let trace = base.trace;
  const steps = ordered.map((event): ReplayStep => {
    const before = trace;
    trace = applyAnswer(
      before,
      { mode: 'typed', grade: event.grade, at: event.occurredAt },
      ctx,
    ).trace;
    return { eventId: event.id, before, after: trace };
  });
  return { trace, steps };
}
