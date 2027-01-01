import { createEvent, type DomainEvent, type EventDeps } from '@kizuna/kernel';
import { getOrCreateEngineVersionSet, type UserTx } from '@kizuna/kernel/db';
import { clampOccurredAt } from '../domain/clamp.js';
import { gradeAnswer, type AnswerFacts, type Grade } from '../domain/grade.js';
import {
  applyAnswer,
  countsForScheduling,
  isBeforeStart,
  type Answer,
  type Trace,
} from '../domain/learning.js';
import { DEFAULT_RETENTION, SCHEDULER_VERSION } from '../domain/params.js';
import { reviewAt } from '../domain/review-at.js';
import { initialStateToTrace, rowToTrace, traceToRow } from '../domain/row-mapping.js';
import { traceStage, type Stage } from '../domain/stage.js';
import { addEvidence, recallAt } from '../domain/uncertainty.js';
import { reviewEventRepo } from '../infra/review-event-repo.js';
import { reviewIdempotencyRepo } from '../infra/review-idempotency-repo.js';
import { traceRepo, type TraceRecord } from '../infra/trace-repo.js';
import type { Facet, ItemType } from '../infra/types.js';
import { rebuildTrace, type LoadCheckpoint } from './rebuild-trace.js';
import type { Learner } from './start-traces.js';

export interface MemoryDeps extends EventDeps {
  /** Versions of the other components (grader, …). Memory adds `scheduler` itself. */
  readonly engineVersions: Readonly<Record<string, string>>;
  /** Where a rebuild may start from. Absent: always the trace's creation state. */
  readonly loadCheckpoint?: LoadCheckpoint;
}

/** One answer, as the caller's grader judged it. */
export interface ReviewAnswer {
  readonly idempotencyKey: string;
  readonly traceId: string;
  /** Only `typed` answers schedule, and only without `practice`. */
  readonly mode: Answer['mode'];
  /** A repeat that is saved, but does not schedule again (W09-5). Absent means false. */
  readonly practice?: boolean | undefined;
  /** The client's time; stored clamped. */
  readonly occurredAt: Date;
  readonly exerciseType: string;
  readonly exerciseSpecHash: Uint8Array;
  readonly result: AnswerFacts['result'];
  /** 1 = first try. */
  readonly attempt: number;
  readonly hints: number;
  readonly responseRaw: string | null;
  readonly responseNorm: string | null;
  readonly latencyMs: number | null;
  readonly errorClasses: readonly string[];
  readonly confusedWith: unknown;
  readonly experimentArm: string | null;
}

export interface ReviewBatch {
  readonly sessionId: string;
  /** Server time. */
  readonly sessionStartedAt: Date;
  readonly answers: readonly ReviewAnswer[];
}

/** What a stored review event says about its answer. */
interface SavedAnswer {
  readonly reviewEventId: string;
  readonly traceId: string;
  readonly correct: boolean;
  readonly grade: Grade;
}

export type ReviewOutcome =
  | (SavedAnswer & {
      /** `duplicate`: the key was saved before; the other fields describe that saved answer. */
      readonly status: 'recorded' | 'duplicate';
      readonly idempotencyKey: string;
      /** This answer moved the trace out of Learning; false for a duplicate. */
      readonly graduated: boolean;
      /** `stage`, `dueAt` and `reviewAt`: the trace as it is after the whole batch. */
      readonly stage: Stage;
      readonly dueAt: Date;
      /** The date to show (W08-3 Q1a); see `SnapshotTrace.reviewAt`. */
      readonly reviewAt: Date;
    })
  /** The user has no such trace; nothing was written for this answer. */
  | { readonly status: 'unknown_trace'; readonly idempotencyKey: string };

export interface RecordReviewsResult {
  /** One per answer, in batch order. */
  readonly outcomes: ReviewOutcome[];
  /** In the order the answers applied. Write them to the outbox in the same transaction. */
  readonly events: DomainEvent[];
}

