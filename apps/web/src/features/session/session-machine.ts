import { grade, type AnswerResponse, type GradedAnswer } from '@kizuna/drills/grading';
import type { StudySession } from '../../shared/api';

// The session as a typed reducer (web.md 7.1): no clock, no network, no UI.

export type SessionItem = StudySession['items'][number];
export type SessionExercise = SessionItem['exercises'][number];

export type Step =
  | { readonly kind: 'lesson'; readonly item: SessionItem }
  | {
      readonly kind: 'exercise';
      readonly item: SessionItem;
      readonly exercise: SessionExercise;
      /** Shown before in this session and missed. */
      readonly repeat: boolean;
    };
export type ExerciseStep = Extract<Step, { kind: 'exercise' }>;

/** Why a step is there. `RELEARN`, a repeat in this session, is not in the plan. */
export const reasonOf = (step: Step): SessionItem['reason'] | 'RELEARN' =>
  step.kind === 'exercise' && step.repeat ? 'RELEARN' : step.item.reason;

export interface Feedback {
  /** The idempotency key of the answer: the server's reply names it. */
  readonly answerKey: string;
  readonly response: AnswerResponse;
  readonly graded: GradedAnswer;
  /** The browser's verdict, until the server says otherwise. */
  readonly correct: boolean;
  /** The question comes back later in this session. */
  readonly returns: boolean;
  /** The steps that waited before this answer, to plan again if the server disagrees. */
  readonly waiting: readonly Step[];
}

export type SessionState =
  | { readonly phase: 'loading' }
  | {
      readonly phase: 'lesson';
      readonly step: Extract<Step, { kind: 'lesson' }>;
      readonly rest: readonly Step[];
    }
  | { readonly phase: 'answering'; readonly step: ExerciseStep; readonly rest: readonly Step[] }
  | {
      readonly phase: 'feedback';
      readonly step: ExerciseStep;
      readonly rest: readonly Step[];
      readonly feedback: Feedback;
    }
  | { readonly phase: 'summary' };

export type SessionAction =
  | { readonly type: 'loaded'; readonly session: StudySession }
  | { readonly type: 'answered'; readonly answerKey: string; readonly response: AnswerResponse }
  /** The server's verdict on an answer. */
  | { readonly type: 'confirmed'; readonly answerKey: string; readonly correct: boolean }
  /** From the lesson card or the feedback to the next step. */
  | { readonly type: 'continued' }
  /** The learner knows the new kanji on the card; the server has saved that (W10-6). */
  | { readonly type: 'skipped'; readonly item: SessionItem };

export const initialState: SessionState = { phase: 'loading' };

/** A missed exercise returns after this many others, whatever the planned order (drills.md 6.6). */
export const REPEAT_AFTER = 5;

/**
 * What is still to do, in the planned order, or item by item in a session planned without one.
 * After a reload that leaves out what was answered before.
 */
function stepsOf({ items, order, progress }: StudySession): Step[] {
  const isOpen = ({ id, spec }: SessionExercise) =>
    !progress[id] || (spec.input === 'choice' && !progress[id].correct);
  const all = items.flatMap((item) => item.exercises.map((exercise) => ({ item, exercise })));
  const byId = new Map(all.map((e) => [e.exercise.id, e]));
  const planned = order ? order.flatMap((id) => byId.get(id) ?? []) : all;
  // With an order, a card is only for an item without any answer. Without one, it also comes back
  // with a missed choice, as it did when those sessions were planned.
  const needsCard = ({ lessonCard, exercises }: SessionItem) =>
    lessonCard !== null && exercises.every((e) => (order ? !progress[e.id] : isOpen(e)));
  // A new word has one card for both its items: any answer about the word means it has been seen.
  // For a word taught again only its items taught again tell: another may be asked before the card.
  const needsWordCard = ({ wordCard, itemType, itemId, reason }: SessionItem) =>
    wordCard !== undefined &&
    all.every(
      ({ item, exercise }) =>
        item.itemType !== itemType ||
        item.itemId !== itemId ||
        (reason === 'RETEACH' && item.reason !== 'RETEACH') ||
        !progress[exercise.id],
    );

  const seen = new Set<SessionItem>();
  return planned.flatMap(({ item, exercise }): Step[] => {
    if (!isOpen(exercise)) return [];
    const repeat = progress[exercise.id] !== undefined;
    const step: Step = { kind: 'exercise', item, exercise, repeat };
    const isFirst = !seen.has(item);
    seen.add(item);
    return isFirst && (needsCard(item) || needsWordCard(item))
      ? [{ kind: 'lesson', item }, step]
      : [step];
  });
}

function advance(steps: readonly Step[]): SessionState {
  const [step, ...rest] = steps;
  if (!step) return { phase: 'summary' };
  return step.kind === 'lesson'
    ? { phase: 'lesson', step, rest }
    : { phase: 'answering', step, rest };
}

