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
  | { readonly type: 'continued' };

export const initialState: SessionState = { phase: 'loading' };

/** A missed exercise returns after this many others (drills.md 6.6). */
export const REPEAT_AFTER = 5;

/** What is still to do. After a reload that leaves out what was answered before. */
function stepsOf({ items, progress }: StudySession): Step[] {
  return items.flatMap((item): Step[] => {
    const open = item.exercises.filter(({ id, spec }) => {
      const done = progress[id];
      return !done || (spec.input === 'choice' && !done.correct);
    });
    if (open.length === 0) return [];
    const steps = open.map((exercise): Step => ({
      kind: 'exercise',
      item,
      exercise,
      repeat: progress[exercise.id] !== undefined,
    }));
    const isNew = open.length === item.exercises.length;
    return item.lessonCard && isNew ? [{ kind: 'lesson', item }, ...steps] : steps;
  });
}

function advance(steps: readonly Step[]): SessionState {
  const [step, ...rest] = steps;
  if (!step) return { phase: 'summary' };
  return step.kind === 'lesson'
    ? { phase: 'lesson', step, rest }
    : { phase: 'answering', step, rest };
}

/**
 * Puts a missed exercise back, after five other exercises or at the end. What follows it for the
 * same item waits too: nobody types a meaning before choosing it right.
 */
function putBack(missed: ExerciseStep, rest: readonly Step[]): Step[] {
  const isSame = (step: Step) => step.kind === 'exercise' && step.item === missed.item;
  const others = rest.filter((step) => !isSame(step));
  const returning: Step[] = [{ ...missed, repeat: true }, ...rest.filter(isSame)];
  let exercises = 0;
  // Right after an exercise, so never between a lesson card and its question.
  const after = others.findIndex(
    (step) => step.kind === 'exercise' && ++exercises === REPEAT_AFTER,
  );
  const at = after === -1 ? others.length : after + 1;
  return [...others.slice(0, at), ...returning, ...others.slice(at)];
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
