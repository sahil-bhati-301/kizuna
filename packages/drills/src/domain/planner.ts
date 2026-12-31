import type { ReleaseIndex } from '@kizuna/content';
import type { ExerciseSpec, LessonCard } from '@kizuna/contracts';
import { createSeededRng } from '@kizuna/kernel';
import type { MemorySnapshot, SnapshotTrace } from '@kizuna/memory';
import { newKanjiOrder } from './exercises/content.js';
import {
  ExerciseUnavailableError,
  generateExercise,
  type ExerciseRequest,
} from './exercises/generate.js';
import { buildLessonCard } from './exercises/lesson-card.js';

/** Stored with every session. Change it with any change that can alter a plan. */
export const PLANNER_VERSION = 'planner-0';

/** Typical times until each learner has their own (W09), as in the simulation. */
const TYPED_SECONDS = 7;
const CHOICE_SECONDS = 4;
const LESSON_CARD_SECONDS = 20;
/** The most items in one session, also for the goal "clear all due". */
export const MAX_ITEMS = 200;
/** Below this recall a graduated item waits in catch-up mode: the others can still be saved. */
const SALVAGEABLE_RECALL = 0.5;
/** Due work above this many sessions' worth stops new items (backlog guard, §6.2). */
const BACKLOG_LIMIT = 2;

export type ReasonCode = 'DUE' | 'OVERDUE' | 'NEW';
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
  readonly lessonCard: LessonCard | null;
  readonly exercises: readonly PlannedExercise[];
}

export interface SessionPlan {
  /** The content release the texts come from. */
  readonly release: string;
  readonly items: readonly PlannedItem[];
}

export interface PlannerConfig {
  /** The session's time; null plans every due item, up to `MAX_ITEMS`. */
  readonly budgetSeconds: number | null;
  readonly newPerDayMax: number;
  /** Start of the n-th learning day after the one that holds `from`; 0 is that day itself. */
  readonly learningDay: (from: Date, n: number) => Date;
}

type Inputs = readonly ExerciseRequest['input'][];

interface Candidate {
  readonly itemType: PlannedItem['itemType'];
  readonly itemId: string;
  readonly facet: SessionFacet;
  /** The trace behind it; null for a new item. */
  readonly trace: DueTrace | null;
  readonly inputs: Inputs;
}

const EXERCISE_TYPE = { meaning: 'E1', context: 'E4', word_meaning: 'E5' } as const;

type DueTrace = SnapshotTrace & { readonly facet: SessionFacet };
/** The flagged facets (readings, recognition) have no exercise yet. */
const hasExercise = (trace: SnapshotTrace): trace is DueTrace => trace.facet in EXERCISE_TYPE;

const secondsOf = ({ trace, inputs }: Candidate): number =>
  inputs.reduce((sum, input) => sum + (input === 'typed' ? TYPED_SECONDS : CHOICE_SECONDS), 0) +
  (trace === null ? LESSON_CARD_SECONDS : 0);

/** Word readings are typed from the start (§6.3); the rest begin with a choice in Learning. */
const inputsFor = (trace: DueTrace): Inputs =>
  trace.state === 'learning' && trace.step === 'mc' && trace.facet !== 'context'
    ? ['choice', 'typed']
    : ['typed'];

const byId = (a: SnapshotTrace, b: SnapshotTrace) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Learning traces first, longest due first; then graduated ones, lowest recall first (§6.2). */
function inDueOrder(due: readonly DueTrace[], catchUp: boolean): DueTrace[] {
  const learning = due
    .filter((t) => t.state === 'learning')
    .sort((a, b) => a.reviewAt.getTime() - b.reviewAt.getTime() || byId(a, b));
  const graduated = due
    .filter((t) => t.state === 'graduated')
    .sort((a, b) => a.belief.recall - b.belief.recall || byId(a, b));
  if (!catchUp) return [...learning, ...graduated];
  const salvageable = (t: DueTrace) => t.belief.recall >= SALVAGEABLE_RECALL;
  return [
    ...learning,
    ...graduated.filter(salvageable),
    ...graduated.filter((t) => !salvageable(t)),
  ];
}

/**
 * Plans one session: what is due first, then new kanji while time and the daily limit allow. Pure:
 * the same input and seed give the same plan. An item the release no longer has is left out.
 */
export function planSession(
  snapshot: MemorySnapshot,
  content: ReleaseIndex,
  config: PlannerConfig,
  now: Date,
  seed: number,
): SessionPlan {
  const rng = createSeededRng(seed);
  const { budgetSeconds, learningDay } = config;
  const items: PlannedItem[] = [];
  let secondsLeft = budgetSeconds ?? Infinity;
  let exerciseCount = 0;

  // More than one learning day late: at least one whole learning day has passed in between.
  const reasonFor = (trace: DueTrace | null): ReasonCode => {
    if (trace === null) return 'NEW';
    return now >= learningDay(trace.reviewAt, 2) ? 'OVERDUE' : 'DUE';
  };

  /** Adds the item if it fits; false when the session is full. */
  const add = (candidate: Candidate): boolean => {
    const seconds = secondsOf(candidate);
    const { inputs, trace, ...item } = candidate;
    try {
      const specs = inputs.map((input) =>
        generateExercise(
          content,
          { type: EXERCISE_TYPE[item.facet], input, itemId: item.itemId } as ExerciseRequest,
          rng,
        ),
      );
      // Only now, so that an item the release lacks never ends the plan early.
      if (seconds > secondsLeft || items.length >= MAX_ITEMS) return false;
      const lessonCard = trace === null ? buildLessonCard(content, item.itemId) : null;
      const exercises = specs.map((spec) => ({ id: `x${++exerciseCount}`, spec }));
      items.push({
        ...item,
        reason: reasonFor(trace),
        traceId: trace?.id ?? null,
        lessonCard,
        exercises,
      });
      secondsLeft -= seconds;
    } catch (error) {
      if (!(error instanceof ExerciseUnavailableError)) throw error;
    }
    return true;
  };

  const dueCandidates = (catchUp: boolean) =>
    inDueOrder(due, catchUp).map((trace): Candidate => ({
      itemType: trace.itemType,
      itemId: trace.itemId,
      facet: trace.facet,
      trace,
      inputs: inputsFor(trace),
    }));
  const due = snapshot.traces.filter(hasExercise).filter((t) => t.reviewAt <= now);
  const backlog =
    budgetSeconds === null
      ? due.length > BACKLOG_LIMIT * MAX_ITEMS
      : dueCandidates(false).reduce((sum, c) => sum + secondsOf(c), 0) >
        BACKLOG_LIMIT * budgetSeconds;
  // In order and without gaps: a later item never takes the place of one that did not fit.
  if (!dueCandidates(backlog).every(add) || backlog) return { release: content.semver, items };

  const meanings = snapshot.traces.filter((t) => t.itemType === 'kanji' && t.facet === 'meaning');
  const known = new Set(meanings.map((t) => t.itemId));
  const today = learningDay(now, 0);
  const startedToday = meanings.filter((t) => t.startedAt >= today).length;
  let newLeft = config.newPerDayMax - startedToday;
  for (const itemId of newKanjiOrder(content)) {
    if (newLeft <= 0) break;
    if (known.has(itemId)) continue;
    const before = items.length;
    const added = add({
      itemType: 'kanji',
      itemId,
      facet: 'meaning',
      trace: null,
      inputs: ['choice', 'typed'],
    });
    if (!added) break;
    newLeft -= items.length - before;
  }
  return { release: content.semver, items };
}
