import {
  FACET_FAMILIES,
  FAMILY_PARAMS,
  nextInterval,
  type AnswerSpeed,
  type Facet,
  type ItemType,
  type SnapshotTrace,
} from '@kizuna/memory';

/** The most items in one session, also for the goal "clear all due". */
export const MAX_ITEMS = 200;
/** Used until the learner has enough answers of a kind (W09-1 Q4a). */
const DEFAULT_SPEED: Speed = { typed: 7, choice: 4 };
/** Planned for the lesson card of a kanji, new or taught again. */
export const LESSON_CARD_SECONDS = 20;
/** Planned for the one card of a word, new or taught again, which its two items share. */
export const WORD_CARD_SECONDS = 10;
/** The chance of a right answer in Learning and for a new item (Q3a). */
export const LEARNING_RECALL = 0.7;
/** The rest of the time stays free: slow answers take longer than the median suggests (Q3a). */
const FILL_SHARE = 0.88;
/** New items stop when expected reviews reach this share of the daily capacity (Q1a). */
export const BRAKE_SHARE = 0.45;
/** A due item missed on this many learning days in a row is taught again (W10-5 Q1a). */
export const RETEACH_AFTER_DAYS = 3;
const FORECAST_DAYS = 7;
/** Below this recall a graduated item waits in catch-up mode: the others can still be saved. */
const SALVAGEABLE_RECALL = 0.5;
/** Due work above this many days' worth stops new items (backlog guard, §6.2). */
const BACKLOG_LIMIT = 2;

/** The exercise type that asks for each facet. */
export const EXERCISE_TYPE = {
  meaning: 'E1',
  reading_on: 'E2',
  reading_kun: 'E2',
  recognition: 'E3',
  context: 'E4',
  word_meaning: 'E5',
} as const satisfies Record<Facet, string>;
type ExerciseType = (typeof EXERCISE_TYPE)[Facet];

/**
 * `RETEACH`: due and missed for days, so its card and choice come again. `CONTEXT_UNLOCK`: a new word
 * whose kanji the learner knows. None is offered before W10-2.
 */
export type ReasonCode = 'DUE' | 'OVERDUE' | 'RETEACH' | 'NEW' | 'CONTEXT_UNLOCK';
export type ExerciseInput = 'choice' | 'typed';
/** Seconds for one answer. */
export type Speed = Readonly<Record<ExerciseInput, number>>;

export interface PlannerConfig {
  /** The session's time; null plans every due item, up to `MAX_ITEMS`. */
  readonly budgetSeconds: number | null;
  /** The learner's time a day; null for "clear all due". */
  readonly dailyGoalSeconds: number | null;
  readonly newPerDayMax: number;
  /** Start of the n-th learning day after the one that holds `from`; 0 is that day itself. */
  readonly learningDay: (from: Date, n: number) => Date;
  /** The learner's own speeds, where there are any. */
  readonly speeds: readonly AnswerSpeed[];
  readonly retention: number;
  /** Default: `BRAKE_SHARE`. Only the simulation sets it, to compare values (W09-4). */
  readonly brakeShare?: number | undefined;
  /**
   * New words to offer after the new kanji, in this order. Only `planSession` reads it. None in the
   * app until W10-2.
   */
  readonly newWords?: readonly StudyItem[] | undefined;
}

/** A new item, or what a trace is about. */
export interface StudyItem {
  readonly itemType: ItemType;
  readonly itemId: string;
  readonly facet: Facet;
}

/** Names one thing the learner remembers: the same for a planned item and its trace. */
export const itemKey = (i: StudyItem): string => JSON.stringify([i.itemType, i.itemId, i.facet]);

/** An item with a trace, due or not. */
export interface KnownItem
  extends
    StudyItem,
    Pick<SnapshotTrace, 'id' | 'state' | 'step' | 'startedAt' | 'reviewAt' | 'missedDays'> {
  /** The chance of a right answer now. */
  readonly recall: number;
}

export interface Candidates {
  readonly known: readonly KnownItem[];
  /** In the order to learn them, without those that are known. */
  readonly fresh: readonly StudyItem[];
}

export interface SelectedItem extends StudyItem {
  readonly reason: ReasonCode;
  /** Null for a new item. */
  readonly traceId: string | null;
  readonly inputs: readonly ExerciseInput[];
  /** The planned cost, likely repeats included. */
  readonly seconds: number;
}

/** Why the session has as many new items as it has. */
export interface Workload {
  /** Expected review time a day over the coming week, with the new items chosen. */
  readonly forecastSeconds: number;
  /** New items stop before the forecast reaches this. */
  readonly limitSeconds: number;
  readonly speeds: Readonly<Record<ExerciseType, Speed>>;
  /** Too much is due: no new items, and what can still be saved goes first. */
  readonly catchUp: boolean;
}

