import type { UserTx } from '@kizuna/kernel/db';
import { CURRENT_USER } from './types.js';

export interface IdempotencyClaim {
  readonly idempotencyKey: string;
  readonly reviewEventId: string;
  readonly receivedAt: Date;
}

/** `claimed`, or the reference stored by whoever claimed the key first. */
export type ClaimResult =
  | { readonly claimed: true }
  | { readonly claimed: false; readonly reviewEventId: string; readonly receivedAt: Date };

/**
 * memory.review_idempotency: "save this answer only once", per user. User-owned, every method
 * takes a `UserTx`, and all are in the isolation registry.
 */
export const reviewIdempotencyRepo = {
  /**
   * Claims the key for this review event. If another transaction is claiming it, the insert waits;
   * the winner's row is then read in a new statement, which sees it under READ COMMITTED.
   */
  async claim(tx: UserTx, c: IdempotencyClaim): Promise<ClaimResult> {
    const inserted = await tx.query(
      `INSERT INTO memory.review_idempotency (user_id, idempotency_key, review_event_id, received_at)
       VALUES (${CURRENT_USER}, $1, $2, $3)
       ON CONFLICT (user_id, idempotency_key) DO NOTHING`,
      [c.idempotencyKey, c.reviewEventId, c.receivedAt],
    );
    if (inserted.rowCount === 1) return { claimed: true };
    const { rows } = await tx.query<{ reviewEventId: string; receivedAt: Date }>(
      `SELECT review_event_id AS "reviewEventId", received_at AS "receivedAt"
         FROM memory.review_idempotency
        WHERE user_id = ${CURRENT_USER} AND idempotency_key = $1`,
      [c.idempotencyKey],
    );
    const earlier = rows[0];
    if (!earlier) throw new Error('review_idempotency: key conflicts but its row is not visible');
    return { claimed: false, ...earlier };
  },

  /** Which of these keys the user has already used. */
  async listUsed(tx: UserTx, keys: readonly string[]): Promise<ReadonlySet<string>> {
    const { rows } = await tx.query<{ key: string }>(
      `SELECT idempotency_key AS key FROM memory.review_idempotency
        WHERE user_id = ${CURRENT_USER} AND idempotency_key = ANY($1::text[])`,
      [keys],
    );
    return new Set(rows.map((r) => r.key));
  },
};
