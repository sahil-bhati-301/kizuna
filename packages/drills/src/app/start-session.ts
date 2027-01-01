import type { ReleaseIndex } from '@kizuna/content';
import { NotFoundError, type Clock } from '@kizuna/kernel';
import type { UserTx } from '@kizuna/kernel/db';
import { getAnswerSpeeds, getSnapshot, traceRepo } from '@kizuna/memory';
import { PLANNER_VERSION, planSession, type PlannedItem } from '../domain/planner.js';
import type { PlannerConfig } from '../domain/select.js';
import { skippedBy, withoutItems } from '../domain/skipped.js';
import { canResume } from '../domain/windows.js';
import { putSpecs } from '../infra/exercise-spec-repo.js';
import type { SessionProgress } from '../domain/progress.js';
import { sessionRepo, type SessionRecord } from '../infra/session-repo.js';

export interface StartSessionDeps {
  readonly clock: Clock;
  readonly newId: () => string;
  /** An unsigned 32-bit number, new for every session and stored with it. */
  readonly newSeed: () => number;
  readonly content: ReleaseIndex;
}

/** What the plan needs to know about the learner; `apps/server` gets it from `account`. */
export interface StudyLearner extends Pick<
  PlannerConfig,
  'newPerDayMax' | 'learningDay' | 'retention'
> {
  /** Minutes a day, or every due item. */
  readonly dailyGoal: number | 'clear-all-due';
}

export interface StartSessionRequest {
  readonly idempotencyKey: string;
  readonly mode: 'daily';
  /** Default: the daily goal. */
  readonly budgetMinutes?: number | undefined;
}

export interface SessionView {
  readonly id: string;
  readonly mode: 'daily';
  readonly status: 'active' | 'completed' | 'expired';
  readonly startedAt: Date;
  readonly completedAt: Date | null;
  /** Empty once expired. Without the new kanji that the learner said they knew (W10-6). */
  readonly items: readonly PlannedItem[];
  /** Exercise IDs in the order to show them; absent for a session planned without one. */
  readonly order?: readonly string[];
  readonly progress: SessionProgress;
}

export interface StartSessionResult {
  /** Null when there is nothing to study; then nothing was stored. */
  readonly session: SessionView | null;
  /** Without a session: when the next review is, or null if none is planned. */
  readonly nextReviewAt: Date | null;
}

async function viewOf(tx: UserTx, record: SessionRecord, now: Date): Promise<SessionView> {
  const { id, mode, startedAt, completedAt, plan, progress } = record;
  const fresh = plan.items.filter((item) => item.reason === 'NEW');
  const traces = fresh.length === 0 ? [] : await traceRepo.getByItems(tx, fresh);
  const { items, order } = withoutItems(plan, skippedBy(traces));
  const expired = record.status === 'active' && !canResume(startedAt, now);
  return {
    id,
    mode,
    status: expired ? 'expired' : record.status,
    startedAt,
    completedAt,
    items: expired ? [] : items,
    ...(order && { order: expired ? [] : order }),
    progress,
  };
}

/**
 * Plans a session and stores it with its exercise specs, on the caller's transaction. The same key
 * returns the session it made before, also when two requests come at once: the second waits for the
 * first. An unfinished earlier session stays as it is (W08-3 Q5a). READ COMMITTED only.
 */
export async function startSession(
  tx: UserTx,
  deps: StartSessionDeps,
  learner: StudyLearner,
  { idempotencyKey, mode, budgetMinutes }: StartSessionRequest,
): Promise<StartSessionResult> {
  const now = deps.clock.now();
  const earlier = await sessionRepo.getByKey(tx, idempotencyKey);
  if (earlier) return { session: await viewOf(tx, earlier, now), nextReviewAt: null };

  const secondsOf = (goal: StudyLearner['dailyGoal']) =>
    goal === 'clear-all-due' ? null : goal * 60;
  const budgetSeconds = secondsOf(budgetMinutes ?? learner.dailyGoal);
  const seed = deps.newSeed();
  const snapshot = await getSnapshot(tx, now, learner);
  const config: PlannerConfig = {
    ...learner,
    budgetSeconds,
    dailyGoalSeconds: secondsOf(learner.dailyGoal),
    speeds: await getAnswerSpeeds(tx),
  };
  const plan = planSession(snapshot, deps.content, config, now, seed);
  if (plan.items.length === 0) {
    const later = snapshot.traces.map((t) => t.reviewAt.getTime()).filter((t) => t > now.getTime());
    return {
      session: null,
      nextReviewAt: later.length > 0 ? new Date(later.reduce((a, b) => Math.min(a, b))) : null,
    };
  }

  await putSpecs(
    tx,
    plan.items.flatMap((item) => item.exercises.map((e) => e.spec)),
  );
  await sessionRepo.insertNew(tx, {
    id: deps.newId(),
    idempotencyKey,
    mode,
    budgetSeconds,
    plan,
    seed,
    plannerVersion: PLANNER_VERSION,
    startedAt: now,
  });
  // Read back: another request with this key may have stored its own plan first.
  const stored = await sessionRepo.getByKey(tx, idempotencyKey);
  if (!stored) throw new Error('drills.session: the stored session is not readable');
  return { session: await viewOf(tx, stored, now), nextReviewAt: null };
}

/** One of the learner's sessions as it is at `now`; `NotFoundError` for any other ID. */
export async function getSession(tx: UserTx, now: Date, id: string): Promise<SessionView> {
  const record = await sessionRepo.getById(tx, id);
  if (!record) throw new NotFoundError('No such session.');
  return viewOf(tx, record, now);
}