/** Payload of `ReviewRecorded` (schema in @kizuna/contracts, schemaVersion 1). Times are ISO. */
export interface ReviewRecordedPayload {
  readonly userId: string;
  readonly reviewEventId: string;
  readonly traceId: string;
  readonly sessionId: string;
  readonly itemType: ItemType;
  readonly itemId: string;
  readonly facet: Facet;
  readonly exerciseType: string;
  readonly correct: boolean;
  readonly grade: Grade;
  readonly countsForScheduling: boolean;
  readonly occurredAt: string;
  readonly receivedAt: string;
}

/** Payload of `TraceStageChanged` (schema in @kizuna/contracts, schemaVersion 1). */
export interface TraceStageChangedPayload {
  readonly userId: string;
  readonly reviewEventId: string;
  readonly traceId: string;
  readonly itemType: ItemType;
  readonly itemId: string;
  readonly facet: Facet;
  readonly from: Stage;
  readonly to: Stage;
  readonly occurredAt: string;
}

/** Postgres returns UUIDs in lower case, whatever the caller sent. */
const uuidKey = (id: string) => id.toLowerCase();
const byKey = ([a]: readonly [string, unknown], [b]: readonly [string, unknown]) =>
  a < b ? -1 : 1;

/** One answer of this batch, with its clamped time. */
interface Entry {
  readonly answer: ReviewAnswer;
  readonly occurredAt: Date;
}

/**
 * Saves a batch of answers exactly once, on the caller's transaction (W07-2). Each answer that
 * names a trace of this user claims its key, adds a review event, moves the trace and yields its
 * domain events; a key seen before changes nothing and returns the saved answer. A counting answer
 * not newer than the trace's last one rebuilds the trace from its history (W07-3). The caller writes
 * `result.events` to the outbox in the same transaction. READ COMMITTED only.
 *
 * Every transaction takes its locks in one order, so overlapping batches wait but never deadlock:
 * engine version set, traces by ID, keys in ascending order. Only then do answers apply.
 */
