import type { FacetFamily } from '@kizuna/memory';
import type { DayItem } from './day.js';

// W09-6 AC2, AC4: how well simulated learners recall, and how many items get stuck. Reported by
// the workload gate, never gated.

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

const newCount = (): Count => ({ answered: 0, correct: 0 });
const ratio = (part: number, whole: number) => (whole === 0 ? 0 : part / whole);
const toShare = ({ answered, correct }: Count): Share => ({
  answered,
  correct,
  share: ratio(correct, answered),
});

/** Adds up runs one learner at a time, so a caller need not hold every run in memory. */
export interface RecallTally {
  add(run: RecallRun): void;
  summary(): RecallSummary;
}

export function createRecallTally(): RecallTally {
  const due = newCount();
  const byFacet = new Map<FacetFamily, Count>();
  const first = newCount();
  const second = newCount();
  const later = newCount();
  let items = 0;
  let stuck = 0;

  return {
    add(run) {
      // Trace ids repeat between learners, so this state lives for one run.
      const reviews = new Map<string, number>();
      const missedDays = new Map<string, number>();
      for (const day of run.days) {
        const askedToday = new Set<string>();
        for (const { kind, traceId, facet, correct, lateDays } of day.items) {
          if (!askedToday.has(traceId)) {
            askedToday.add(traceId);
            const before = missedDays.get(traceId);
            if (before === undefined) items++;
            // Once stuck, the count stays at the limit, so an item is counted once.
            if (before !== STUCK_DAYS) {
              const missed = correct ? 0 : (before ?? 0) + 1;
              missedDays.set(traceId, missed);
              if (missed === STUCK_DAYS) stuck++;
            }
          }
          if (kind !== 'review') continue;
          const nth = (reviews.get(traceId) ?? 0) + 1;
          reviews.set(traceId, nth);
          if (lateDays === null || Math.abs(lateDays) > DUE_WINDOW_DAYS) continue;
          let ofFacet = byFacet.get(facet);
          if (!ofFacet) byFacet.set(facet, (ofFacet = newCount()));
          const ofReview = nth === 1 ? first : nth === 2 ? second : later;
          for (const count of [due, ofFacet, ofReview]) {
            count.answered++;
            if (correct) count.correct++;
          }
        }
      }
    },
    summary: () => ({
      due: toShare(due),
      byFacet: Object.fromEntries([...byFacet].map(([facet, count]) => [facet, toShare(count)])),
      byReview: { first: toShare(first), second: toShare(second), later: toShare(later) },
      stuck: { items, stuck, share: ratio(stuck, items) },
    }),
  };
}

/** W09-6 AC2, AC4: the recall summary of the given learner runs. */
export function summariseRecall(runs: Iterable<RecallRun>): RecallSummary {
  const tally = createRecallTally();
  for (const run of runs) tally.add(run);
  return tally.summary();
}
