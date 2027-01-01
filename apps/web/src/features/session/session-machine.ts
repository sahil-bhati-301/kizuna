import { grade, type AnswerResponse, type GradedAnswer } from '@kizuna/drills/grading';
import { paceNext, putBack, returns, type SessionStep } from '@kizuna/drills/session';
import type { StudySession } from '../../shared/api';

// The session as a typed reducer (web.md 7.1): no clock, no network, no UI.

export type SessionItem = StudySession['items'][number];
export type SessionExercise = SessionItem['exercises'][number];

interface LessonStep extends SessionStep {
  readonly kind: 'lesson';
  readonly item: SessionItem;
  readonly input: 'card';
}
export interface ExerciseStep extends SessionStep {
  readonly kind: 'exercise';
  readonly item: SessionItem;
  readonly exercise: SessionExercise;
  readonly input: 'choice' | 'typed';
}
export type Step = LessonStep | ExerciseStep;

/** Why a step is there. `RELEARN`, a repeat in this session, is not in the plan. */
export const reasonOf = (step: Step): SessionItem['reason'] | 'RELEARN' =>
  step.kind === 'exercise' && step.repeat ? 'RELEARN' : step.item.reason;

export interface Feedback {
  /** The idempotency key of the answer on the screen: the server's reply names it. */
  readonly answerKey: string;
  readonly response: AnswerResponse;
  readonly graded: GradedAnswer;
  /** The browser's verdict on that answer, until the server says otherwise. */
  readonly correct: boolean;
  /**
   * The first answer of this showing: the same one, or the one before the second try. Only it
   * decides whether the question returns.
   */
  readonly first: { readonly answerKey: string; readonly correct: boolean };
  /** The answer is a second try, after another real reading (W11-1). */
  readonly secondTry: boolean;
  /** The question comes back later in this session. */
  readonly returns: boolean;
  /** The steps that waited before this answer, to plan again if the server disagrees. */
  readonly waiting: readonly Step[];
}

/** An answer that was another real reading of the word. */
export interface FirstTry {
  readonly answerKey: string;
  readonly response: AnswerResponse;
  readonly graded: GradedAnswer;
}

/** What `paceNext` has to know about the session so far. */
interface Pace {
  /** Right or wrong for the first answers to questions shown for the first time. */
  readonly recent: readonly boolean[];
  /** The questions shown so far, in order. */
  readonly shown: readonly ExerciseStep[];
  /** The question on the screen was brought forward. */
  readonly easier: boolean;
}

export type SessionState =
  | { readonly phase: 'loading' }
  | {
      readonly phase: 'lesson';
      readonly step: LessonStep;
      readonly rest: readonly Step[];
      readonly pace: Pace;
    }
  | {
      readonly phase: 'answering';
      readonly step: ExerciseStep;
      readonly rest: readonly Step[];
      readonly pace: Pace;
    }
  /** The same question once more, at once: the first answer was another real reading (W11-1). */
  | {
      readonly phase: 'retrying';
      readonly step: ExerciseStep;
      readonly rest: readonly Step[];
      readonly pace: Pace;
      readonly firstTry: FirstTry;
    }
  | {
      readonly phase: 'feedback';
      readonly step: ExerciseStep;
      readonly rest: readonly Step[];
      readonly pace: Pace;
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
    const step: Step = {
      kind: 'exercise',
      item,
      exercise,
      input: exercise.spec.input,
      repeat,
      ...(item.recall !== undefined && { recall: item.recall }),
    };
    const isFirst = !seen.has(item);
    seen.add(item);
    return isFirst && (needsCard(item) || needsWordCard(item))
      ? [{ kind: 'lesson', item, input: 'card', repeat: false }, step]
      : [step];
  });
}

function advance(steps: readonly Step[], pace: Pace): SessionState {
  const [step, ...rest] = steps;
  if (!step) return { phase: 'summary' };
  return step.kind === 'lesson'
    ? { phase: 'lesson', step, rest, pace }
    : { phase: 'answering', step, rest, pace };
}

/** About the same kanji or word, or about a word and a kanji it is written with. */
function isRelated({ item: a }: Step, { item: b }: Step): boolean {
  if (a.itemType === b.itemType) return a.itemId === b.itemId;
  const [word, kanji] = a.itemType === 'word' ? [a, b] : [b, a];
  return word.exercises.some(({ spec }) => spec.prompt.text.includes(kanji.itemId));
}

/** The feedback on an answer. The first answer of the showing says whether its question returns. */
function showFeedback(
  { step, pace }: { readonly step: ExerciseStep; readonly pace: Pace },
  { waiting, ...answer }: Omit<Feedback, 'returns'>,
): SessionState {
  const isBack = returns(step, answer.first.correct);
  return {
    phase: 'feedback',
    step,
    rest: isBack ? putBack<Step>(step, waiting, isRelated) : waiting,
    pace,
    feedback: { ...answer, waiting, returns: isBack },
  };
}

