import type { FacetFamily } from '@kizuna/memory';
import type { DayItem } from './day.js';

// W09-6 AC2, AC4: how well simulated learners recall, and how many items get stuck. The
// workload gate judges `due` (W09-4 Q1a).

/** A review counts as due when it is answered at most this many days before or after its due date. */
const DUE_WINDOW_DAYS = 1;
/** An item is stuck once its first prompt was wrong on this many asked days in a row. */
const STUCK_DAYS = 5;

export interface Share {
  readonly answered: number;
  readonly correct: number;
  /** `correct / answered`; 0 when nothing was answered. */
  readonly share: number;
}

export interface RecallSummary {
  /** `review` prompts answered within one day of their due date. */
  readonly due: Share;
  /** Every `review` answer, late ones after a break included. */
  readonly all: Share;
  /** `due` without the items that were stuck by then: how much those few weigh. */
  readonly dueWithoutStuck: Share;
  /** `due` per facet; a facet without such a review is absent. */
  readonly byFacet: Readonly<Partial<Record<FacetFamily, Share>>>;
  /** `due` by the trace's review number; late reviews are not counted but advance the number. */
  readonly byReview: { readonly first: Share; readonly second: Share; readonly later: Share };
  /**
   * Traces per learner, and those whose first prompt of the day was wrong on five study days in a
   * row. Days on which the trace was not asked do not count; a later recovery does not undo it.
   */
  readonly stuck: { readonly items: number; readonly stuck: number; readonly share: number };
}

/** The part of a learner run that the summary reads. */
export interface RecallRun {
  readonly days: readonly { readonly items: readonly DayItem[] }[];
}

interface Count {
  answered: number;
  correct: number;
}

/** What one learner run adds to the summary: plain numbers, so a run need not be kept. */
export interface RecallCounts {
  readonly due: Count;
  readonly all: Count;
  readonly dueWithoutStuck: Count;
  readonly byFacet: Partial<Record<FacetFamily, Count>>;
  /** `due` of first, second and later reviews. */
  readonly byReview: { readonly first: Count; readonly second: Count; readonly later: Count };
  items: number;
  stuck: number;
}

const newCount = (): Count => ({ answered: 0, correct: 0 });
const newCounts = (): RecallCounts => ({
  due: newCount(),
  all: newCount(),
  dueWithoutStuck: newCount(),
  byFacet: {},
  byReview: { first: newCount(), second: newCount(), later: newCount() },
  items: 0,
  stuck: 0,
});
const ratio = (part: number, whole: number) => (whole === 0 ? 0 : part / whole);
const toShare = ({ answered, correct }: Count): Share => ({
  answered,
  correct,
  share: ratio(correct, answered),
});
const addTo = (sum: Count, { answered, correct }: Count) => {
  sum.answered += answered;
  sum.correct += correct;
};

export function countRecall(run: RecallRun): RecallCounts {
  const counts = newCounts();
  const reviews = new Map<string, number>();
  const missedDays = new Map<string, number>();
  for (const day of run.days) {
    const askedToday = new Set<string>();
    for (const { kind, traceId, facet, correct, lateDays } of day.items) {
      if (kind === 'reteach') continue;
      if (!askedToday.has(traceId)) {
        askedToday.add(traceId);
        const before = missedDays.get(traceId);
        if (before === undefined) counts.items++;
        // Once stuck, the count stays at the limit, so an item is counted once.
        if (before !== STUCK_DAYS) {
          const missed = correct ? 0 : (before ?? 0) + 1;
          missedDays.set(traceId, missed);
          if (missed === STUCK_DAYS) counts.stuck++;
        }
      }
      if (kind !== 'review') continue;
      const answer = { answered: 1, correct: correct ? 1 : 0 };
      const nth = (reviews.get(traceId) ?? 0) + 1;
      reviews.set(traceId, nth);
      addTo(counts.all, answer);
      if (lateDays === null || Math.abs(lateDays) > DUE_WINDOW_DAYS) continue;
      addTo(counts.due, answer);
      if (missedDays.get(traceId) !== STUCK_DAYS) addTo(counts.dueWithoutStuck, answer);
      addTo((counts.byFacet[facet] ??= newCount()), answer);
      addTo(counts.byReview[nth === 1 ? 'first' : nth === 2 ? 'second' : 'later'], answer);
    }
  }
  return counts;
}

/** W09-6 AC2, AC4: the summary over the counts of all learners. */
export function sumRecall(learners: Iterable<RecallCounts>): RecallSummary {
  const sum = newCounts();
  for (const counts of learners) {
    addTo(sum.due, counts.due);
    addTo(sum.all, counts.all);
    addTo(sum.dueWithoutStuck, counts.dueWithoutStuck);
    for (const [facet, count] of Object.entries(counts.byFacet) as [FacetFamily, Count][])
      addTo((sum.byFacet[facet] ??= newCount()), count);
    for (const nth of ['first', 'second', 'later'] as const)
      addTo(sum.byReview[nth], counts.byReview[nth]);
    sum.items += counts.items;
    sum.stuck += counts.stuck;
  }
  const { first, second, later } = sum.byReview;
  return {
    due: toShare(sum.due),
    all: toShare(sum.all),
    dueWithoutStuck: toShare(sum.dueWithoutStuck),
    byFacet: Object.fromEntries(
      Object.entries(sum.byFacet).map(([facet, count]) => [facet, toShare(count)]),
    ),
    byReview: { first: toShare(first), second: toShare(second), later: toShare(later) },
    stuck: { items: sum.items, stuck: sum.stuck, share: ratio(sum.stuck, sum.items) },
  };
}

export const summariseRecall = (runs: Iterable<RecallRun>): RecallSummary =>
  sumRecall([...runs].map(countRecall));
