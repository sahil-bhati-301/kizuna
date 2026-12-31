import type { UserTx } from '@kizuna/kernel/db';
import type { Grade } from '../domain/grade.js';
import type { Answer } from '../domain/learning.js';
import type { CountingAnswer } from '../domain/missed-days.js';
import { CURRENT_USER, json } from './types.js';

/**
 * One row of memory.review_event, without the user (always the transaction's). The `pre*` and
 * `post*` figures are `real`, so they come back rounded to single precision.
 */
export interface ReviewEventRecord {
  readonly id: string;
  readonly receivedAt: Date;
  readonly traceId: string;
  readonly sessionId: string;
  readonly occurredAt: Date;
  readonly exerciseType: string;
  readonly mode: Answer['mode'];
  readonly exerciseSpecHash: Uint8Array;
  readonly responseRaw: string | null;
  readonly responseNorm: string | null;
  readonly correct: boolean;
  readonly grade: Grade;
  readonly latencyMs: number | null;
  readonly hints: number;
  readonly errorClasses: readonly string[];
  readonly confusedWith: unknown;
  readonly countsForScheduling: boolean;
  readonly preS: number | null;
  readonly preD: number | null;
  readonly preR: number | null;
  readonly postS: number | null;
  readonly postD: number | null;
  readonly engineVersionSetId: string;
  readonly experimentArm: string | null;
  readonly idempotencyKey: string;
}

/** One learner's answer times for one exercise type and input. */
export interface RecentLatencies {
  readonly exerciseType: string;
  readonly mode: Answer['mode'];
  /** Newest first. */
  readonly latenciesMs: readonly number[];
}

const COLUMNS = `id, received_at AS "receivedAt", trace_id AS "traceId",
  session_id AS "sessionId", occurred_at AS "occurredAt", exercise_type AS "exerciseType", mode,
  exercise_spec_hash AS "exerciseSpecHash", response_raw AS "responseRaw",
  response_norm AS "responseNorm", correct, grade, latency_ms AS "latencyMs", hints,
  error_classes AS "errorClasses", confused_with AS "confusedWith",
  counts_for_scheduling AS "countsForScheduling", pre_s AS "preS", pre_d AS "preD",
  pre_r AS "preR", post_s AS "postS", post_d AS "postD",
  engine_version_set_id AS "engineVersionSetId", experiment_arm AS "experimentArm",
  idempotency_key AS "idempotencyKey"`;

/**
 * memory.review_event: the append-only log of graded answers. User-owned, every method takes a
 * `UserTx`, and all are in the isolation registry.
 */
export const reviewEventRepo = {
  async insert(tx: UserTx, e: ReviewEventRecord): Promise<void> {
    await tx.query(
      `INSERT INTO memory.review_event
         (id, received_at, user_id, trace_id, session_id, occurred_at, exercise_type, mode,
          exercise_spec_hash, response_raw, response_norm, correct, grade, latency_ms, hints,
          error_classes, confused_with, counts_for_scheduling, pre_s, pre_d, pre_r, post_s,
          post_d, engine_version_set_id, experiment_arm, idempotency_key)
       VALUES ($1, $2, ${CURRENT_USER}, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
               $16, $17, $18, $19, $20, $21, $22, $23, $24, $25)`,
      [
        e.id,
        e.receivedAt,
        e.traceId,
        e.sessionId,
        e.occurredAt,
        e.exerciseType,
        e.mode,
        e.exerciseSpecHash,
        e.responseRaw,
        e.responseNorm,
        e.correct,
        e.grade,
        e.latencyMs,
        e.hints,
        e.errorClasses,
        json(e.confusedWith),
        e.countsForScheduling,
        e.preS,
        e.preD,
        e.preR,
        e.postS,
        e.postD,
        e.engineVersionSetId,
        e.experimentArm,
        e.idempotencyKey,
      ],
    );
  },

  /** The event an idempotency key points to; `receivedAt` lets Postgres read one partition. */
  async getByRef(
    tx: UserTx,
    ref: { readonly reviewEventId: string; readonly receivedAt: Date },
  ): Promise<ReviewEventRecord | null> {
    const { rows } = await tx.query<ReviewEventRecord>(
      `SELECT ${COLUMNS} FROM memory.review_event
        WHERE id = $1 AND received_at = $2 AND user_id = ${CURRENT_USER}`,
      [ref.reviewEventId, ref.receivedAt],
    );
    return rows[0] ?? null;
  },

  /**
   * A trace's scheduling events received at or after `receivedSince`, in replay order:
   * `occurred_at`, then `received_at`, then ID (W07-3 Q1a).
   */
  async listSchedulingEvents(
    tx: UserTx,
    traceId: string,
    receivedSince: Date,
  ): Promise<ReviewEventRecord[]> {
    const { rows } = await tx.query<ReviewEventRecord>(
      `SELECT ${COLUMNS} FROM memory.review_event
        WHERE trace_id = $1 AND received_at >= $2 AND counts_for_scheduling
          AND user_id = ${CURRENT_USER}
        ORDER BY occurred_at, received_at, id`,
      [traceId, receivedSince],
    );
    return rows;
  },

  /** The counting answers of these traces, in no fixed order. */
  async listCounting(
    tx: UserTx,
    traceIds: readonly string[],
  ): Promise<(CountingAnswer & { readonly traceId: string })[]> {
    const { rows } = await tx.query<CountingAnswer & { readonly traceId: string }>(
      `SELECT trace_id AS "traceId", session_id AS "sessionId", occurred_at AS "occurredAt", grade
         FROM memory.review_event
        WHERE trace_id = ANY($1::uuid[]) AND counts_for_scheduling AND user_id = ${CURRENT_USER}`,
      [traceIds],
    );
    return rows;
  },

  /**
   * Of the learner's newest `scan` answers, the times of the last `perKind` of each exercise type
   * and input. Answers without a time or slower than `maxMs` are left out.
   */
  async recentLatencies(
    tx: UserTx,
    { maxMs, perKind, scan }: Readonly<Record<'maxMs' | 'perKind' | 'scan', number>>,
  ): Promise<RecentLatencies[]> {
    const { rows } = await tx.query<RecentLatencies>(
      `SELECT exercise_type AS "exerciseType", mode,
              array_agg(latency_ms ORDER BY nth) AS "latenciesMs"
         FROM (SELECT exercise_type, mode, latency_ms,
                      row_number() OVER (PARTITION BY exercise_type, mode
                                         ORDER BY occurred_at DESC, id DESC) AS nth
                 FROM (SELECT id, occurred_at, exercise_type, mode, latency_ms
                         FROM memory.review_event WHERE user_id = ${CURRENT_USER}
                        ORDER BY occurred_at DESC, id DESC LIMIT $1) AS newest
                WHERE latency_ms <= $2) AS usable
        WHERE nth <= $3
        GROUP BY exercise_type, mode`,
      [scan, maxMs, perKind],
    );
    return rows;
  },
};
