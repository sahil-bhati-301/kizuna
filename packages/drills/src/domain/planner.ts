import type { ReleaseIndex } from '@kizuna/content';
import type { ExerciseSpec, LessonCard, WordCard } from '@kizuna/contracts';
import { createSeededRng } from '@kizuna/kernel';
import type { MemorySnapshot, SnapshotTrace } from '@kizuna/memory';
import { kanjiOfWord } from './exercises/content.js';
import {
  curriculumWords,
  defaultTrack,
  offerNew,
  offerWords,
  type LessonPlace,
  type WordItem,
} from './curriculum.js';
import {
  canAsk,
  ExerciseUnavailableError,
  generateExercise,
  type ExerciseRequest,
} from './exercises/generate.js';
import { buildLessonCard } from './exercises/lesson-card.js';
import { buildWordCard } from './exercises/word-card.js';
import {
  EXERCISE_TYPE,
  itemKey,
  kanjiStartedToday,
  LEARNING_RECALL,
  needsReteach,
  selectItems,
  type KnownItem,
  type PlannerConfig,
  type ReasonCode,
  type SelectedItem,
  type StudyItem,
  type Workload,
} from './select.js';
import { sequence, type SequenceItem } from './sequence.js';

/** Stored with every session. Change it with any change that can alter a plan. */
export const PLANNER_VERSION = 'planner-10';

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
  /**
   * The chance of a right answer when the session was planned, as `sequence` used it; null for a
   * new item. The browser paces the session with it (W11-1). Absent in plans before `planner-10`.
   */
  readonly recall?: number | null;
  readonly lessonCard: LessonCard | null;
  /** Only on a new kanji: its place in the track. The key is absent on all others. */
  readonly lesson?: LessonPlace;
  /**
   * Only on one item of a word that is new or taught again: the one asked first, of a word taught
   * again the first `RETEACH` one. The key is absent on all others.
   */
  readonly wordCard?: WordCard;
  readonly exercises: readonly PlannedExercise[];
}

export interface SessionPlan {
  /** The content release the texts come from. */
  readonly release: string;
  /** What is due first, then what is new: the order they were chosen in, not shown in. */
  readonly items: readonly PlannedItem[];
  /**
   * The IDs of all exercises in the order to show them. Absent in plans of `planner-0` to
   * `planner-2`, which are shown item by item.
   */
  readonly order?: readonly string[];
  /** Absent in plans of `planner-0`. */
  readonly workload?: Workload;
}

type OfSession<T extends StudyItem> = T & { readonly facet: SessionFacet };
/** The flagged facets (readings, recognition) have no exercise yet. */
const hasExercise = (trace: SnapshotTrace): trace is OfSession<SnapshotTrace> =>
  trace.facet === 'meaning' || trace.facet === 'context' || trace.facet === 'word_meaning';

const meaningOf = ({ literal }: { readonly literal: string }): StudyItem => ({
  itemType: 'kanji',
  itemId: literal,
  facet: 'meaning',
});

/** The items of the words for which every item passes. */
function wholeWords(items: readonly WordItem[], passes: (item: WordItem) => boolean): WordItem[] {
  const out = new Set(items.filter((i) => !passes(i)).map((i) => i.itemId));
  return items.filter((i) => !out.has(i.itemId));
}

