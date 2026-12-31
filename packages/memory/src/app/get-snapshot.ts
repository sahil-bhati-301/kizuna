import type { UserTx } from '@kizuna/kernel/db';
import type { LearningDay, LearningStep, TraceState } from '../domain/learning.js';
import { DEFAULT_RETENTION } from '../domain/params.js';
import { reviewAt } from '../domain/review-at.js';
import { rowToTrace } from '../domain/row-mapping.js';
import { traceStage, type Stage } from '../domain/stage.js';
import { recallBelief, type RecallBelief } from '../domain/uncertainty.js';
import { traceRepo } from '../infra/trace-repo.js';
import type { Facet, ItemType } from '../infra/types.js';

export interface SnapshotTrace {
  readonly id: string;
  readonly itemType: ItemType;
  readonly itemId: string;
  readonly facet: Facet;
  readonly stage: Stage;
  readonly state: TraceState;
  /** The in-session step; it matters only while `state` is `learning`. */
  readonly step: LearningStep;
  /** When the trace was created: the learner's first answer to a new item. */
  readonly startedAt: Date;
  /** The stored date of the scheduling library. Plan and show `reviewAt` instead (W08-3 Q1a). */
  readonly dueAt: Date;
  /**
   * When the item is due: at the retention target, or by the rule of the Learning flow, but never
   * before the learning day after the last typed answer that counts.
   */
  readonly reviewAt: Date;
  /** Recall at `now`, and how sure we are of it. */
  readonly belief: RecallBelief;
}

export interface MemorySnapshot {
  /** Every trace of the user, by ID. */
  readonly traces: readonly SnapshotTrace[];
}

export interface SnapshotOptions {
  /** The learner's learning days. */
  readonly learningDay: LearningDay;
  /** The learner's desired retention, 0.80–0.95. Default 0.90. */
  readonly retention?: number | undefined;
}

/** The learner's whole memory state at `now`, for the planner. One query. */
export async function getSnapshot(
  tx: UserTx,
  now: Date,
  { learningDay, retention = DEFAULT_RETENTION }: SnapshotOptions,
): Promise<MemorySnapshot> {
  const rows = await traceRepo.listForUser(tx);
  const traces = rows.map((row): SnapshotTrace => {
    const trace = rowToTrace(row);
    return {
      id: row.id,
      itemType: row.itemType,
      itemId: row.itemId,
      facet: row.facet,
      stage: traceStage(trace),
      state: trace.state,
      step: trace.step,
      startedAt: row.createdAt,
      dueAt: trace.dueAt,
      reviewAt: reviewAt(trace, row.facet, retention, learningDay),
      belief: recallBelief(row, now),
    };
  });
  return { traces };
}
