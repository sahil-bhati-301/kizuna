import type { Pool } from 'pg';
import type { DomainEvent } from '../domain/events.js';
import { fromEnvelope, type EventEnvelope } from './outbox.js';
import { inTransaction, queryOnly, type TxQuery } from './tx.js';

export interface RelayOptions {
  /** The worker's pool (`kizuna_app`). */
  readonly pool: Pool;
  /**
   * Sends one event to its queues. Runs on the relay transaction (`tx`), so the send and the
   * `published_at` mark commit or roll back together (W05-4 Q2a).
   */
  readonly publish: (tx: TxQuery, event: DomainEvent) => Promise<void>;
  /** Most rows claimed per call. */
  readonly batchSize: number;
}

/**
 * One relay pass (`outbox.relay`, platform §7.6): in one transaction, claims up to `batchSize`
 * unpublished rows oldest first with `FOR UPDATE SKIP LOCKED` (a concurrent relay skips them),
 * publishes each, then sets `published_at`. Any failed publish rolls the whole batch back, so its
 * rows stay unpublished for the next pass. Returns the number of rows published.
 */
export function relayOnce({ pool, publish, batchSize }: RelayOptions): Promise<number> {
  return inTransaction(
    pool,
    async () => {},
    async (client) => {
      const tx = queryOnly(client);
      const { rows } = await tx.query<{ id: string; payload: EventEnvelope }>(
        `SELECT id, payload FROM kernel.outbox
          WHERE published_at IS NULL
          ORDER BY created_at, id
          LIMIT $1
          FOR UPDATE SKIP LOCKED`,
        [batchSize],
      );
      if (rows.length === 0) return 0;
      for (const row of rows) await publish(tx, fromEnvelope(row.payload));
      await tx.query('UPDATE kernel.outbox SET published_at = now() WHERE id = ANY($1::uuid[])', [
        rows.map((r) => r.id),
      ]);
      return rows.length;
    },
  );
}
