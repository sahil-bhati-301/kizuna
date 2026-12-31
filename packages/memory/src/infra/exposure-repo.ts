import type { UserTx } from '@kizuna/kernel/db';
import type { TaughtAgain } from '../domain/missed-days.js';
import { CURRENT_USER, type ItemType } from './types.js';

export type ExposureKind = 'lesson' | 'focus' | 'sentence' | 'lookup';

export interface ExposureRecord {
  readonly id: string;
  readonly itemType: ItemType;
  readonly itemId: string;
  readonly kind: ExposureKind;
  readonly sessionId: string | null;
  readonly occurredAt: Date;
}

/**
 * memory.exposure_event: append-only non-graded contact. User-owned, every method takes a
 * `UserTx`, and all are in the isolation registry.
 */
export const exposureRepo = {
  async insert(tx: UserTx, e: ExposureRecord): Promise<void> {
    await tx.query(
      `INSERT INTO memory.exposure_event
         (id, user_id, item_type, item_id, kind, session_id, occurred_at)
       VALUES ($1, ${CURRENT_USER}, $2, $3, $4, $5, $6)`,
      [e.id, e.itemType, e.itemId, e.kind, e.sessionId, e.occurredAt],
    );
  },

  /**
   * When the items of these traces were taught again, in no fixed order. The lesson that started a
   * trace of the item is left out: it has the trace's own creation time (`startTraces`).
   */
  async listTaughtAgain(
    tx: UserTx,
    traceIds: readonly string[],
  ): Promise<(TaughtAgain & { readonly traceId: string })[]> {
    const { rows } = await tx.query<TaughtAgain & { readonly traceId: string }>(
      `SELECT t.id AS "traceId", e.session_id AS "sessionId", e.occurred_at AS "occurredAt"
         FROM memory.exposure_event e
         JOIN memory.memory_trace t USING (user_id, item_type, item_id)
        WHERE e.user_id = ${CURRENT_USER} AND e.kind = 'lesson' AND t.id = ANY($1::uuid[])
          AND NOT EXISTS (SELECT 1 FROM memory.memory_trace s
                           WHERE s.user_id = e.user_id AND s.item_type = e.item_type
                             AND s.item_id = e.item_id AND s.created_at = e.occurred_at)`,
      [traceIds],
    );
    return rows;
  },
};
