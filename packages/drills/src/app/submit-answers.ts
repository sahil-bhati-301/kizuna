import {
  createFixedClock,
  GoneError,
  NotFoundError,
  type DomainEvent,
  type EventDeps,
} from '@kizuna/kernel';
import type { UserTx } from '@kizuna/kernel/db';
import {
  clampOccurredAt,
  exposureRepo,
  recordReviews,
  reviewIdempotencyRepo,
  startTraces,
  traceRepo,
  type Learner,
  type ReviewAnswer,
  type Stage,
} from '@kizuna/memory';
import {
  acceptedAnswers,
  exercisesById,
  isPractice,
  judge,
  type PlacedExercise,
  type SubmittedAnswer,
} from '../domain/answers.js';
import type { PlannedItem } from '../domain/planner.js';
import { itemKey } from '../domain/select.js';
import { addToProgress, type SavedAnswer } from '../domain/progress.js';
import { acceptsAnswers } from '../domain/windows.js';
import { GRADER_VERSION } from '../grading/index.js';
import { hashSpec } from '../infra/exercise-spec-repo.js';
import { sessionRepo, type SessionRecord } from '../infra/session-repo.js';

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
 * The trace IDs of the new items in a batch, by `itemKey`. An item starts only for an answer whose
 * key is unused, so a refused answer never counts as a kanji learned today.
 */
async function startNewItems(
  tx: UserTx,
  deps: EventDeps,
  learner: Learner,
  sessionId: string,
  answers: readonly (PlacedExercise & { readonly answer: SubmittedAnswer })[],
): Promise<ReadonlyMap<string, string>> {
  const fresh = answers.filter(({ item }) => item.traceId === null);
  if (fresh.length === 0) return new Map();
  const used = await reviewIdempotencyRepo.listUsed(
    tx,
    fresh.map(({ answer }) => answer.idempotencyKey),
  );
  const toStart = fresh.filter(({ answer }) => !used.has(answer.idempotencyKey));
  if (toStart.length > 0)
    await startTraces(
      tx,
      deps,
      learner,
      toStart.map(({ item }) => item),
      { sessionId },
    );
  const traces = await traceRepo.getByItems(
    tx,
    fresh.map(({ item }) => item),
  );
  return new Map(traces.map((t) => [itemKey(t), t.id]));
}

/**
 * Saves that the cards of items taught again were shown: once for each kanji or word, with the first
 * answer to one of its items taught again (W10-5). The time is the session's start, so that the
 * order of arrival does not matter. The caller holds the session's lock.
 */
async function saveCardsShownAgain(
  tx: UserTx,
  { newId }: Pick<EventDeps, 'newId'>,
  { id: sessionId, startedAt, plan, progress }: SessionRecord,
  saved: readonly SavedAnswer[],
): Promise<void> {
  const nowAnswered = new Set(saved.map((a) => a.exerciseId));
  const shownBefore = new Set<string>();
  const shownNow = new Map<string, Pick<PlannedItem, 'itemType' | 'itemId'>>();
  for (const { itemType, itemId, reason, exercises } of plan.items) {
    if (reason !== 'RETEACH') continue;
    const key = JSON.stringify([itemType, itemId]);
    if (exercises.some((e) => progress[e.id])) shownBefore.add(key);
    if (exercises.some((e) => nowAnswered.has(e.id))) shownNow.set(key, { itemType, itemId });
  }
  for (const [key, item] of shownNow)
    if (!shownBefore.has(key))
      await exposureRepo.insert(tx, {
        id: newId(),
        ...item,
        kind: 'lesson',
        sessionId,
        occurredAt: startedAt,
      });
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
  // One receive time for the whole batch: progress and memory must clamp to the same moment.
  const clock = createFixedClock(receivedAt);
  const { startedAt } = session;
  if (!acceptsAnswers(startedAt, receivedAt))
    throw new GoneError('This session is too old: its answers can no longer be saved.');

  const placed = exercisesById(session.plan);
  const outcomeOf = new Map<SubmittedAnswer, AnswerOutcome>();
  const reject = (answer: SubmittedAnswer, reason: 'unknown_exercise' | 'key_reused') => {
    const { idempotencyKey, exerciseId } = answer;
    outcomeOf.set(answer, { idempotencyKey, exerciseId, status: 'rejected', reason });
  };

  /** Within the batch a key belongs to the item it is first sent with. */
  const itemOfKey = new Map<string, string>();
  const placedAnswers = answers.flatMap((answer) => {
    const place = placed.get(answer.exerciseId);
    if (!place) {
      reject(answer, 'unknown_exercise');
      return [];
    }
    const key = itemKey(place.item);
    const owner = itemOfKey.get(answer.idempotencyKey) ?? key;
    itemOfKey.set(answer.idempotencyKey, owner);
    if (owner !== key) {
      reject(answer, 'key_reused');
      return [];
    }
    return [{ answer, ...place }];
  });

  const newTraceIds = await startNewItems(
    tx,
    { ...deps, clock },
    learner,
    session.id,
    placedAnswers,
  );
  const known = placedAnswers.flatMap(({ answer, item, exercise }) => {
    const traceId = item.traceId ?? newTraceIds.get(itemKey(item));
    // No trace and nothing started: every answer to this item had a key from elsewhere.
    if (traceId === undefined) {
      reject(answer, 'key_reused');
      return [];
    }
    return [{ answer, item, exercise, traceId }];
  });

  const reviews = known.map(({ answer, item, exercise, traceId }): ReviewAnswer => {
    const { spec } = exercise;
    return {
      idempotencyKey: answer.idempotencyKey,
      traceId,
      mode: spec.input === 'choice' ? 'mc' : 'typed',
      practice: isPractice(item, answer),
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
    { clock, newId: deps.newId, engineVersions },
    learner,
    { sessionId: session.id, sessionStartedAt: startedAt, answers: reviews },
  );

  const saved: SavedAnswer[] = [];
  known.forEach(({ answer, exercise, traceId }, i) => {
    const { idempotencyKey, exerciseId } = answer;
    const outcome = recorded[i]!;
    if (outcome.status === 'unknown_trace')
      throw new Error('memory_trace: a planned trace is missing');
    const { status, correct, stage, reviewAt } = outcome;
    if (outcome.traceId !== traceId) {
      reject(answer, 'key_reused');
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
  if (saved.length > 0) {
    await saveCardsShownAgain(tx, deps, session, saved);
    await sessionRepo.setProgress(tx, session.id, addToProgress(session.progress, saved));
  }

  return { outcomes: answers.map((answer) => outcomeOf.get(answer)!), events };
}
