// W05-4 with real pg-boss (Testcontainers): Q1a per-consumer queues, Q3a retry policy and dead
// letter (AC6), two relays at once never send a row twice (AC2), both delivery orders through the
// queue (AC4), and the end-to-end exactly-once run (AC5: N >= 50 TestPing events, relay restarts,
// duplicate sends, in-process dispatch interleaved). Kernel-level checks without pg-boss live in
// packages/persistence/test/outbox.test.ts.
// Q4a and Q5a: the owner migrates (Drizzle journal, then the pgboss schema) and reads results;
// commands and in-process dispatch run as kizuna_app (the API); the worker (pg-boss, relay and
// queued handlers) runs as kizuna_worker (worker pool and worker connection string).
import {
  createEvent,
  createFakeClock,
  createIdGenerator,
  createMemoryLogger,
  createSeededRng,
  type DomainEvent,
} from '@kizuna/kernel';
import {
  createDispatcher,
  defineHandler,
  queueName,
  runCommand,
  type Dispatcher,
  type EventHandler,
  type TxQuery,
} from '@kizuna/kernel/db';
import {
  APP_ROLE,
  runMigrations,
  setAppRolePassword,
  setWorkerRolePassword,
  WORKER_ROLE,
} from '@kizuna/persistence';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startEventWorker, type EventWorker } from './compose.js';
import { installJobQueue } from './job-queue.js';

function dockerAvailable(): boolean {
  try {
    execFileSync('docker', ['info'], { stdio: 'ignore', timeout: 15_000 });
    return true;
  } catch {
    return false;
  }
}
const ci = process.env.CI === 'true' || process.env.CI === '1';
const run = ci || dockerAvailable();
if (!run) console.warn('event-worker.test: Docker not available; skipped (never skipped in CI)');

const USER = '0190a000-0000-7000-8000-0000000000aa';
const clock = createFakeClock(new Date('2026-12-03T00:00:00Z'));
const newId = createIdGenerator({ clock, rng: createSeededRng(454) });
const ping = (message: string) => createEvent({ newId, clock }, 'TestPing', { message });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor(check: () => Promise<boolean>, ms = 60_000, label = 'condition') {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await sleep(100);
  }
  throw new Error(`timed out waiting for ${label}`);
}