export interface Selection {
  readonly items: readonly SelectedItem[];
  readonly workload: Workload;
}

function speedTable(own: readonly AnswerSpeed[]): Workload['speeds'] {
  const of = (type: ExerciseType): Speed => {
    const seconds = (mode: AnswerSpeed['mode']) =>
      own.find((s) => s.exerciseType === type && s.mode === mode)?.seconds;
    return {
      typed: seconds('typed') ?? DEFAULT_SPEED.typed,
      choice: seconds('mc') ?? DEFAULT_SPEED.choice,
    };
  };
  return { E1: of('E1'), E2: of('E2'), E3: of('E3'), E4: of('E4'), E5: of('E5') };
}

/** Word readings are typed from the start (§6.3); the rest begin with a choice in Learning. */
const inputsFor = (facet: Facet, choiceFirst: boolean): readonly ExerciseInput[] =>
  choiceFirst && facet !== 'context' ? ['choice', 'typed'] : ['typed'];

/**
 * Expected review seconds from a day (0 is today) to the end of the week: of a graduated item
 * reviewed on day d, and of a Learning item after its review on day d. A missed item comes back the
 * next day; a Learning item answered right graduates and comes back after its first interval.
 */
function weekOf(facet: Facet, typed: number, retention: number) {
  const { w } = FAMILY_PARAMS[facet];
  const firstInterval = Math.ceil(nextInterval(w[2]!, retention, w[20]!));
  const graduated: number[] = [];
  const afterLearning: number[] = [];
  let [nextGraduated, nextLearning] = [0, 0];
  for (let d = FORECAST_DAYS - 1; d >= 0; d--) {
    nextGraduated = typed * (2 - retention) + (1 - retention) * nextGraduated;
    const after =
      LEARNING_RECALL * (graduated[d + firstInterval] ?? 0) + (1 - LEARNING_RECALL) * nextLearning;
    nextLearning = typed * (2 - LEARNING_RECALL) + after;
    graduated[d] = nextGraduated;
    afterLearning[d] = after;
  }
  return { graduated, afterLearning };
}

/** Whether a due item needs its card again. */
export const needsReteach = ({ missedDays }: Pick<KnownItem, 'missedDays'>): boolean =>
  missedDays >= RETEACH_AFTER_DAYS;

/** Names the kanji or word, whatever is asked about it. */
const subjectKey = ({ itemType, itemId }: StudyItem) => JSON.stringify([itemType, itemId]);
const cardSecondsOf = ({ itemType }: StudyItem) =>
  itemType === 'word' ? WORD_CARD_SECONDS : LESSON_CARD_SECONDS;

const byId = (a: KnownItem, b: KnownItem) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Learning traces first, longest due first; then graduated ones, lowest recall first (§6.2). */
function inDueOrder(due: readonly KnownItem[], catchUp: boolean): KnownItem[] {
  const learning = due
    .filter((t) => t.state === 'learning')
    .sort((a, b) => a.reviewAt.getTime() - b.reviewAt.getTime() || byId(a, b));
  const graduated = due
    .filter((t) => t.state === 'graduated')
    .sort((a, b) => a.recall - b.recall || byId(a, b));
  if (!catchUp) return [...learning, ...graduated];
  const salvageable = (t: KnownItem) => t.recall >= SALVAGEABLE_RECALL;
  return [
    ...learning,
    ...graduated.filter(salvageable),
    ...graduated.filter((t) => !salvageable(t)),
  ];
}

/** Kanji started in the learning day of `now`: they use up the daily limit. */
export function kanjiStartedToday(
  known: readonly Pick<KnownItem, 'itemType' | 'facet' | 'startedAt'>[],
  { learningDay }: Pick<PlannerConfig, 'learningDay'>,
  now: Date,
): number {
  const today = learningDay(now, 0);
  return known.filter(
    (t) => t.itemType === 'kanji' && t.facet === 'meaning' && t.startedAt >= today,
  ).length;
}

/**
 * Chooses the items of one session: what is due first, then new items while the time, the daily
 * limit and the coming week allow. Pure, and needs no content release.
 */
