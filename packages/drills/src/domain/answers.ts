import { grade, type AnswerResponse } from '../grading/index.js';
import type { PlannedExercise, PlannedItem, SessionPlan } from './planner.js';

/** One answer as the browser reports it. It never says whether the answer was right. */
export interface SubmittedAnswer {
  readonly idempotencyKey: string;
  readonly exerciseId: string;
  /** The client's time. */
  readonly occurredAt: Date;
  readonly response: AnswerResponse;
  /**
   * The try within one showing of the exercise. An exercise shown again later in the session
   * starts at 1 again; 2 is the second try on the spot after another real reading, which is
   * practice (W11-1).
   */
  readonly attempt: number;
  readonly hints: number;
  readonly latencyMs: number;
  /** The question was already answered in this session. Absent means false. */
  readonly repeat?: boolean | undefined;
}

export interface JudgedAnswer {
  readonly result: 'correct' | 'wrong' | 'dont_know';
  readonly errorClasses: readonly string[];
  readonly responseRaw: string | null;
  readonly responseNorm: string | null;
}

/** Postgres cannot store the NUL character in text. */
const storable = (text: string): string => text.replaceAll('\0', '');

/** The server's own verdict: the same function on the same key as in the browser. */
export function judge({ spec }: PlannedExercise, response: AnswerResponse): JudgedAnswer {
  const { result, normalised } = grade(spec.key, response);
  const raw =
    response.kind === 'text'
      ? response.text
      : response.kind === 'choice'
        ? response.optionId
        : null;
  return {
    // A miss, although the learner may try again on the spot (W11-1); the class keeps them apart.
    result: result === 'alt_valid' ? 'wrong' : result,
    errorClasses: result === 'alt_valid' ? ['R_ALT_VALID'] : [],
    responseRaw: raw === null ? null : storable(raw),
    responseNorm: raw === null ? null : storable(normalised),
  };
}

/** What to show as the right answer: the meanings or readings that count, or the option's text. */
export function acceptedAnswers({ spec }: PlannedExercise): readonly string[] {
  if (spec.input === 'typed') return spec.key.accept;
  const { correctOptionId } = spec.key;
  return spec.options.filter((o) => o.id === correctOptionId).map((o) => o.text);
}

export interface PlacedExercise {
  readonly item: PlannedItem;
  readonly exercise: PlannedExercise;
}

/**
 * Whether an answer is practice, which does not change the schedule: a second try on the spot, whose
 * first try has counted as missed (W11-1), or a repeat of an item that had graduated when the session
 * was planned (W09-5 Q1a). It looks at nothing else, so the order in which answers arrive does not
 * matter.
 */
export const isPractice = (
  item: Pick<PlannedItem, 'graduated'>,
  { repeat, attempt }: Pick<SubmittedAnswer, 'repeat' | 'attempt'>,
): boolean => attempt > 1 || (repeat === true && item.graduated === true);

/** The plan's exercises by their ID. */
export const exercisesById = (plan: SessionPlan): ReadonlyMap<string, PlacedExercise> =>
  new Map(
    plan.items.flatMap((item) =>
      item.exercises.map((exercise) => [exercise.id, { item, exercise }] as const),
    ),
  );
