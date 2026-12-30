import type { UserTx } from '@kizuna/kernel/db';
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
  readonly dueAt: Date;
  /** Recall at `now`, and how sure we are of it. */
  readonly belief: RecallBelief;
}

export interface MemorySnapshot {
  /** Every trace of the user, by ID. */
  readonly traces: readonly SnapshotTrace[];
}

/** The learner's whole memory state at `now`, for the planner. One query. */
export async function getSnapshot(tx: UserTx, now: Date): Promise<MemorySnapshot> {
  const rows = await traceRepo.listForUser(tx);
  const traces = rows.map((row): SnapshotTrace => {
    const trace = rowToTrace(row);
    return {
      id: row.id,
      itemType: row.itemType,
      itemId: row.itemId,
      facet: row.facet,
      stage: traceStage(trace),
      dueAt: trace.dueAt,
      belief: recallBelief(row, now),
    };
  });
  return { traces };
}
