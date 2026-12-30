import type { UserTx } from '@kizuna/kernel/db';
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
};