/** The feedback on a first answer, by the verdict on it. */
const showFirst = (
  state: { readonly step: ExerciseStep; readonly pace: Pace },
  { answerKey, response, graded }: FirstTry,
  correct: boolean,
  waiting: readonly Step[],
): SessionState =>
  showFeedback(state, {
    ...{ answerKey, response, graded, correct, waiting },
    first: { answerKey, correct },
    secondTry: false,
  });

/** The server's verdict on an answer, which may come late or differ from the browser's. */
function confirm(state: SessionState, answerKey: string, correct: boolean): SessionState {
  if (state.phase === 'retrying') {
    const { firstTry, rest } = state;
    // Right after all: there is nothing left to try.
    return correct && firstTry.answerKey === answerKey
      ? showFirst(state, firstTry, true, rest)
      : state;
  }
  if (state.phase !== 'feedback') return state;
  const { feedback } = state;
  const { first, secondTry } = feedback;
  if (!secondTry) {
    if (feedback.answerKey !== answerKey || feedback.correct === correct) return state;
    return showFirst(state, feedback, correct, feedback.waiting);
  }
  // Once the first answer is right, the second does not matter any more.
  if (first.correct) return state;
  if (first.answerKey === answerKey)
    return correct
      ? showFeedback(state, { ...feedback, correct, first: { answerKey, correct } })
      : state;
  if (feedback.answerKey !== answerKey || feedback.correct === correct) return state;
  return showFeedback(state, { ...feedback, correct });
}

/** On to the next question: after many misses an easier one, if there is one (drills.md 6.6). */
function goOn(state: Extract<SessionState, { phase: 'feedback' }>): SessionState {
  const { step, rest, pace, feedback } = state;
  const recent = step.repeat ? pace.recent : [...pace.recent, feedback.first.correct];
  const shown = [...pace.shown, step];
  const { waiting, easier } = paceNext<Step>({
    waiting: rest,
    recent,
    shown,
    lastWasEasier: pace.easier,
    isRelated,
  });
  return advance(waiting, { recent, shown, easier });
}

export function sessionReducer(state: SessionState, action: SessionAction): SessionState {
  switch (action.type) {
    case 'loaded':
      if (state.phase !== 'loading') return state;
      return action.session.status === 'active'
        ? advance(stepsOf(action.session), { recent: [], shown: [], easier: false })
        : { phase: 'summary' };
    case 'answered': {
      if (state.phase !== 'answering' && state.phase !== 'retrying') return state;
      const { step, rest, pace } = state;
      const { answerKey, response } = action;
      const graded = grade(step.exercise.spec.key, response);
      const answer = { answerKey, response, graded };
      const correct = graded.result === 'correct';
      if (state.phase === 'retrying')
        return showFeedback(state, {
          ...{ ...answer, correct, waiting: rest },
          first: { answerKey: state.firstTry.answerKey, correct: false },
          secondTry: true,
        });
      if (graded.result === 'alt_valid')
        return { phase: 'retrying', step, rest, pace, firstTry: answer };
      return showFirst(state, answer, correct, rest);
    }
    case 'confirmed':
      return confirm(state, action.answerKey, action.correct);
    case 'skipped':
      if (state.phase !== 'lesson' || state.step.item !== action.item) return state;
      return advance(
        state.rest.filter((step) => step.item !== action.item),
        state.pace,
      );
    case 'continued':
      if (state.phase === 'feedback') return goOn(state);
      return state.phase === 'lesson' ? advance(state.rest, state.pace) : state;
  }
}

/**
 * For playing kept answers again: the question with this exercise, without its card. It is the next
 * one, unless another tab had another order. Null if it is not asked any more.
 */
export function showNow(state: SessionState, exerciseId: string): SessionState | null {
  if (state.phase !== 'lesson' && state.phase !== 'answering') return null;
  const steps: readonly Step[] = [state.step, ...state.rest];
  const step = steps.find((s) => s.kind === 'exercise' && s.exercise.id === exerciseId);
  if (!step) return null;
  const others = steps.filter((s) => s !== step && !(s.kind === 'lesson' && s.item === step.item));
  return advance([step, ...others], state.pace);
}

/** Exercises still to answer, the one on the screen included until it is answered. */
export function exercisesLeft(state: SessionState): number {
  if (state.phase === 'loading' || state.phase === 'summary') return 0;
  const waiting = state.rest.filter((step) => step.kind === 'exercise').length;
  return state.phase === 'answering' || state.phase === 'retrying' ? waiting + 1 : waiting;
}
