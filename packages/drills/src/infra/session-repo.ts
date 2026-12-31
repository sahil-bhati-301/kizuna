import type { UserTx } from '@kizuna/kernel/db';
import type { SessionPlan } from '../domain/planner.js';

export interface ExerciseProgress {
  readonly answers: number;
  /** Null until the first try has arrived. */
  readonly firstTryCorrect: boolean | null;
  readonly correct: boolean;
}
/** By exercise ID; no entry before the first answer. */
export type SessionProgress = Readonly<Record<string, ExerciseProgress>>;

/** One row of drills.session, without the user (always the transaction's). */
export interface SessionRecord {
  readonly id: string;
  readonly idempotencyKey: string;
  readonly mode: 'daily';
  readonly status: 'active' | 'completed';
  readonly budgetSeconds: number | null;
  readonly plan: SessionPlan;
  readonly seed: number;
  readonly plannerVersion: string;
  readonly progress: SessionProgress;
  readonly startedAt: Date;
  readonly completedAt: Date | null;
}

const CURRENT_USER = `nullif(current_setting('app.user_id', true), '')::uuid`;
// A bigint arrives as text from pg; a seed fits a double.
const COLUMNS = `id, idempotency_key AS "idempotencyKey", mode, status,
  budget_s AS "budgetSeconds", plan, seed::double precision AS seed,
  planner_version AS "plannerVersion", progress, started_at AS "startedAt",
  completed_at AS "completedAt"`;

/**
 * drills.session: the transaction's user's sessions. User-owned, every method takes a `UserTx`,
 * and all are in the isolation registry.
 */
export const sessionRepo = {
  /** Stores a new session; false (and nothing changes) if the learner already used its key. */
  async insertNew(
    tx: UserTx,
    s: Omit<SessionRecord, 'status' | 'progress' | 'completedAt'>,
  ): Promise<boolean> {
    const { rowCount } = await tx.query(
      `INSERT INTO drills.session
         (id, user_id, idempotency_key, mode, status, budget_s, plan, seed, planner_version,
          progress, started_at)
       VALUES ($1, ${CURRENT_USER}, $2, $3, 'active', $4, $5, $6, $7, '{}', $8)
       ON CONFLICT (user_id, idempotency_key) DO NOTHING`,
      [
        s.id,
        s.idempotencyKey,
        s.mode,
        s.budgetSeconds,
        JSON.stringify(s.plan),
        s.seed,
        s.plannerVersion,
        s.startedAt,
      ],
    );
    return rowCount === 1;
  },

  async getById(tx: UserTx, id: string): Promise<SessionRecord | null> {
    const { rows } = await tx.query<SessionRecord>(
      `SELECT ${COLUMNS} FROM drills.session WHERE id = $1 AND user_id = ${CURRENT_USER}`,
      [id],
    );
    return rows[0] ?? null;
  },

  async getByKey(tx: UserTx, idempotencyKey: string): Promise<SessionRecord | null> {
    const { rows } = await tx.query<SessionRecord>(
      `SELECT ${COLUMNS} FROM drills.session
        WHERE idempotency_key = $1 AND user_id = ${CURRENT_USER}`,
      [idempotencyKey],
    );
    return rows[0] ?? null;
  },
};
