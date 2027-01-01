import type { SnapshotTrace } from '@kizuna/memory';
import type { PlannedItem, SessionPlan } from './planner.js';
import { itemKey, type StudyItem } from './select.js';

/**
 * Tells the items of a plan that the learner has skipped since with "I already know this" (W10-6):
 * new in the plan, and their trace started without a lesson. Nothing about it is stored with the
 * session, so it holds for every session that has the kanji.
 */
export function skippedBy(
  traces: readonly (StudyItem & Pick<SnapshotTrace, 'source'>)[],
): (item: PlannedItem) => boolean {
  const known = new Set(traces.filter((t) => t.source === 'self_report').map(itemKey));
  return (item) => item.reason === 'NEW' && known.has(itemKey(item));
}

/** The plan without some of its items and their places in the order. */
export function withoutItems(
  plan: SessionPlan,
  isOut: (item: PlannedItem) => boolean,
): Pick<SessionPlan, 'items' | 'order'> {
  const gone = new Set(plan.items.filter(isOut).flatMap((i) => i.exercises.map((e) => e.id)));
  return {
    items: plan.items.filter((item) => !isOut(item)),
    ...(plan.order && { order: plan.order.filter((id) => !gone.has(id)) }),
  };
}
