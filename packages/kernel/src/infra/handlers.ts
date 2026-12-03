import type { Pool } from 'pg';
import type { DomainEvent } from '../domain/events.js';
import { inTransaction, queryOnly, type TxQuery } from './tx.js';

/** Each consumer has its own queue per event type (W05-4 Q1a): `<consumer>.<eventType>`. */
export function queueName(consumer: string, eventType: string): string {
  return `${consumer}.${eventType}`;
}

/** Where a job goes once its retries run out (Q3a): `<consumer>.<eventType>.dead`. */
export function deadLetterQueueName(consumer: string, eventType: string): string {
  return `${queueName(consumer, eventType)}.dead`;
}

/** pg-boss retry settings for every consumer queue (Q3a). */
export interface RetryPolicy {
  readonly retryLimit: number;
  /** Seconds before the first retry. */
  readonly retryDelay: number;
  /** Doubles the delay on each retry when true. */
  readonly retryBackoff: boolean;
}

/** Q3a: 5 retries, exponential backoff from 10 s, then the dead-letter queue. */
export const RETRY_POLICY: RetryPolicy = Object.freeze({
  retryLimit: 5,
  retryDelay: 10,
  retryBackoff: true,
});

/** `processed`: the handler ran and committed. `duplicate`: this consumer had seen the event. */
export type HandleResult = 'processed' | 'duplicate';

/** A subscribed handler, delivered to by both the queue worker and the in-process dispatcher. */
export interface EventHandler {
  readonly consumer: string;
  readonly eventType: string;
  readonly queue: string;
  handle(pool: Pool, event: DomainEvent): Promise<HandleResult>;
}

/**
 * The handler body. `tx` is user-scoped (`app.user_id` set, RLS applies) when the payload has a
 * string `userId`; otherwise it is a plain transaction.
 */
export type HandlerFn = (tx: TxQuery, event: DomainEvent) => Promise<void>;

/** The payload's `userId` when it is a non-empty string, else undefined. */
function userIdOf(payload: unknown): string | undefined {
  if (typeof payload !== 'object' || payload === null) return undefined;
  const value = (payload as { userId?: unknown }).userId;
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/**
 * Wraps `fn` so it runs at most once in effect per (consumer, event ID) (platform §2.3, W05-4 AC3).
 * One transaction (user-scoped when the payload has a `userId`, account §7.4) first inserts
 * `(consumer, event_id)` into `kernel.processed_event`; on conflict nothing else runs and the result
 * is `duplicate`. Otherwise `fn` runs in the same transaction, so its effects and the dedup row
 * commit together, and a throw rolls both back and rejects (the queue then retries).
 */
export function defineHandler(consumer: string, eventType: string, fn: HandlerFn): EventHandler {
  return {
    consumer,
    eventType,
    queue: queueName(consumer, eventType),
    handle(pool, event) {
      const userId = userIdOf(event.payload);
      return inTransaction(
        pool,
        async (client) => {
          if (userId !== undefined)
            await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
        },
        async (client) => {
          const tx = queryOnly(client);
          const claimed = await tx.query(
            `INSERT INTO kernel.processed_event (consumer, event_id) VALUES ($1, $2)
             ON CONFLICT (consumer, event_id) DO NOTHING
             RETURNING event_id`,
            [consumer, event.id],
          );
          if ((claimed.rowCount ?? 0) === 0) return 'duplicate';
          await fn(tx, event);
          return 'processed';
        },
      );
    },
  };
}
