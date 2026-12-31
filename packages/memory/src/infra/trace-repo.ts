import type { UserTx } from '@kizuna/kernel/db';
import type { TraceRow } from '../domain/row-mapping.js';
import { CURRENT_USER, json, type Facet, type ItemType } from './types.js';

export type TraceSource = 'lesson' | 'self_report' | 'placement' | 'import';

/** The fields a later answer may change. */
export interface TraceProgress extends TraceRow {
  readonly nEff: number;
  readonly nEffAt: Date | null;
  readonly priorP: number | null;
  readonly schedulerVersion: string;
  readonly replayedAt: Date | null;
  readonly updatedAt: Date;
}

/** One row of memory.memory_trace, without the user (always the transaction's). */
export interface TraceRecord extends TraceProgress {
  readonly id: string;
  readonly itemType: ItemType;
  readonly itemId: string;
  readonly facet: Facet;
  readonly source: TraceSource;
  /** The creation state a replay starts from. Must survive JSON (a Date comes back as a string). */
  readonly initialState: Readonly<Record<string, unknown>>;
  readonly createdAt: Date;
}

const COLUMNS = `id, item_type AS "itemType", item_id AS "itemId", facet, state, stability,
  difficulty, last_review_at AS "lastReviewAt", due_at AS "dueAt", reps, lapses, n_eff AS "nEff",
  n_eff_at AS "nEffAt", prior_p AS "priorP", learning_step AS "learningStep",
  came_back AS "cameBack", source, initial_state AS "initialState",
  scheduler_version AS "schedulerVersion", created_at AS "createdAt",
  replayed_at AS "replayedAt", updated_at AS "updatedAt"`;

/**
 * memory.memory_trace: the transaction's user's traces. User-owned, every method takes a `UserTx`,
 * and all are in the isolation registry.
 */
export const traceRepo = {
  /** Inserts the trace; false (and nothing changes) if its item and facet already have one. */
  async insertNew(tx: UserTx, t: TraceRecord): Promise<boolean> {
    const { rowCount } = await tx.query(
      `INSERT INTO memory.memory_trace
         (id, user_id, item_type, item_id, facet, state, stability, difficulty, last_review_at,
          due_at, reps, lapses, n_eff, n_eff_at, prior_p, learning_step, came_back, source,
          initial_state, scheduler_version, created_at, replayed_at, updated_at)
       VALUES ($1, ${CURRENT_USER}, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
               $16, $17, $18, $19, $20, $21, $22)
       ON CONFLICT (user_id, item_type, item_id, facet) DO NOTHING`,
      [
        t.id,
        t.itemType,
        t.itemId,
        t.facet,
        t.state,
        t.stability,
        t.difficulty,
        t.lastReviewAt,
        t.dueAt,
        t.reps,
        t.lapses,
        t.nEff,
        t.nEffAt,
        t.priorP,
        t.learningStep,
        t.cameBack,
        t.source,
        json(t.initialState),
        t.schedulerVersion,
        t.createdAt,
        t.replayedAt,
        t.updatedAt,
      ],
    );
    return rowCount === 1;
  },

  /**
   * Locks the named traces until the transaction ends, in ascending ID order so that two
   * overlapping batches cannot deadlock. IDs with no trace of this user are left out.
   */
  async lockByIds(tx: UserTx, ids: readonly string[]): Promise<TraceRecord[]> {
    const { rows } = await tx.query<TraceRecord>(
      `SELECT ${COLUMNS} FROM memory.memory_trace
        WHERE id = ANY($1::uuid[]) AND user_id = ${CURRENT_USER}
        ORDER BY id
          FOR UPDATE`,
      [ids],
    );
    return rows;
  },

  /** The named traces in ascending ID order, read without a lock. Unknown IDs are left out. */
  async getByIds(tx: UserTx, ids: readonly string[]): Promise<TraceRecord[]> {
    const { rows } = await tx.query<TraceRecord>(
      `SELECT ${COLUMNS} FROM memory.memory_trace
        WHERE id = ANY($1::uuid[]) AND user_id = ${CURRENT_USER}
        ORDER BY id`,
      [ids],
    );
    return rows;
  },

  /** The traces of these items and facets, in no fixed order, without a lock. */
  async getByItems(
    tx: UserTx,
    items: readonly Pick<TraceRecord, 'itemType' | 'itemId' | 'facet'>[],
  ): Promise<TraceRecord[]> {
    const { rows } = await tx.query<TraceRecord>(
      `SELECT ${COLUMNS} FROM memory.memory_trace
        WHERE user_id = ${CURRENT_USER}
          AND (item_type, item_id, facet) IN
              (SELECT * FROM unnest($1::text[], $2::text[], $3::text[]))`,
      [items.map((i) => i.itemType), items.map((i) => i.itemId), items.map((i) => i.facet)],
    );
    return rows;
  },

  async listForUser(tx: UserTx): Promise<TraceRecord[]> {
    const { rows } = await tx.query<TraceRecord>(
      `SELECT ${COLUMNS} FROM memory.memory_trace WHERE user_id = ${CURRENT_USER} ORDER BY id`,
    );
    return rows;
  },

  /** Writes the progress fields; false if the user has no such trace. */
  async update(tx: UserTx, id: string, p: TraceProgress): Promise<boolean> {
    const { rowCount } = await tx.query(
      `UPDATE memory.memory_trace
          SET state = $2, stability = $3, difficulty = $4, last_review_at = $5, due_at = $6,
              reps = $7, lapses = $8, n_eff = $9, n_eff_at = $10, prior_p = $11,
              learning_step = $12, came_back = $13, scheduler_version = $14, replayed_at = $15,
              updated_at = $16
        WHERE id = $1 AND user_id = ${CURRENT_USER}`,
      [
        id,
        p.state,
        p.stability,
        p.difficulty,
        p.lastReviewAt,
        p.dueAt,
        p.reps,
        p.lapses,
        p.nEff,
        p.nEffAt,
        p.priorP,
        p.learningStep,
        p.cameBack,
        p.schedulerVersion,
        p.replayedAt,
        p.updatedAt,
      ],
    );
    return rowCount === 1;
  },
};
