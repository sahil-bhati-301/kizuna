import type { UserTx } from '@kizuna/kernel/db';
import type { Trace } from '../domain/learning.js';
import { replayTrace, type SchedulingEvent } from '../domain/replay.js';
import { initialStateToTrace } from '../domain/row-mapping.js';
import { reviewEventRepo } from '../infra/review-event-repo.js';
import type { TraceRecord } from '../infra/trace-repo.js';
import type { Learner } from './start-traces.js';

/** A trace's state after every scheduling answer that occurred before `asOf` (spec §7.5). */
export interface TraceCheckpoint {
  readonly asOf: Date;
  readonly trace: Trace;
}

/** The trace's latest checkpoint, or null. No checkpoints are written before W16. */
export type LoadCheckpoint = (tx: UserTx, traceId: string) => Promise<TraceCheckpoint | null>;

export interface RebuiltTrace {
  readonly trace: Trace;
  /** The state around the late answer at its place; null if a checkpoint already covers its time. */
  readonly late: { readonly before: Trace; readonly after: Trace } | null;
}

/**
 * Replays the trace's stored typed answers together with one late answer that is not stored yet.
 * Only reads: the caller holds the trace's row lock and saves the result in the same transaction.
 */
export async function rebuildTrace(
  tx: UserTx,
  learner: Learner,
  row: TraceRecord,
  late: SchedulingEvent,
  loadCheckpoint?: LoadCheckpoint,
): Promise<RebuiltTrace> {
  const checkpoint = (await loadCheckpoint?.(tx, row.id)) ?? null;
  const base = checkpoint ?? { trace: initialStateToTrace(row.initialState) };
  // An answer is never received before it occurred, so this bound loses nothing after `asOf`.
  const receivedSince = checkpoint?.asOf ?? row.createdAt;
  const stored = await reviewEventRepo.listSchedulingEvents(tx, row.id, receivedSince);
  const { trace, steps } = replayTrace(base, [...stored, late], {
    family: row.facet,
    retention: learner.retention,
    learningDay: learner.learningDay,
  });
  return { trace, late: steps.find((s) => s.eventId === late.id) ?? null };
}
