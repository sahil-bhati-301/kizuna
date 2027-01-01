import type { UserTx } from '@kizuna/kernel/db';
import type { LearningDay, LearningStep, TraceState } from '../domain/learning.js';
import { missedDays } from '../domain/missed-days.js';
import { DEFAULT_RETENTION } from '../domain/params.js';
import { reviewAt } from '../domain/review-at.js';
import { rowToTrace } from '../domain/row-mapping.js';
import { traceStage, type Stage } from '../domain/stage.js';
import { recallBelief, type RecallBelief } from '../domain/uncertainty.js';
import { exposureRepo } from '../infra/exposure-repo.js';
import { reviewEventRepo } from '../infra/review-event-repo.js';
import { traceRepo, type TraceSource } from '../infra/trace-repo.js';
import type { Facet, ItemType } from '../infra/types.js';

export interface SnapshotTrace {
  readonly id: string;
  readonly itemType: ItemType;
  readonly itemId: string;
  readonly facet: Facet;
  /** `self_report`: the learner said they knew the item and had no lesson (W10-6). */
  readonly source: TraceSource;
  readonly stage: Stage;
  readonly state: TraceState;
  /** The in-session step; it matters only while `state` is `learning`. */
  readonly step: LearningStep;
  /** When the trace was created: with the first answer to a new item, or without a lesson. */
  readonly startedAt: Date;
  /** The stored date of the scheduling library. Plan and show `reviewAt` instead (W08-3 Q1a). */
  readonly dueAt: Date;
  /**
   * When the item is due: at the retention target, or by the rule of the Learning flow, but never
   * before the learning day after the last typed answer that counts.
   */
  readonly reviewAt: Date;
  /**
   * On how many learning days in a row the first counting answer was wrong since the item was last
   * taught (`missedDays`). Only worked out for a trace that is due; 0 for any other.
   */
  readonly missedDays: number;
  /** Days until recall falls to 90%, as stored; null before the first typed answer. */
  readonly stability: number | null;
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

/** The learner's whole memory state at `now`, for the planner. At most three queries. */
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
      source: row.source,
      stage: traceStage(trace),
      state: trace.state,
      step: trace.step,
      startedAt: row.createdAt,
      dueAt: trace.dueAt,
      reviewAt: reviewAt(trace, row.facet, retention, learningDay),
      missedDays: 0,
      stability: trace.memory?.stability ?? null,
      belief: recallBelief(row, now),
    };
  });
  const due = traces.filter((t) => t.reviewAt <= now).map((t) => t.id);
  if (due.length === 0) return { traces };
  const answers = byTrace(await reviewEventRepo.listCounting(tx, due));
  const lessons = byTrace(await exposureRepo.listTaughtAgain(tx, due));
  return {
    traces: traces.map((t) => {
      const own = answers.get(t.id);
      return own ? { ...t, missedDays: missedDays(own, lessons.get(t.id) ?? [], learningDay) } : t;
    }),
  };
}

function byTrace<T extends { readonly traceId: string }>(
  rows: readonly T[],
): ReadonlyMap<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(row.traceId);
    if (group) group.push(row);
    else groups.set(row.traceId, [row]);
  }
  return groups;
}
