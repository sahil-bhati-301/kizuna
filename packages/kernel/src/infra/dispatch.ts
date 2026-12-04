import type { Pool } from 'pg';
import type { DomainEvent } from '../domain/events.js';
import type { Logger } from '../logger.js';
import type { EventHandler } from './handlers.js';
import { appendToOutbox } from './outbox.js';
import { withUserTx, type UserScope, type UserTx } from './user-tx.js';

/** Delivers committed events to in-process handlers. Never rejects for a handler failure. */
export interface Dispatcher {
  dispatch(events: readonly DomainEvent[]): Promise<void>;
}

export interface DispatcherOptions {
  readonly pool: Pool;
  readonly handlers: readonly EventHandler[];
  readonly logger: Logger;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Post-commit in-process dispatch (platform §2.3, W05-4 AC4): passes each event object, unchanged,
 * to every handler subscribed to its type. A handler failure is logged at error with `eventId` and
 * `consumer` and does not stop the others; the outbox copy still delivers the event later.
 */
export function createDispatcher({ pool, handlers, logger }: DispatcherOptions): Dispatcher {
  return {
    async dispatch(events) {
      for (const event of events) {
        const subscribed = handlers.filter((h) => h.eventType === event.type);
        const results = await Promise.allSettled(subscribed.map((h) => h.handle(pool, event)));
        results.forEach((result, i) => {
          if (result.status === 'fulfilled') return;
          logger.error('in-process event handler failed; the outbox copy will retry it', {
            eventId: event.id,
            eventType: event.type,
            consumer: subscribed[i]!.consumer,
            error: errorMessage(result.reason),
          });
        });
      }
    },
  };
}

export interface CommandDeps {
  /** The app pool (`kizuna_app`). */
  readonly pool: Pool;
  readonly dispatcher: Dispatcher;
  readonly logger: Logger;
}

/** Adds an event to the command: written to the outbox now, dispatched after commit. */
export type Emit = (event: DomainEvent) => Promise<void>;

/**
 * Runs a state-changing command (platform §2.3): one user-scoped transaction in which `emit`
 * writes each event to `kernel.outbox`. After commit, the same event objects go to the dispatcher.
 * A rolled-back command dispatches nothing. A dispatch failure is logged and never fails the
 * command: the outbox is the durability guarantee.
 */
export async function runCommand<T>(
  { pool, dispatcher, logger }: CommandDeps,
  ctx: UserScope,
  fn: (tx: UserTx, emit: Emit) => Promise<T>,
): Promise<T> {
  const emitted: DomainEvent[] = [];
  const result = await withUserTx(pool, ctx, async (tx) => {
    const emit: Emit = async (event) => {
      await appendToOutbox(tx, event);
      emitted.push(event);
    };
    return fn(tx, emit);
  });
  if (emitted.length > 0) {
    try {
      await dispatcher.dispatch(emitted);
    } catch (error) {
      for (const event of emitted)
        logger.error('post-commit dispatch failed; the outbox copy will deliver the event', {
          eventId: event.id,
          eventType: event.type,
          error: errorMessage(error),
        });
    }
  }
  return result;
}
