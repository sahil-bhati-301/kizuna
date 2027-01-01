import {
  ConflictError,
  createEvent,
  NotFoundError,
  type DomainEvent,
  type EventDeps,
} from '@kizuna/kernel';
import type { UserTx } from '@kizuna/kernel/db';
import { getSnapshot, type Learner } from '@kizuna/memory';
import { itemKey } from '../domain/select.js';
import { skippedBy } from '../domain/skipped.js';
import { summarise, type SessionSummary } from '../domain/summary.js';
import { canResume } from '../domain/windows.js';
import { sessionRepo } from '../infra/session-repo.js';

/** Payload of `SessionCompleted` (schema in @kizuna/contracts, schemaVersion 1). Times are ISO. */
export interface SessionCompletedPayload extends Omit<
  SessionSummary,
  'items' | 'wordsStarted' | 'kanjiSkipped'
> {
  readonly userId: string;
  readonly sessionId: string;
  readonly mode: 'daily';
  readonly startedAt: string;
  readonly completedAt: string;
}

export interface CompleteSessionResult {
  readonly completedAt: Date;
  readonly summary: SessionSummary;
  /** Null on a repeat. Write it to the outbox in the same transaction. */
  readonly event: DomainEvent<'SessionCompleted', SessionCompletedPayload> | null;
}

/**
 * Finishes a session, with or without unanswered exercises, and stores its summary, on the
 * caller's transaction (W08-6). A repeat returns the stored summary and no event. An unfinished
 * session older than 7 days is a `ConflictError`. READ COMMITTED only.
 */
export async function completeSession(
  tx: UserTx,
  deps: EventDeps,
  learner: Learner,
  sessionId: string,
): Promise<CompleteSessionResult> {
  const session = await sessionRepo.lockById(tx, sessionId);
  if (!session) throw new NotFoundError('No such session.');
  if (session.completedAt && session.summary)
    return {
      completedAt: session.completedAt,
      // Older summaries have no `wordsStarted` (before W10-2) or `kanjiSkipped` (before W10-6).
      summary: {
        ...session.summary,
        wordsStarted: session.summary.wordsStarted ?? 0,
        kanjiSkipped: session.summary.kanjiSkipped ?? 0,
      },
      event: null,
    };
  const now = deps.clock.now();
  if (!canResume(session.startedAt, now))
    throw new ConflictError('This session has expired and can no longer be completed.');

  const { traces } = await getSnapshot(tx, now, learner);
  const reviewAt = new Map(traces.map((t) => [itemKey(t), t.reviewAt]));
  const summary = summarise(
    session.plan,
    session.progress,
    (item) => reviewAt.get(itemKey(item)) ?? null,
    skippedBy(traces),
  );
  await sessionRepo.complete(tx, session.id, now, summary);

  const event = createEvent(deps, 'SessionCompleted', {
    userId: learner.userId,
    sessionId: session.id,
    mode: session.mode,
    startedAt: session.startedAt.toISOString(),
    completedAt: now.toISOString(),
    answers: summary.answers,
    exercisesAnswered: summary.exercisesAnswered,
    firstTryCorrect: summary.firstTryCorrect,
    kanjiStarted: summary.kanjiStarted,
    kanjiGraduated: summary.kanjiGraduated,
  } satisfies SessionCompletedPayload);
  return { completedAt: now, summary, event };
}
