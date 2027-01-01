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
  /** New kanji with at least one answer, without those in `kanjiSkipped`. */
  readonly kanjiStarted: number;
  /** New kanji of the plan that the learner said they knew already (W10-6). */
  readonly kanjiSkipped: number;
  /** New words with at least one answer. */
  readonly wordsStarted: number;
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
  isSkipped: (item: PlannedItem) => boolean,
): SessionSummary {
  const done = Object.values(progress);
  const entriesOf = (item: PlannedItem) => item.exercises.flatMap((e) => progress[e.id] ?? []);
  const kanjiWhere = (test: (item: PlannedItem) => boolean) =>
    items.filter((item) => item.itemType === 'kanji' && test(item)).length;
  const isNewWord = (item: PlannedItem) => item.reason === 'CONTEXT_UNLOCK';
  // The card tells a new word from the missing question of a word that started earlier.
  const newWords = new Set(items.filter((i) => isNewWord(i) && i.wordCard).map((i) => i.itemId));
  const wordsStarted = new Set(
    items
      .filter((i) => isNewWord(i) && newWords.has(i.itemId) && entriesOf(i).length > 0)
      .map((i) => i.itemId),
  );
  return {
    answers: done.reduce((sum, e) => sum + e.answers, 0),
    exercisesAnswered: done.length,
    firstTryCorrect: done.filter((e) => e.firstTryCorrect).length,
    kanjiStarted: kanjiWhere(
      (item) => item.reason === 'NEW' && !isSkipped(item) && entriesOf(item).length > 0,
    ),
    kanjiSkipped: kanjiWhere(isSkipped),
    wordsStarted: wordsStarted.size,
    kanjiGraduated: kanjiWhere((item) => entriesOf(item).some((e) => e.graduated)),
    items: items.map((item) => ({
      itemType: item.itemType,
      itemId: item.itemId,
      facet: item.facet,
      reviewAt: reviewAtOf(item)?.toISOString() ?? null,
    })),
  };
}
