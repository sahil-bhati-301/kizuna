import type { ReleaseIndex } from '@kizuna/content';
import type { ExerciseSpec, LessonCard } from '@kizuna/contracts';
import { createSeededRng } from '@kizuna/kernel';
import type { MemorySnapshot, SnapshotTrace } from '@kizuna/memory';
import { newKanjiOrder } from './exercises/content.js';
import {
  canAsk,
  ExerciseUnavailableError,
  generateExercise,
  type ExerciseRequest,
} from './exercises/generate.js';
import { buildLessonCard } from './exercises/lesson-card.js';
import {
  EXERCISE_TYPE,
  itemKey,
  kanjiStartedToday,
  selectItems,
  type KnownItem,
  type PlannerConfig,
  type ReasonCode,
  type SelectedItem,
  type StudyItem,
  type Workload,
} from './select.js';

/** Stored with every session. Change it with any change that can alter a plan. */
export const PLANNER_VERSION = 'planner-2';

export type SessionFacet = 'meaning' | 'context' | 'word_meaning';

export interface PlannedExercise {
  /** Unique within the session. */
  readonly id: string;
  readonly spec: ExerciseSpec;
}

export interface PlannedItem {
  readonly itemType: 'kanji' | 'word';
  readonly itemId: string;
  readonly facet: SessionFacet;
  readonly reason: ReasonCode;
  /** Null for a new item: its trace starts with the first answer (W08-3 Q2a). */
  readonly traceId: string | null;
  /**
   * Whether the item had left Learning when the session was planned; false for a new item. Absent
   * in plans of `planner-0` and `planner-1`, which counts as false.
   */
  readonly graduated?: boolean;
  readonly lessonCard: LessonCard | null;
  readonly exercises: readonly PlannedExercise[];
}

export interface SessionPlan {
  /** The content release the texts come from. */
  readonly release: string;
  readonly items: readonly PlannedItem[];
  /** Absent in plans of `planner-0`. */
  readonly workload?: Workload;
}

type OfSession<T extends StudyItem> = T & { readonly facet: SessionFacet };
/** The flagged facets (readings, recognition) have no exercise yet. */
const hasExercise = (trace: SnapshotTrace): trace is OfSession<SnapshotTrace> =>
  trace.facet === 'meaning' || trace.facet === 'context' || trace.facet === 'word_meaning';

/**
 * Plans one session: `selectItems` chooses, the generators make the exercises. Pure: the same input
 * and seed give the same plan. An item the release does not have is left out as if it had no trace;
 * only a kanji started today still uses up the daily limit.
 */
export function planSession(
  snapshot: MemorySnapshot,
  content: ReleaseIndex,
  config: PlannerConfig,
  now: Date,
  seed: number,
): SessionPlan {
  const traces = snapshot.traces.filter(hasExercise);
  const startedToday = kanjiStartedToday(traces, config, now);
  const learnt = new Set(traces.filter((t) => t.facet === 'meaning').map((t) => t.itemId));
  const graduatedIds = new Set(traces.filter((t) => t.state === 'graduated').map((t) => t.id));
  let known = traces
    .filter((t) => canAsk(content, EXERCISE_TYPE[t.facet], t.itemId))
    .map((t): KnownItem => ({ ...t, recall: t.belief.recall }));
  let fresh = newKanjiOrder(content)
    .filter((itemId) => !learnt.has(itemId))
    .map((itemId): StudyItem => ({ itemType: 'kanji', itemId, facet: 'meaning' }));

  for (;;) {
    const startedAndGone = startedToday - kanjiStartedToday(known, config, now);
    const newPerDayMax = config.newPerDayMax - startedAndGone;
    const { items: selected, workload } = selectItems(
      { known, fresh },
      { ...config, newPerDayMax },
      now,
    );
    const rng = createSeededRng(seed);
    const items: PlannedItem[] = [];
    const unavailable = new Set<string>();
    let exerciseCount = 0;
    for (const {
      itemType,
      itemId,
      facet,
      reason,
      traceId,
      inputs,
    } of selected as readonly OfSession<SelectedItem>[]) {
      try {
        const type = EXERCISE_TYPE[facet];
        const exercises = inputs.map((input) => ({
          id: `x${++exerciseCount}`,
          spec: generateExercise(content, { type, input, itemId } as ExerciseRequest, rng),
        }));
        const lessonCard = reason === 'NEW' ? buildLessonCard(content, itemId) : null;
        const graduated = traceId !== null && graduatedIds.has(traceId);
        items.push({
          itemType,
          itemId,
          facet,
          reason,
          traceId,
          graduated,
          lessonCard,
          exercises,
        });
      } catch (error) {
        if (!(error instanceof ExerciseUnavailableError)) throw error;
        unavailable.add(itemKey({ itemType, itemId, facet }));
      }
    }
    if (unavailable.size === 0) return { release: content.semver, items, workload };
    // Rare: too few wrong choices in the release. Choose again without it.
    known = known.filter((t) => !unavailable.has(itemKey(t)));
    fresh = fresh.filter((t) => !unavailable.has(itemKey(t)));
  }
}
