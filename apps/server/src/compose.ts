import type { DomainEvent, Logger } from '@kizuna/kernel';
import {
  deadLetterQueueName,
  fromEnvelope,
  relayOnce as relayOutboxOnce,
  RETRY_POLICY,
  toEnvelope,
  type EventEnvelope,
  type EventHandler,
  type RetryPolicy,
  type TxQuery,
} from '@kizuna/kernel/db';
import type pg from 'pg';
import { PgBoss, type Db, type JobWithMetadata } from 'pg-boss';
import { runtimeBossOptions } from './job-queue.js';

export interface EventWorkerOptions {
  /** Worker pool (`kizuna_worker`) for the relay and handler transactions (W05-4 Q4a, Q5a). */
  readonly pool: pg.Pool;
  /** Worker-role connection string for pg-boss's own pool (`migrate: false`). */
  readonly connectionString: string;
  readonly logger: Logger;
  readonly handlers: readonly EventHandler[];
  /** Pause between relay passes once the outbox is drained. Default 1000 ms. */
  readonly relayIntervalMs?: number;
  /** Outbox rows claimed per relay transaction. Default 100. */
  readonly relayBatchSize?: number;
  /** How often each consumer queue is polled. Default 2 s (pg-boss minimum 0.5 s). */
  readonly pollingIntervalSeconds?: number;
  /** Retry settings of every consumer queue. Default `RETRY_POLICY` (Q3a); tests shorten it. */
  readonly retry?: RetryPolicy;
}

export interface EventWorker {
  readonly boss: PgBoss;
  /** One relay pass now (also runs on its own loop). Returns the rows published. */
  relayOnce(): Promise<number>;
  /** Stops the relay loop and pg-boss (waits for running jobs). Leaves `pool` open. */
  stop(): Promise<void>;
}

/** Dead-letter queues keep their (completed) jobs 30 days for replay (runbook W16), no retries. */
export const DEAD_LETTER_SETTINGS = Object.freeze({
  retryLimit: 0,
  deleteAfterSeconds: 30 * 24 * 3600,
});

/**
 * The work callback of `<consumer>.<eventType>.dead`: logs each job at error with `eventId`, then
 * returns so pg-boss completes it. Catches every way a job dead-letters, not only a final throw.
 */
export function createDeadLetterWorker(
  log: Logger,
  handler: Pick<EventHandler, 'consumer' | 'eventType' | 'queue'>,
) {
  const deadLetter = deadLetterQueueName(handler.consumer, handler.eventType);
  return async (jobs: readonly Pick<JobWithMetadata<EventEnvelope>, 'id' | 'data'>[]) => {
    for (const job of jobs)
      log.error('event dead-lettered: retries exhausted, expired or its worker died', {
        eventId: job.data?.id,
        eventType: job.data?.type ?? handler.eventType,
        consumer: handler.consumer,
        queue: handler.queue,
        deadLetter,
        jobId: job.id,
      });
  };
}

/** pg-boss runs its statements on the relay transaction through this adapter (Q2a). */
function onTransaction(tx: TxQuery): Db {
  return { executeSql: (text: string, values?: unknown[]) => tx.query(text, values) };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Starts the event worker (platform §2.3, §7.6): pg-boss as `kizuna_worker`, one queue per consumer
 * and event type subscribed to that type (Q1a), with retries and a dead-letter queue (Q3a), a
 * pg-boss worker per queue running the handler, and the `outbox.relay` loop publishing outbox rows
 * to every subscribed queue in the relay transaction (Q2a).
 */
export async function startEventWorker(options: EventWorkerOptions): Promise<EventWorker> {
  const {
    pool,
    connectionString,
    logger,
    handlers,
    relayIntervalMs = 1_000,
    relayBatchSize = 100,
    pollingIntervalSeconds = 2,
    retry = RETRY_POLICY,
  } = options;
  const log = logger.child({ component: 'event-worker' });

  const boss = new PgBoss(runtimeBossOptions(connectionString));
  boss.on('error', (error) => log.error('pg-boss error', { error: errorMessage(error) }));
  await boss.start();

  try {
    for (const handler of handlers) {
      const deadLetter = deadLetterQueueName(handler.consumer, handler.eventType);
      const settings = { ...retry, deadLetter };
      await boss.createQueue(deadLetter, DEAD_LETTER_SETTINGS);
      await boss.updateQueue(deadLetter, DEAD_LETTER_SETTINGS);
      await boss.createQueue(handler.queue, settings);
      // createQueue keeps an existing queue as it is; bring its settings up to date.
      await boss.updateQueue(handler.queue, settings);
      await boss.subscribe(handler.eventType, handler.queue);
      await boss.work(
        handler.queue,
        { pollingIntervalSeconds, batchSize: 1, includeMetadata: true },
        async (jobs: JobWithMetadata<EventEnvelope>[]) => {
          for (const job of jobs) await runJob(handler, job);
        },
      );
      // Every job that reaches the dead-letter queue (last attempt threw, expired, or its worker
      // died) is logged at error here, then completed; the completed job is kept for replay.
      await boss.work(
        deadLetter,
        { pollingIntervalSeconds, batchSize: 10, includeMetadata: true },
        createDeadLetterWorker(log, handler),
      );
    }
  } catch (error) {
    await boss.stop({ graceful: false }).catch(() => {});
    throw error;
  }

  async function runJob(handler: EventHandler, job: JobWithMetadata<EventEnvelope>) {
    const event: DomainEvent = fromEnvelope(job.data);
    try {
      await handler.handle(pool, event);
    } catch (error) {
      const fields = {
        eventId: event.id,
        eventType: event.type,
        consumer: handler.consumer,
        queue: handler.queue,
        jobId: job.id,
        attempt: job.retryCount + 1,
        retryLimit: job.retryLimit,
        error: errorMessage(error),
      };
      if (job.retryCount >= job.retryLimit)
        log.error('event handler failed for the last time; job moved to the dead-letter queue', {
          ...fields,
          deadLetter: deadLetterQueueName(handler.consumer, handler.eventType),
        });
      else log.warn('event handler failed; pg-boss will retry it', fields);
      throw error;
    }
  }

  // One relay pass at a time per worker (the loop and relayOnce() calls queue up). Across workers,
  // SKIP LOCKED splits the rows. So a pass that returns 0 knows this worker holds no claimed row
  // still uncommitted: once every worker's pass returns 0, the outbox is published.
  let tail: Promise<unknown> = Promise.resolve();
  const relayOnce = (): Promise<number> => {
    const pass = () =>
      relayOutboxOnce({
        pool,
        batchSize: relayBatchSize,
        publish: (tx, event) =>
          boss.publish(event.type, toEnvelope(event), { db: onTransaction(tx) }),
      });
    const run = tail.then(pass, pass);
    tail = run.catch(() => {});
    return run;
  };

  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> = Promise.resolve();
  const loop = async (): Promise<void> => {
    try {
      while (!stopped && (await relayOnce()) === relayBatchSize);
    } catch (error) {
      log.error('outbox relay pass failed; rows stay unpublished for the next pass', {
        error: errorMessage(error),
      });
    }
    if (!stopped) timer = setTimeout(() => void (running = loop()), relayIntervalMs);
  };
  running = loop();

  return {
    boss,
    relayOnce,
    async stop() {
      if (stopped) return;
      stopped = true;
      clearTimeout(timer);
      await running;
      await boss.stop({ graceful: true, close: true });
    },
  };
}
