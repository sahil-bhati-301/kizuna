import type { DomainEvent } from '../domain/events.js';
import type { TxQuery } from './tx.js';

/**
 * The JSON form of an event in `kernel.outbox.payload` and in pg-boss job data: the full envelope,
 * so every delivery path hands handlers the same `id`, `type`, `occurredAt` and `payload`.
 */
export interface EventEnvelope {
  readonly id: string;
  readonly type: string;
  readonly occurredAt: string;
  readonly payload: unknown;
}

/** The envelope stored for `event`; `occurredAt` becomes an ISO 8601 string. */
export function toEnvelope(event: DomainEvent): EventEnvelope {
  return {
    id: event.id,
    type: event.type,
    occurredAt: event.occurredAt.toISOString(),
    payload: event.payload,
  };
}

/** The event an envelope stands for; `occurredAt` is a `Date` again. */
export function fromEnvelope(envelope: EventEnvelope): DomainEvent {
  return {
    id: envelope.id,
    type: envelope.type,
    occurredAt: new Date(envelope.occurredAt),
    payload: envelope.payload,
  };
}

/**
 * Writes `event` to `kernel.outbox` on the caller's transaction (platform §2.3): `id` is the event
 * ID and `topic` the event type. A rolled-back transaction leaves no row, so nothing is relayed.
 */
export async function appendToOutbox(tx: TxQuery, event: DomainEvent): Promise<void> {
  await tx.query('INSERT INTO kernel.outbox (id, topic, payload) VALUES ($1, $2, $3::jsonb)', [
    event.id,
    event.type,
    JSON.stringify(toEnvelope(event)),
  ]);
}