export async function recordReviews(
  tx: UserTx,
  deps: MemoryDeps,
  learner: Learner,
  batch: ReviewBatch,
): Promise<RecordReviewsResult> {
  if (batch.answers.length === 0) return { outcomes: [], events: [] };
  const receivedAt = deps.clock.now();
  const bounds = { receivedAt, sessionStartedAt: batch.sessionStartedAt };
  const entries = batch.answers.map((answer): Entry => ({
    answer,
    occurredAt: clampOccurredAt(answer.occurredAt, bounds),
  }));

  const engineVersionSetId = await getOrCreateEngineVersionSet(tx, {
    ...deps.engineVersions,
    scheduler: SCHEDULER_VERSION,
  });
  const traceIds = [...new Set(batch.answers.map((a) => uuidKey(a.traceId)))];
  /** The traces as they are now; updated as answers apply. */
  const traces = new Map((await traceRepo.lockByIds(tx, traceIds)).map((t) => [t.id, t]));

  // Apply order: clamped time, then batch order (the sort is stable). The first answer to apply
  // with a key is the one that claims it. Event IDs ascend in this order too: a replay sorts equal
  // times by event ID (W07-3 Q1).
  const known = entries
    .filter((e) => traces.has(uuidKey(e.answer.traceId)))
    .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
  const claimants = new Map<string, { entry: Entry; reviewEventId: string }>();
  for (const entry of known) {
    const { idempotencyKey } = entry.answer;
    if (!claimants.has(idempotencyKey))
      claimants.set(idempotencyKey, { entry, reviewEventId: deps.newId() });
  }

  /** The answers to record, with their new event IDs. */
  const toRecord = new Map<Entry, string>();
  const earlier: { key: string; reviewEventId: string; receivedAt: Date }[] = [];
  for (const [key, { entry, reviewEventId }] of [...claimants].sort(byKey)) {
    const claim = await reviewIdempotencyRepo.claim(tx, {
      idempotencyKey: key,
      reviewEventId,
      receivedAt,
    });
    if (claim.claimed) toRecord.set(entry, reviewEventId);
    else earlier.push({ key, reviewEventId: claim.reviewEventId, receivedAt: claim.receivedAt });
  }

  const savedByKey = new Map<string, SavedAnswer>();
  const graduated = new Set<Entry>();
  const events: DomainEvent[] = [];
  for (const entry of known) {
    const reviewEventId = toRecord.get(entry);
    if (reviewEventId === undefined) continue;
    const { answer, occurredAt } = entry;
    const applied = await applyToTrace(
      tx,
      deps,
      learner,
      traces.get(uuidKey(answer.traceId))!,
      entry,
      {
        reviewEventId,
        receivedAt,
        engineVersionSetId,
        sessionId: batch.sessionId,
      },
    );
    const { row, correct, grade } = applied;
    traces.set(row.id, row);
    if (applied.graduated) graduated.add(entry);
    savedByKey.set(answer.idempotencyKey, { reviewEventId, traceId: row.id, correct, grade });

    const subject = {
      userId: learner.userId,
      reviewEventId,
      traceId: row.id,
      itemType: row.itemType,
      itemId: row.itemId,
      facet: row.facet,
      occurredAt: occurredAt.toISOString(),
    };
    events.push(
      createEvent(deps, 'ReviewRecorded', {
        ...subject,
        sessionId: batch.sessionId,
        exerciseType: answer.exerciseType,
        correct,
        grade,
        countsForScheduling: applied.countsForScheduling,
        receivedAt: receivedAt.toISOString(),
      } satisfies ReviewRecordedPayload),
    );
    if (applied.from !== applied.to) {
      events.push(
        createEvent(deps, 'TraceStageChanged', {
          ...subject,
          from: applied.from,
          to: applied.to,
        } satisfies TraceStageChangedPayload),
      );
    }
  }

  // Duplicates are confirmed only now, so that they show their trace after the whole batch.
  for (const ref of earlier) {
    const stored = await reviewEventRepo.getByRef(tx, ref);
    if (!stored) throw new Error('review_idempotency: the key points to a missing review event');
    const { id: reviewEventId, traceId, correct, grade } = stored;
    savedByKey.set(ref.key, { reviewEventId, traceId, correct, grade });
  }
  // A reused key may belong to a trace outside this batch. It is read without a lock: locking a
  // trace after the keys would break the lock order.
  const others = [...savedByKey.values()].map((s) => s.traceId).filter((id) => !traces.has(id));
  if (others.length > 0) {
    for (const t of await traceRepo.getByIds(tx, others)) traces.set(t.id, t);
  }

  const isKnown = new Set(known);
  const outcomes = entries.map((entry): ReviewOutcome => {
    const { idempotencyKey } = entry.answer;
    if (!isKnown.has(entry)) return { status: 'unknown_trace', idempotencyKey };
    const saved = savedByKey.get(idempotencyKey)!;
    const row = traces.get(saved.traceId);
    if (!row) throw new Error('review_event: its trace is missing');
    const trace = rowToTrace(row);
    return {
      status: toRecord.has(entry) ? 'recorded' : 'duplicate',
      idempotencyKey,
      ...saved,
      graduated: graduated.has(entry),
      stage: traceStage(trace),
      dueAt: trace.dueAt,
      reviewAt: reviewAt(
        trace,
        row.facet,
        learner.retention ?? DEFAULT_RETENTION,
        learner.learningDay,
      ),
    };
  });
  return { outcomes, events };
}

/**
 * The later of two times. A batch reads its receive time before it waits for the trace's lock, so
 * one received earlier may be saved last; the trace's own times must not go back.
 */
const latest = (a: Date | null, b: Date) => (a !== null && a > b ? a : b);

/** Recall just before `at`; null without S, or for an answer from before the last review. */
function recallBefore(trace: Trace, facet: Facet, at: Date): number | null {
  if (trace.memory === null || at < trace.memory.lastReviewAt) return null;
  return recallAt(trace.memory, facet, at);
}

