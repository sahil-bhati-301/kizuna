import type { PlannedItem, SessionFacet, SessionPlan } from './planner.js';
import type { SessionProgress } from './progress.js';

export interface SummaryItem {
  readonly itemType: PlannedItem['itemType'];
  readonly itemId: string;
  readonly facet: SessionFacet;
  /** ISO time of the next review; null for a new item that was not answered. */
  readonly reviewAt: string | null;
}

export interface SessionSummary {
  /** Every answer saved, repeats included. */
  readonly answers: number;
  /** Exercises with at least one answer: what `firstTryCorrect` is out of. */
  readonly exercisesAnswered: number;
  readonly firstTryCorrect: number;
  /** New kanji with at least one answer. */
  readonly kanjiStarted: number;
  /** Kanji that left Learning in this session. */
  readonly kanjiGraduated: number;
  /** In plan order. */
  readonly items: readonly SummaryItem[];
}

/** Counts what was saved; unanswered exercises count for nothing. */
export function summarise(
  { items }: SessionPlan,
  progress: SessionProgress,
  reviewAtOf: (item: PlannedItem) => Date | null,
): SessionSummary {
  const done = Object.values(progress);
  const entriesOf = (item: PlannedItem) => item.exercises.flatMap((e) => progress[e.id] ?? []);
  const kanjiWhere = (test: (item: PlannedItem) => boolean) =>
    items.filter((item) => item.itemType === 'kanji' && test(item)).length;
  return {
    answers: done.reduce((sum, e) => sum + e.answers, 0),
    exercisesAnswered: done.length,
    firstTryCorrect: done.filter((e) => e.firstTryCorrect).length,
    kanjiStarted: kanjiWhere((item) => item.reason === 'NEW' && entriesOf(item).length > 0),
    kanjiGraduated: kanjiWhere((item) => entriesOf(item).some((e) => e.graduated)),
    items: items.map((item) => ({
      itemType: item.itemType,
      itemId: item.itemId,
      facet: item.facet,
      reviewAt: reviewAtOf(item)?.toISOString() ?? null,
    })),
  };
}