/**
 * Plans one session: `selectItems` chooses, the generators make the exercises, `sequence` puts them
 * in order. Pure: the same input and seed give the same plan. An item the release does not have is
 * left out as if it had no trace; only a kanji started today still uses up the daily limit.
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
  const recallOf = new Map(
    traces.map((t) => [t.id, t.state === 'learning' ? LEARNING_RECALL : rounded(t.belief.recall)]),
  );
  let known = traces
    .filter((t) => canAsk(content, EXERCISE_TYPE[t.facet], t.itemId))
    .map((t) => ({ ...t, recall: t.belief.recall }));
  const track = defaultTrack(content);
  const lessonOf = new Map(track.map((k) => [k.literal, k.lesson]));
  let unmet = track.filter(
    (k) => !learnt.has(k.literal) && canAsk(content, EXERCISE_TYPE.meaning, k.literal),
  );
  // Both questions about a new word come together, so a word that lacks one stays out.
  let words = wholeWords(offerWords(curriculumWords(content), traces), (w) =>
    canAsk(content, EXERCISE_TYPE[w.facet], w.itemId),
  );

  for (;;) {
    const notYetYoung = new Set(
      known.filter((t) => t.facet === 'meaning' && t.stage === 'learning').map((t) => t.itemId),
    );
    const fresh = [...offerNew(unmet, notYetYoung).map(meaningOf), ...words];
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
        const hasCard = reason === 'NEW' || (reason === 'RETEACH' && itemType === 'kanji');
        const lessonCard = hasCard ? buildLessonCard(content, itemId) : null;
        const graduated = traceId !== null && graduatedIds.has(traceId);
        const recall = traceId === null ? null : recallOf.get(traceId)!;
        items.push({
          itemType,
          itemId,
          facet,
          reason,
          traceId,
          graduated,
          recall,
          lessonCard,
          ...(reason === 'NEW' && { lesson: lessonOf.get(itemId)! }),
          exercises,
        });
      } catch (error) {
        if (!(error instanceof ExerciseUnavailableError)) throw error;
        unavailable.add(itemKey({ itemType, itemId, facet }));
      }
    }
    if (unavailable.size === 0) {
      const order = sequence(
        items.map((i) => sequenceItemOf(i, content)),
        seed,
      );
      const carded = withWordCards(items, order, known, content);
      return { release: content.semver, items: carded, order, workload };
    }
    // Rare: too few wrong choices in the release. Choose again without it; an item taught again
    // needs its choice only for that, so it stays as an ordinary review.
    known = known.flatMap((t) => {
      if (!unavailable.has(itemKey(t))) return [t];
      return needsReteach(t) ? [{ ...t, missedDays: 0 }] : [];
    });
    unmet = unmet.filter((k) => !unavailable.has(itemKey(meaningOf(k))));
    words = wholeWords(words, (w) => !unavailable.has(itemKey(w)));
  }
}

/**
 * Gives each new word (no trace of it in `known`) its one card: on the item whose exercise comes
 * first in the order. A word taught again has it on the first of its items taught again: before
 * another question it would give the answer away.
 */
function withWordCards(
  items: readonly PlannedItem[],
  order: readonly string[],
  known: readonly KnownItem[],
  content: ReleaseIndex,
): PlannedItem[] {
  const met = new Set(known.filter((t) => t.itemType === 'word').map((t) => t.itemId));
  const again = new Set<string>();
  const itemOf = new Map(items.flatMap((item) => item.exercises.map((e) => [e.id, item] as const)));
  const first = new Set<PlannedItem>();
  for (const id of order) {
    const item = itemOf.get(id)!;
    if (item.itemType !== 'word') continue;
    const cards = item.reason === 'RETEACH' ? again : met;
    if (cards.has(item.itemId)) continue;
    cards.add(item.itemId);
    first.add(item);
  }
  return items.map((item) =>
    first.has(item) ? { ...item, wordCard: buildWordCard(content, item.itemId) } : item,
  );
}

/** Four decimals: enough to compare, and the same with every version of Node. */
const rounded = (recall: number) => Math.round(recall * 10_000) / 10_000;

/** What `sequence` has to know about an item. */
function sequenceItemOf(
  { itemType, itemId, recall = null, exercises }: PlannedItem,
  content: ReleaseIndex,
): SequenceItem {
  return {
    itemType,
    itemId,
    kanji: itemType === 'word' ? kanjiOfWord(content, itemId) : [],
    recall,
    exercises: exercises.map(({ id, spec }) => ({
      id,
      kind: `${spec.type} ${spec.input}`,
      input: spec.input,
    })),
  };
}
