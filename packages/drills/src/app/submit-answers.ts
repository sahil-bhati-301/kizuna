import { GoneError, NotFoundError, type DomainEvent, type EventDeps } from '@kizuna/kernel';
import type { UserTx } from '@kizuna/kernel/db';
import {
  clampOccurredAt,
  recordReviews,
  startTraces,
  type Learner,
  type ReviewAnswer,
  type Stage,
} from '@kizuna/memory';
import {
  acceptedAnswers,
  exercisesById,
  itemKey,
  judge,
  type PlacedExercise,
  type SubmittedAnswer,
} from '../domain/answers.js';
import { addToProgress, type SavedAnswer } from '../domain/progress.js';
import { acceptsAnswers } from '../domain/windows.js';
import { GRADER_VERSION } from '../grading/index.js';
import { hashSpec } from '../infra/exercise-spec-repo.js';
import { sessionRepo } from '../infra/session-repo.js';

interface AnswerRef {
  readonly idempotencyKey: string;
  readonly exerciseId: string;
}

export type AnswerOutcome =
  | (AnswerRef & {
      /** `duplicate`: the key was saved before; `correct` is what was saved then. */
      readonly status: 'recorded' | 'duplicate';
      readonly correct: boolean;
      /** What counts as right, to show the learner. */
      readonly accepted: readonly string[];
      /** `stage` and `reviewAt`: the item as it is after the whole batch. */
      readonly stage: Stage;
      readonly reviewAt: Date;
    })
  | (AnswerRef & {
      readonly status: 'rejected';
      /**
       * `unknown_exercise`: not in this session's plan. `key_reused`: the key belongs to an answer
       * about another item. Nothing was saved for it; sending it again gives the same.
       */
      readonly reason: 'unknown_exercise' | 'key_reused';
    });

export interface SubmitAnswersResult {
  /** One per answer, in the order given. */
  readonly outcomes: readonly AnswerOutcome[];
  /** Write them to the outbox in the same transaction. */
  readonly events: readonly DomainEvent[];
}

/**
 * Grades a batch of answers against the session's stored exercises and saves each exactly once, on
 * the caller's transaction (W08-6). The first answer to a new item starts its trace. Answers are
 * also accepted after completion; the summary then stays as it was (Q2a). READ COMMITTED only.
 *
 * Lock order: the session row, new traces, then the order of `recordReviews`.
 */
export async function submitAnswers(
  tx: UserTx,
  deps: EventDeps,
  learner: Learner,
  sessionId: string,
  answers: readonly SubmittedAnswer[],
): Promise<SubmitAnswersResult> {
  const session = await sessionRepo.lockById(tx, sessionId);
  if (!session) throw new NotFoundError('No such session.');
  const receivedAt = deps.clock.now();
  const { startedAt } = session;
  if (!acceptsAnswers(startedAt, receivedAt))
    throw new GoneError('This session is too old: its answers can no longer be saved.');

  const placed = exercisesById(session.plan);
  const known = answers.flatMap((answer) => {
    const place = placed.get(answer.exerciseId);
    return place ? [{ answer, ...place }] : [];
  });

  const newItems = known.flatMap(({ item }) => (item.traceId === null ? [item] : []));
  const started =
    newItems.length > 0 ? await startTraces(tx, deps, learner, newItems, { sessionId }) : null;
  const newTraceIds = new Map(
    [...(started?.created ?? []), ...(started?.existing ?? [])].map((t) => [itemKey(t), t.id]),
  );
  const traceIdOf = ({ item }: PlacedExercise): string => {
    const id = item.traceId ?? newTraceIds.get(itemKey(item));
    if (id === undefined) throw new Error('memory_trace: a started trace is missing');
    return id;
  };

  const reviews = known.map(({ answer, item, exercise }): ReviewAnswer => {
    const { spec } = exercise;
    return {
      idempotencyKey: answer.idempotencyKey,
      traceId: traceIdOf({ item, exercise }),
      mode: spec.input === 'choice' ? 'mc' : 'typed',
      occurredAt: answer.occurredAt,
      exerciseType: spec.type,
      exerciseSpecHash: hashSpec(spec),
      ...judge(exercise, answer.response),
      attempt: answer.attempt,
      hints: answer.hints,
      latencyMs: answer.latencyMs,
      confusedWith: null,
      experimentArm: null,
    };
  });
  const engineVersions = { grader: GRADER_VERSION, planner: session.plannerVersion };
  const { outcomes: recorded, events } = await recordReviews(
    tx,
    { clock: deps.clock, newId: deps.newId, engineVersions },
    learner,
    { sessionId, sessionStartedAt: startedAt, answers: reviews },
  );

  const saved: SavedAnswer[] = [];
  const outcomeOf = new Map<SubmittedAnswer, AnswerOutcome>();
  known.forEach(({ answer, exercise }, i) => {
    const { idempotencyKey, exerciseId } = answer;
    const outcome = recorded[i]!;
    if (outcome.status === 'unknown_trace')
      throw new Error('memory_trace: a planned trace is missing');
    const { status, correct, stage, reviewAt } = outcome;
    if (outcome.traceId !== reviews[i]!.traceId) {
      outcomeOf.set(answer, {
        idempotencyKey,
        exerciseId,
        status: 'rejected',
        reason: 'key_reused',
      });
      return;
    }
    if (status === 'recorded')
      saved.push({
        exerciseId,
        occurredAt: clampOccurredAt(answer.occurredAt, { receivedAt, sessionStartedAt: startedAt }),
        correct,
        clean: outcome.grade === 'good',
        graduated: outcome.graduated,
      });
    const accepted = acceptedAnswers(exercise);
    outcomeOf.set(answer, {
      idempotencyKey,
      exerciseId,
      status,
      correct,
      accepted,
      stage,
      reviewAt,
    });
  });
  if (saved.length > 0)
    await sessionRepo.setProgress(tx, sessionId, addToProgress(session.progress, saved));

  const outcomes = answers.map(
    (answer): AnswerOutcome =>
      outcomeOf.get(answer) ?? {
        idempotencyKey: answer.idempotencyKey,
        exerciseId: answer.exerciseId,
        status: 'rejected',
        reason: 'unknown_exercise',
      },
  );
  return { outcomes, events };
}
