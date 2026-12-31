import type { EventDeps } from '@kizuna/kernel';
import type { UserTx } from '@kizuna/kernel/db';
import { startTrace, type LearningDay } from '../domain/learning.js';
import { SCHEDULER_VERSION } from '../domain/params.js';
import { traceToRow } from '../domain/row-mapping.js';
import { DEFAULT_PRIOR } from '../domain/uncertainty.js';
import { exposureRepo } from '../infra/exposure-repo.js';
import { traceRepo } from '../infra/trace-repo.js';
import type { Facet, ItemType } from '../infra/types.js';

/** The transaction's user, with what scheduling needs to know about them. */
export interface Learner {
  readonly userId: string;
  /** Desired retention, 0.80–0.95. Default 0.90. */
  readonly retention?: number | undefined;
  readonly learningDay: LearningDay;
}

export interface LessonItem {
  readonly itemType: ItemType;
  readonly itemId: string;
  readonly facet: Facet;
}

export interface StartedTrace extends LessonItem {
  readonly id: string;
  readonly dueAt: Date;
}

export interface StartTracesResult {
  /** The traces this call created, in the order of `items`. */
  readonly created: StartedTrace[];
  /** The traces that were there already, unchanged, in the order of `items`. */
  readonly existing: StartedTrace[];
}

const traceKey = (i: LessonItem) => JSON.stringify([i.itemType, i.itemId, i.facet]);
const itemKey = (i: LessonItem) => JSON.stringify([i.itemType, i.itemId]);

/**
 * Starts the traces of a lesson on the caller's transaction (W07-2 AC1): one per item and facet, in
 * Learning, plus one `lesson` exposure per item that got a new trace. Traces that already exist are
 * left as they are, so a repeat changes nothing.
 */
export async function startTraces(
  tx: UserTx,
  deps: EventDeps,
  learner: Learner,
  items: readonly LessonItem[],
  options: { readonly sessionId?: string } = {},
): Promise<StartTracesResult> {
  const now = deps.clock.now();
  const trace = startTrace(now, { learningDay: learner.learningDay });
  const wanted = new Map(items.map((item) => [traceKey(item), item]));

  // Inserts wait for each other on the unique key. A fixed order keeps two lessons that start the
  // same items at once from deadlocking.
  const sorted = [...wanted].sort(([a], [b]) => (a < b ? -1 : 1));
  const started = new Map<string, StartedTrace>();
  for (const [key, { itemType, itemId, facet }] of sorted) {
    const id = deps.newId();
    const isNew = await traceRepo.insertNew(tx, {
      ...traceToRow(trace),
      id,
      itemType,
      itemId,
      facet,
      nEff: 0,
      nEffAt: null,
      priorP: DEFAULT_PRIOR,
      source: 'lesson',
      initialState: { ...trace, dueAt: trace.dueAt.toISOString() },
      schedulerVersion: SCHEDULER_VERSION,
      createdAt: now,
      replayedAt: null,
      updatedAt: now,
    });
    if (isNew) started.set(key, { id, itemType, itemId, facet, dueAt: trace.dueAt });
  }

  const created = [...wanted.keys()].flatMap((key) => started.get(key) ?? []);
  const newItems = new Map(created.map((c) => [itemKey(c), c]));
  for (const { itemType, itemId } of newItems.values()) {
    await exposureRepo.insert(tx, {
      id: deps.newId(),
      itemType,
      itemId,
      kind: 'lesson',
      sessionId: options.sessionId ?? null,
      occurredAt: now,
    });
  }

  const others = [...wanted].filter(([key]) => !started.has(key)).map(([, item]) => item);
  const found = new Map(
    (others.length === 0 ? [] : await traceRepo.getByItems(tx, others)).map((t) => [
      traceKey(t),
      t,
    ]),
  );
  const existing = others.map((item): StartedTrace => {
    const row = found.get(traceKey(item));
    if (!row?.dueAt) throw new Error('memory_trace: an existing trace is not readable');
    return { ...item, id: row.id, dueAt: row.dueAt };
  });
  return { created, existing };
}