export function selectItems(
  { known: unordered, fresh }: Candidates,
  config: PlannerConfig,
  now: Date,
): Selection {
  // Sums of decimals depend on their order in the last digit, and the plan must not.
  const known = [...unordered].sort(byId);
  const { budgetSeconds, dailyGoalSeconds, learningDay, retention } = config;
  const speeds = speedTable(config.speeds);
  const costOf = (facet: Facet, inputs: readonly ExerciseInput[], recall: number) =>
    inputs.reduce((sum, input) => sum + speeds[EXERCISE_TYPE[facet]][input], 0) * (2 - recall);
  /** Of a due item, without its card. */
  const reviewOf = (t: KnownItem) => {
    const { facet, state, step, recall } = t;
    const inputs = inputsFor(facet, needsReteach(t) || (state === 'learning' && step === 'mc'));
    return {
      inputs,
      seconds: costOf(facet, inputs, state === 'learning' ? LEARNING_RECALL : recall),
    };
  };

  const due = known.filter((t) => t.reviewAt <= now);
  const capacity = dailyGoalSeconds ?? MAX_ITEMS * speeds.E1.typed;
  const reteach = new Map(due.filter(needsReteach).map((t) => [subjectKey(t), t]));
  /** One card for each kanji or word taught again, whatever the number of its items. */
  const reteachCards = [...reteach.values()].reduce((sum, t) => sum + cardSecondsOf(t), 0);
  const dueSeconds = due.reduce((sum, t) => sum + reviewOf(t).seconds, reteachCards);
  const catchUp = dueSeconds > BACKLOG_LIMIT * capacity;

  const weeks = Object.fromEntries(
    FACET_FAMILIES.map((f) => [f, weekOf(f, speeds[EXERCISE_TYPE[f]].typed, retention)]),
  ) as Record<Facet, ReturnType<typeof weekOf>>;
  const dayEnds = Array.from({ length: FORECAST_DAYS }, (_, i) => learningDay(now, i + 1));
  let weekSeconds = reteachCards;
  for (const t of known) {
    const day = dayEnds.findIndex((end) => t.reviewAt < end);
    if (day < 0) continue;
    const { graduated, afterLearning } = weeks[t.facet];
    if (t.state === 'learning') weekSeconds += reviewOf(t).seconds + afterLearning[day]!;
    else if (t.reviewAt > now) weekSeconds += graduated[day]!;
    else weekSeconds += reviewOf(t).seconds + (1 - t.recall) * graduated[1]!;
  }

  const items: SelectedItem[] = [];
  let secondsLeft = budgetSeconds === null ? Infinity : FILL_SHARE * budgetSeconds;
  /** Adds the item if it fits; false when the session is full. */
  const add = (item: SelectedItem): boolean => {
    if (item.seconds > secondsLeft || items.length >= MAX_ITEMS) return false;
    items.push(item);
    secondsLeft -= item.seconds;
    return true;
  };
  /** Kanji and words whose card is planned again. */
  const carded = new Set<string>();
  // In order and without gaps: a later item never takes the place of one that did not fit.
  const allDue = inDueOrder(due, catchUp).every((t) => {
    const { itemType, itemId, facet } = t;
    const { inputs, seconds } = reviewOf(t);
    const item = { itemType, itemId, facet, traceId: t.id, inputs };
    if (needsReteach(t)) {
      const subject = subjectKey(t);
      const card = carded.has(subject) ? 0 : cardSecondsOf(t);
      carded.add(subject);
      return add({ ...item, reason: 'RETEACH', seconds: card + seconds });
    }
    // More than one learning day late: a whole learning day has passed in between.
    return add({ ...item, reason: now >= learningDay(t.reviewAt, 2) ? 'OVERDUE' : 'DUE', seconds });
  });

  const limitSeconds = (config.brakeShare ?? BRAKE_SHARE) * capacity;
  if (allDue && !catchUp) {
    let newLeft = config.newPerDayMax - kanjiStartedToday(known, config, now);
    /** Words the learner has met, or whose card is planned: they need no card any more. */
    const metWords = new Set(known.filter((t) => t.itemType === 'word').map((t) => t.itemId));
    for (const item of fresh) {
      const withItem = weekSeconds + weeks[item.facet].afterLearning[0]!;
      if (newLeft <= 0 || withItem / FORECAST_DAYS >= limitSeconds) break;
      const inputs = inputsFor(item.facet, true);
      const isMet = item.itemType === 'word' && metWords.has(item.itemId);
      const seconds =
        (isMet ? 0 : cardSecondsOf(item)) + costOf(item.facet, inputs, LEARNING_RECALL);
      const reason = item.itemType === 'word' ? 'CONTEXT_UNLOCK' : 'NEW';
      if (!add({ ...item, reason, traceId: null, inputs, seconds })) break;
      if (item.itemType === 'word') metWords.add(item.itemId);
      weekSeconds = withItem;
      newLeft--;
    }
  }
  const forecastSeconds = weekSeconds / FORECAST_DAYS;
  return { items, workload: { forecastSeconds, limitSeconds, speeds, catchUp } };
}