/** About the same kanji or word, or about a word and a kanji it is written with. */
function isRelated(a: ExerciseStep, b: ExerciseStep): boolean {
  if (a.item.itemType === b.item.itemType) return a.item.itemId === b.item.itemId;
  const [word, kanji] = a.item.itemType === 'word' ? [a, b] : [b, a];
  return word.exercise.spec.prompt.text.includes(kanji.item.itemId);
}

const exercisesIn = (steps: readonly Step[]) => steps.filter((step) => step.kind === 'exercise');

/**
 * The place for an exercise that should have `usual` others before it: the nearest from there on
 * without a related neighbour, else the nearest before it, not before `min`, else `usual` itself.
 */
function freePlace(steps: readonly Step[], step: ExerciseStep, usual: number, min: number): number {
  const others = exercisesIn(steps);
  const isFree = (place: number) =>
    ![others[place - 1], others[place]].some((other) => other && isRelated(step, other));
  for (let place = usual; place <= others.length; place++) if (isFree(place)) return place;
  for (let place = usual - 1; place >= min; place--) if (isFree(place)) return place;
  return usual;
}

/** Puts a step right behind the `count`-th exercise: never between a card and its question. */
function insertBehind(steps: readonly Step[], count: number, step: Step): Step[] {
  let at = 0;
  for (let left = count; left > 0; at++) if (steps[at]!.kind === 'exercise') left--;
  return [...steps.slice(0, at), step, ...steps.slice(at)];
}

/**
 * Puts a missed exercise back, after five other exercises or at the end, and not next to a related
 * one if another place is free (the same rule as `putBack` in `sim`). The typed exercise that follows a missed choice waits too, with as many others in between as before: nobody types a
 * meaning before choosing it right.
 */
function putBack(missed: ExerciseStep, rest: readonly Step[]): Step[] {
  const isSame = (step: Step): step is ExerciseStep =>
    step.kind === 'exercise' && step.item === missed.item;
  const others = rest.filter((step) => !isSame(step));
  const usual = Math.min(REPEAT_AFTER, exercisesIn(others).length);
  const at = freePlace(others, missed, usual, 1);
  const steps = insertBehind(others, at, { ...missed, repeat: true });

  const typed = rest.find(isSame);
  if (!typed) return steps;
  const between = exercisesIn(rest).indexOf(typed);
  const typedUsual = Math.min(at + 1 + between, exercisesIn(steps).length);
  const typedAt = between === 0 ? typedUsual : freePlace(steps, typed, typedUsual, at + 1);
  return insertBehind(steps, typedAt, typed);
}

/** The feedback on an answer, and whether its question returns. */
function withVerdict(
  step: ExerciseStep,
  { answerKey, response, graded, waiting }: Omit<Feedback, 'correct' | 'returns'>,
  correct: boolean,
): SessionState {
  // A choice returns until it is right; a typed answer only once: for an item in Learning
  // every miss makes later reviews more frequent (W08-6 Q1a). Once graduated, the repeat is only
  // practice (W09-5).
  const returns = !correct && (step.exercise.spec.input === 'choice' || !step.repeat);
  return {
    phase: 'feedback',
    step,
    rest: returns ? putBack(step, waiting) : waiting,
    feedback: { answerKey, response, graded, waiting, correct, returns },
  };
}

export function sessionReducer(state: SessionState, action: SessionAction): SessionState {
  switch (action.type) {
    case 'loaded':
      if (state.phase !== 'loading') return state;
      return action.session.status === 'active'
        ? advance(stepsOf(action.session))
        : { phase: 'summary' };
    case 'answered': {
      if (state.phase !== 'answering') return state;
      const { step, rest } = state;
      const { answerKey, response } = action;
      const graded = grade(step.exercise.spec.key, response);
      const correct = graded.result === 'correct';
      return withVerdict(step, { answerKey, response, graded, waiting: rest }, correct);
    }
    case 'confirmed':
      if (state.phase !== 'feedback' || state.feedback.answerKey !== action.answerKey) return state;
      if (state.feedback.correct === action.correct) return state;
      return withVerdict(state.step, state.feedback, action.correct);
    case 'skipped':
      if (state.phase !== 'lesson' || state.step.item !== action.item) return state;
      return advance(state.rest.filter((step) => step.item !== action.item));
    case 'continued':
      return state.phase === 'lesson' || state.phase === 'feedback' ? advance(state.rest) : state;
  }
}

/** Exercises still to answer, the one on the screen included until it is answered. */
export function exercisesLeft(state: SessionState): number {
  if (state.phase === 'loading' || state.phase === 'summary') return 0;
  const waiting = state.rest.filter((step) => step.kind === 'exercise').length;
  return state.phase === 'answering' ? waiting + 1 : waiting;
}