/**
 * Grades one answer, stores its review event, then moves its trace: directly, or by a rebuild when
 * a counting answer is not newer than the last one applied. The event is written once, after the
 * rebuild, with the state just before and after the answer at its place in the history (Q3a).
 */
async function applyToTrace(
  tx: UserTx,
  deps: MemoryDeps,
  learner: Learner,
  row: TraceRecord,
  { answer, occurredAt }: Entry,
  meta: { reviewEventId: string; receivedAt: Date; engineVersionSetId: string; sessionId: string },
) {
  const current = rowToTrace(row);
  const { reviewEventId, receivedAt } = meta;
  const correct = answer.result === 'correct';
  const grade = gradeAnswer({
    result: answer.result,
    hinted: answer.hints > 0,
    attempt: answer.attempt,
  });

  // From before the trace began, for example in another tab before "I already know this": saved, but
  // no part of the schedule (W10-6).
  const isTooOld =
    countsForScheduling(answer) && isBeforeStart(initialStateToTrace(row.initialState), occurredAt);
  const counts = countsForScheduling(answer) && !isTooOld;
  const isLate =
    counts &&
    current.memory !== null &&
    occurredAt.getTime() <= current.memory.lastReviewAt.getTime();
  let next: Trace;
  /** The state around this answer; null for one from before the trace or its checkpoint. */
  let around: { readonly before: Trace; readonly after: Trace } | null;
  if (isTooOld) {
    next = current;
    around = null;
  } else if (isLate) {
    const late = { id: reviewEventId, occurredAt, receivedAt, grade };
    const rebuilt = await rebuildTrace(tx, learner, row, late, deps.loadCheckpoint);
    next = rebuilt.trace;
    around = rebuilt.late;
  } else {
    next = applyAnswer(
      current,
      { mode: answer.mode, practice: answer.practice, grade, at: occurredAt },
      { family: row.facet, retention: learner.retention, learningDay: learner.learningDay },
    ).trace;
    around = { before: current, after: next };
  }

  await reviewEventRepo.insert(tx, {
    id: reviewEventId,
    receivedAt,
    traceId: row.id,
    sessionId: meta.sessionId,
    occurredAt,
    exerciseType: answer.exerciseType,
    mode: answer.mode,
    exerciseSpecHash: answer.exerciseSpecHash,
    responseRaw: answer.responseRaw,
    responseNorm: answer.responseNorm,
    correct,
    grade,
    latencyMs: answer.latencyMs,
    hints: answer.hints,
    errorClasses: answer.errorClasses,
    confusedWith: answer.confusedWith,
    countsForScheduling: counts,
    preS: around?.before.memory?.stability ?? null,
    preD: around?.before.memory?.difficulty ?? null,
    preR: around && recallBefore(around.before, row.facet, occurredAt),
    postS: around?.after.memory?.stability ?? null,
    postD: around?.after.memory?.difficulty ?? null,
    engineVersionSetId: meta.engineVersionSetId,
    experimentArm: answer.experimentArm,
    idempotencyKey: answer.idempotencyKey,
  });
  const nextRow: TraceRecord = {
    ...row,
    ...traceToRow(next),
    ...addEvidence(row, { mode: answer.mode, at: occurredAt }),
    // Names what computed S, D and the due date, which multiple choice and practice leave alone.
    schedulerVersion: counts ? SCHEDULER_VERSION : row.schedulerVersion,
    replayedAt: isLate ? latest(row.replayedAt, receivedAt) : row.replayedAt,
    updatedAt: latest(row.updatedAt, receivedAt),
  };
  if (!(await traceRepo.update(tx, row.id, nextRow)))
    throw new Error('memory_trace: a locked trace could not be updated');

  return {
    row: nextRow,
    correct,
    grade,
    countsForScheduling: counts,
    graduated: current.state === 'learning' && next.state === 'graduated',
    from: traceStage(current),
    to: traceStage(next),
  };
}