describe.skipIf(!run)('event worker with pg-boss (Testcontainers Postgres)', () => {
  let container: StartedPostgreSqlContainer;
  /** kizuna_worker connection string (pg-boss at runtime). */
  let workerUri: string;
  /** Owner: migrations, fixtures and checks. */
  let owner: pg.Pool;
  /** kizuna_app: commands and in-process dispatch (the API). */
  let pool: pg.Pool;
  /** kizuna_worker: the event worker's relay and handler transactions (Q5a). */
  let workerPool: pg.Pool;
  const workers: EventWorker[] = [];

  const count = async (sql: string, values: unknown[] = []) =>
    Number((await owner.query<{ n: string }>(sql, values)).rows[0]!.n);
  const effects = (consumer: string) =>
    count('SELECT count(*) AS n FROM test_fx.effect WHERE consumer = $1', [consumer]);
  const distinctEffects = (consumer: string) =>
    count('SELECT count(DISTINCT event_id) AS n FROM test_fx.effect WHERE consumer = $1', [
      consumer,
    ]);
  const processed = (consumer: string) =>
    count('SELECT count(*) AS n FROM kernel.processed_event WHERE consumer = $1', [consumer]);

  function counting(consumer: string): EventHandler {
    return defineHandler(consumer, 'TestPing', async (tx: TxQuery, event: DomainEvent) => {
      await tx.query('INSERT INTO test_fx.effect (consumer, event_id) VALUES ($1, $2)', [
        consumer,
        event.id,
      ]);
    });
  }

  async function start(
    handlers: readonly EventHandler[],
    extra: Partial<Parameters<typeof startEventWorker>[0]> = {},
  ) {
    const { logger, entries } = createMemoryLogger();
    const worker = await startEventWorker({
      pool: workerPool,
      connectionString: workerUri,
      logger,
      handlers,
      relayIntervalMs: 25,
      pollingIntervalSeconds: 0.5,
      ...extra,
    });
    workers.push(worker);
    return { worker, entries };
  }

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start();
    owner = new pg.Pool({ connectionString: container.getConnectionUri(), max: 5 });
    await runMigrations(owner);
    await installJobQueue(container.getConnectionUri());
    const password = randomBytes(18).toString('base64url');
    await setAppRolePassword(owner, password);
    const app = new URL(container.getConnectionUri());
    app.username = APP_ROLE;
    app.password = password;
    pool = new pg.Pool({ connectionString: app.toString(), max: 20 });
    const workerPassword = randomBytes(18).toString('base64url');
    await setWorkerRolePassword(owner, workerPassword);
    const w = new URL(container.getConnectionUri());
    w.username = WORKER_ROLE;
    w.password = workerPassword;
    workerUri = w.toString();
    workerPool = new pg.Pool({ connectionString: workerUri, max: 20 });
    await owner.query('CREATE SCHEMA test_fx');
    await owner.query(
      'CREATE TABLE test_fx.effect (consumer text NOT NULL, event_id uuid NOT NULL)',
    );
    await owner.query('GRANT USAGE ON SCHEMA test_fx TO kizuna_app');
    await owner.query('GRANT SELECT, INSERT ON test_fx.effect TO kizuna_app');
  });

  afterAll(async () => {
    for (const w of workers) await w.stop().catch(() => {});
    await pool?.end().catch(() => {});
    await workerPool?.end().catch(() => {});
    await owner?.end().catch(() => {});
    await container?.stop().catch(() => {});
  });

  it('Q1a and Q3a: each consumer gets its own queue with retry 5, backoff from 10 s and a dead letter', async () => {
    const { worker } = await start([counting('qa'), counting('qb')]);
    for (const c of ['qa', 'qb']) {
      const q = await worker.boss.getQueue(queueName(c, 'TestPing'));
      expect(q).not.toBeNull();
      expect(q).toMatchObject({ retryLimit: 5, retryDelay: 10, retryBackoff: true });
      expect(q!.deadLetter).toBeTruthy();
      expect(q!.deadLetter).not.toBe(queueName(c, 'TestPing'));
    }
    await worker.stop();
  });

  it('AC2: two workers relaying at once send each row to each consumer queue exactly once', async () => {
    const h = counting('twin');
    const w1 = (await start([h])).worker;
    const w2 = (await start([h])).worker;
    const { logger } = createMemoryLogger();
    const noDispatch: Dispatcher = { dispatch: async () => {} };
    const events = Array.from({ length: 60 }, (_, i) => ping(`twin-${i}`));
    for (const e of events)
      await runCommand({ pool, dispatcher: noDispatch, logger }, { userId: USER }, (_tx, emit) =>
        emit(e),
      );
    const drain = async (w: EventWorker) => {
      while ((await w.relayOnce()) > 0);
    };
    await Promise.all([drain(w1), drain(w2), drain(w1), drain(w2)]);
    const jobs = await w1.boss.findJobs<{ id: string }>(queueName('twin', 'TestPing'));
    const perEvent = new Map<string, number>();
    for (const j of jobs) perEvent.set(j.data.id, (perEvent.get(j.data.id) ?? 0) + 1);
    expect(perEvent.size).toBe(60);
    expect([...perEvent.values()].every((n) => n === 1)).toBe(true);
    await waitFor(async () => (await processed('twin')) === 60, 60_000, 'twin processed');
    expect(await effects('twin')).toBe(60);
    await w1.stop();
    await w2.stop();
  });

  it('AC4: in-process dispatch and the queued copy run the handler once, in either order', async () => {
    const h = counting('both');
    const { logger } = createMemoryLogger();
    const real = createDispatcher({ pool, handlers: [h], logger });
    // Order 1: dispatch right after commit, queue copy later.
    const first = ping('dispatch-first');
    await runCommand({ pool, dispatcher: real, logger }, { userId: USER }, (_tx, emit) =>
      emit(first),
    );
    await waitFor(async () => (await processed('both')) === 1, 10_000, 'in-process run');
    const { worker } = await start([h]);
    await worker.relayOnce();
    // Order 2: the queue copy runs first, then the deferred in-process dispatch of the same object.
    let deferred: readonly DomainEvent[] = [];
    const holding: Dispatcher = { dispatch: async (evs) => void (deferred = evs) };
    const second = ping('queue-first');
    await runCommand({ pool, dispatcher: holding, logger }, { userId: USER }, (_tx, emit) =>
      emit(second),
    );
    await worker.relayOnce();
    await waitFor(async () => (await processed('both')) === 2, 30_000, 'queued run');
    expect(deferred[0]).toBe(second);
    await real.dispatch(deferred);
    await waitFor(
      async () =>
        (await worker.boss.findJobs<{ id: string }>(queueName('both', 'TestPing'))).every(
          (j) => j.state === 'completed',
        ),
      30_000,
      'queue drained',
    );
    expect(await effects('both')).toBe(2);
    expect(await distinctEffects('both')).toBe(2);
    await worker.stop();
  });

  it('AC6: a handler that always throws stops after the retry limit, lands in the dead letter queue and logs the event ID', async () => {
    let attempts = 0;
    const poison = defineHandler('poison', 'TestPing', async () => {
      attempts += 1;
      throw new Error('always fails');
    });
    // Retry settings shortened for the test; the default policy is asserted above.
    const { worker, entries } = await start([poison], {
      retry: { retryLimit: 2, retryDelay: 0, retryBackoff: false },
    });
    const { logger } = createMemoryLogger();
    const e = ping('poison');
    await runCommand(
      { pool, dispatcher: { dispatch: async () => {} }, logger },
      { userId: USER },
      (_tx, emit) => emit(e),
    );
    await worker.relayOnce();
    const q = await worker.boss.getQueue(queueName('poison', 'TestPing'));
    const dlq = q!.deadLetter!;
    await waitFor(
      async () => (await worker.boss.findJobs<{ id: string }>(dlq)).some((j) => j.data.id === e.id),
      60_000,
      'dead letter',
    );
    expect(attempts).toBe(3);
    expect(await processed('poison')).toBe(0);
    const errors = entries.filter((x) => x.level === 'error' && x.fields.eventId === e.id);
    expect(errors.length).toBeGreaterThanOrEqual(1);
    await worker.stop();
  });

  it('AC5: N = 60 TestPing events, relay restarts, duplicate sends and in-process dispatch give exactly N effects per consumer', async () => {
    const N = 60;
    const consumers = ['e2eA', 'e2eB'];
    const handlers = consumers.map(counting);
    const { logger } = createMemoryLogger();
    const real = createDispatcher({ pool, handlers, logger });
    const deferred: DomainEvent[] = [];
    const holding: Dispatcher = { dispatch: async (evs) => void deferred.push(...evs) };
    const none: Dispatcher = { dispatch: async () => {} };
    const events: DomainEvent[] = [];

    let current = (await start(handlers)).worker;
    for (let i = 0; i < N; i++) {
      if (i === 20) {
        await current.stop(); // relay restart: events 20..39 wait in the outbox
      }
      if (i === 40) current = (await start(handlers)).worker;
      const dispatcher = i % 3 === 0 ? real : i % 3 === 1 ? holding : none;
      const e = ping(`e2e-${i}`);
      events.push(e);
      await runCommand({ pool, dispatcher, logger }, { userId: USER }, (_tx, emit) => emit(e));
      if (i % 7 === 0) void real.dispatch([e]); // duplicate in-process delivery, concurrent
    }
    // A second worker joins, then the first restarts again.
    const second = (await start(handlers)).worker;
    await current.stop();
    current = (await start(handlers)).worker;

    // Duplicate sends: once published, unmark every fifth event so the relay sends it again.
    const dupIds = events.filter((_, i) => i % 5 === 0).map((e) => e.id);
    await waitFor(
      async () =>
        (await count(
          'SELECT count(*) AS n FROM kernel.outbox WHERE id = ANY($1) AND published_at IS NOT NULL',
          [dupIds],
        )) === dupIds.length,
      30_000,
      'first publish',
    );
    await owner.query('UPDATE kernel.outbox SET published_at = NULL WHERE id = ANY($1)', [dupIds]);
    await Promise.all([
      current.relayOnce(),
      second.relayOnce(),
      real.dispatch(deferred),
      real.dispatch(deferred),
    ]);

    for (const c of consumers)
      await waitFor(async () => (await processed(c)) === N, 90_000, `${c} processed`);
    await waitFor(
      async () => {
        for (const c of consumers) {
          const jobs = await current.boss.findJobs<{ id: string }>(queueName(c, 'TestPing'));
          if (!jobs.every((j) => j.state === 'completed')) return false;
        }
        return true;
      },
      60_000,
      'queues drained',
    );
    for (const c of consumers) {
      expect(await effects(c)).toBe(N);
      expect(await distinctEffects(c)).toBe(N);
      expect(await processed(c)).toBe(N);
      const jobs = await current.boss.findJobs<{ id: string }>(queueName(c, 'TestPing'));
      expect(jobs.length).toBeGreaterThan(N); // the duplicate sends reached the queue
    }
    expect(await count('SELECT count(*) AS n FROM kernel.outbox WHERE published_at IS NULL')).toBe(
      0,
    );
    await current.stop();
    await second.stop();
  }, 240_000);
});
