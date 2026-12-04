// W05-4 against Postgres (kernel level, no pg-boss): AC1 outbox in the command's transaction,
// AC2 relay claims with FOR UPDATE SKIP LOCKED and marks published_at in the send transaction
// (Q2a), AC3 dedup by (consumer, event_id), AC4 both delivery orders, and a fast-check property
// over random interleavings of relay, duplicate sends and in-process dispatch (AC5).
// The pg-boss path (two workers, retries, dead letter, N >= 50 end to end) is in
// apps/server/src/event-worker.test.ts.
// Q4a and Q5a: commands and in-process dispatch run on an app pool (kizuna_app, as the API does);
// the relay and queued handler deliveries run on a worker pool (kizuna_worker); the owner pool
// only creates fixtures, resets tables and reads the results.
import {
  createFakeClock,
  createIdGenerator,
  createMemoryLogger,
  createSeededRng,
  createEvent,
  type DomainEvent,
} from '@kizuna/kernel';
import {
  appendToOutbox,
  createDispatcher,
  defineHandler,
  relayOnce,
  runCommand,
  withUserTx,
  type Dispatcher,
  type EventHandler,
  type TxQuery,
} from '@kizuna/kernel/db';
import fc from 'fast-check';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { skipReason, startTestDatabase, type TestDatabase } from './harness.js';
import { createFixtureTable, noteRepo } from './isolation.js';

const reason = skipReason();
if (reason) console.warn(`[persistence] skipping outbox test: ${reason}`);

const USER = '0190a000-0000-7000-8000-0000000000aa';
const clock = createFakeClock(new Date('2026-12-03T00:00:00Z'));
const newId = createIdGenerator({ clock, rng: createSeededRng(54) });
const ping = (message: string) => createEvent({ newId, clock }, 'TestPing', { message });

/** A handler whose effect is one row in test_fx.effect per run (no unique key: repeats show). */
function counting(consumer: string, opts: { failTimes?: number } = {}): EventHandler {
  let fails = opts.failTimes ?? 0;
  return defineHandler(consumer, 'TestPing', async (tx: TxQuery, event: DomainEvent) => {
    await tx.query('INSERT INTO test_fx.effect (consumer, event_id) VALUES ($1, $2)', [
      consumer,
      event.id,
    ]);
    if (fails > 0) {
      fails -= 1;
      throw new Error(`transient failure in ${consumer}`);
    }
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(reason !== undefined)('outbox, relay and handler dedup (Postgres)', () => {
  let db: TestDatabase;
  /** Owner: fixtures, resets and checks. */
  let owner: pg.Pool;
  /** kizuna_app: commands and in-process dispatch (the API). */
  let pool: pg.Pool;
  /** kizuna_worker: relay and queued handler deliveries (Q5a). */
  let worker: pg.Pool;

  const count = async (sql: string, values: unknown[] = []) =>
    Number((await owner.query<{ n: string }>(sql, values)).rows[0]!.n);
  const effects = (consumer: string, eventId?: string) =>
    eventId
      ? count('SELECT count(*) AS n FROM test_fx.effect WHERE consumer = $1 AND event_id = $2', [
          consumer,
          eventId,
        ])
      : count('SELECT count(*) AS n FROM test_fx.effect WHERE consumer = $1', [consumer]);
  const processed = (consumer: string) =>
    count('SELECT count(*) AS n FROM kernel.processed_event WHERE consumer = $1', [consumer]);

  beforeAll(async () => {
    db = await startTestDatabase();
    owner = db.pool;
    pool = db.createAppPool({ max: 20 });
    worker = db.createWorkerPool({ max: 20 });
    await owner.query('CREATE SCHEMA test_fx');
    await owner.query(
      'CREATE TABLE test_fx.effect (consumer text NOT NULL, event_id uuid NOT NULL)',
    );
    await owner.query('GRANT USAGE ON SCHEMA test_fx TO kizuna_app');
    await owner.query('GRANT SELECT, INSERT ON test_fx.effect TO kizuna_app');
  }, 120_000);
  afterAll(async () => {
    await db?.stop();
  });
  beforeEach(async () => {
    await owner.query('TRUNCATE kernel.outbox, kernel.processed_event, test_fx.effect');
  });

  describe('AC1: appendToOutbox in the caller transaction', () => {
    it('writes outbox.id = event.id and topic = event.type, unpublished', async () => {
      const e = ping('a');
      await withUserTx(pool, { userId: USER }, (tx) => appendToOutbox(tx, e));
      const { rows } = await owner.query('SELECT id, topic, published_at FROM kernel.outbox');
      expect(rows).toEqual([{ id: e.id, topic: 'TestPing', published_at: null }]);
    });

    it('a rolled-back transaction leaves no outbox row', async () => {
      await expect(
        withUserTx(pool, { userId: USER }, async (tx) => {
          await appendToOutbox(tx, ping('b'));
          throw new Error('rollback');
        }),
      ).rejects.toThrow('rollback');
      expect(await count('SELECT count(*) AS n FROM kernel.outbox')).toBe(0);
    });

    it('a rolled-back command dispatches nothing and leaves no outbox, dedup or effect row', async () => {
      const { logger } = createMemoryLogger();
      const dispatcher = createDispatcher({ pool, handlers: [counting('alpha')], logger });
      await expect(
        runCommand({ pool, dispatcher, logger }, { userId: USER }, async (_tx, emit) => {
          await emit(ping('c'));
          throw new Error('command failed');
        }),
      ).rejects.toThrow('command failed');
      await sleep(50);
      expect(await count('SELECT count(*) AS n FROM kernel.outbox')).toBe(0);
      expect(await processed('alpha')).toBe(0);
      expect(await effects('alpha')).toBe(0);
    });
  });

  describe('AC2: relayOnce', () => {
    it('publishes each unpublished row once with the original event, and sets published_at', async () => {
      const events = [ping('r1'), ping('r2'), ping('r3')];
      await withUserTx(pool, { userId: USER }, async (tx) => {
        for (const e of events) await appendToOutbox(tx, e);
      });
      const sent: DomainEvent[] = [];
      const publish = async (_tx: TxQuery, e: DomainEvent) => {
        sent.push(e);
      };
      expect(await relayOnce({ pool: worker, publish, batchSize: 10 })).toBe(3);
      expect(await relayOnce({ pool: worker, publish, batchSize: 10 })).toBe(0);
      expect(sent.map((e) => e.id).sort()).toEqual(events.map((e) => e.id).sort());
      for (const e of events) {
        const got = sent.find((s) => s.id === e.id)!;
        expect(got.type).toBe(e.type);
        expect(got.payload).toEqual(e.payload);
        expect(new Date(got.occurredAt).toISOString()).toBe(e.occurredAt.toISOString());
      }
      expect(
        await count('SELECT count(*) AS n FROM kernel.outbox WHERE published_at IS NULL'),
      ).toBe(0);
    });

    it('Q2a: the send runs in the relay transaction, so a failed send leaves the row unpublished', async () => {
      const e = ping('fail-send');
      await withUserTx(pool, { userId: USER }, (tx) => appendToOutbox(tx, e));
      const seenInTx: unknown[] = [];
      await expect(
        relayOnce({
          pool: worker,
          publish: async (tx) => {
            // The row is locked by this transaction, still unpublished from outside.
            seenInTx.push((await tx.query('SELECT 1 AS ok')).rows[0]);
            throw new Error('queue down');
          },
          batchSize: 10,
        }),
      ).rejects.toThrow('queue down');
      expect(seenInTx).toEqual([{ ok: 1 }]);
      expect(
        await count('SELECT count(*) AS n FROM kernel.outbox WHERE published_at IS NULL'),
      ).toBe(1);
      const sent: string[] = [];
      expect(
        await relayOnce({
          pool: worker,
          publish: async (_tx, ev) => void sent.push(ev.id),
          batchSize: 10,
        }),
      ).toBe(1);
      expect(sent).toEqual([e.id]);
    });

    it("two relays at once skip each other's locked rows and never send a row twice", async () => {
      const events = Array.from({ length: 20 }, (_, i) => ping(`c${i}`));
      await withUserTx(pool, { userId: USER }, async (tx) => {
        for (const e of events) await appendToOutbox(tx, e);
      });
      let open!: () => void;
      const gate = new Promise<void>((r) => (open = r));
      const sent1: string[] = [];
      const sent2: string[] = [];
      const relay1 = relayOnce({
        pool: worker,
        publish: async (_tx, e) => {
          sent1.push(e.id);
          await gate;
        },
        batchSize: 10,
      });
      while (sent1.length === 0) await sleep(10);
      // relay1 holds row locks; with SKIP LOCKED relay2 takes the other rows without waiting.
      const relay2 = relayOnce({
        pool: worker,
        publish: async (_tx, e) => void sent2.push(e.id),
        batchSize: 10,
      });
      const winner = await Promise.race([
        relay2.then(() => 'relay2'),
        sleep(5_000).then(() => 'timeout'),
      ]);
      expect(winner).toBe('relay2');
      expect(await relay2).toBe(10);
      open();
      expect(await relay1).toBe(10);
      expect(new Set([...sent1, ...sent2]).size).toBe(20);
      expect(sent1.filter((id) => sent2.includes(id))).toEqual([]);
      expect(await relayOnce({ pool: worker, publish: async () => {}, batchSize: 10 })).toBe(0);
    });
  });

  describe('AC3: defineHandler dedup', () => {
    it('a second delivery of the same event is a no-op', async () => {
      const h = counting('alpha');
      const e = ping('d');
      expect(await h.handle(worker, e)).toBe('processed');
      expect(await h.handle(worker, e)).toBe('duplicate');
      expect(await effects('alpha', e.id)).toBe(1);
      expect(await processed('alpha')).toBe(1);
    });

    it('dedup is per consumer: another consumer still processes the event', async () => {
      const e = ping('per-consumer');
      expect(await counting('alpha').handle(worker, e)).toBe('processed');
      expect(await counting('beta').handle(worker, e)).toBe('processed');
      expect(await effects('alpha', e.id)).toBe(1);
      expect(await effects('beta', e.id)).toBe(1);
    });

    it('a throwing handler leaves no dedup row and no effect, and its retry processes it', async () => {
      const h = counting('alpha', { failTimes: 1 });
      const e = ping('retry');
      await expect(h.handle(worker, e)).rejects.toThrow(/transient failure/);
      expect(await processed('alpha')).toBe(0);
      expect(await effects('alpha')).toBe(0);
      expect(await h.handle(worker, e)).toBe('processed');
      expect(await processed('alpha')).toBe(1);
      expect(await effects('alpha')).toBe(1);
    });

    it('concurrent deliveries of one event: exactly one is processed', async () => {
      const h = counting('alpha');
      const e = ping('race');
      const results = await Promise.all(Array.from({ length: 5 }, () => h.handle(worker, e)));
      expect(results.filter((r) => r === 'processed')).toHaveLength(1);
      expect(results.filter((r) => r === 'duplicate')).toHaveLength(4);
      expect(await effects('alpha', e.id)).toBe(1);
    });

    it('a payload with userId runs the handler in a user-scoped transaction', async () => {
      const seen: (string | null)[] = [];
      const h = defineHandler('alpha', 'UserScoped', async (tx: TxQuery) => {
        const { rows } = await tx.query<{ u: string | null }>(
          "SELECT nullif(current_setting('app.user_id', true), '') AS u",
        );
        seen.push(rows[0]!.u);
      });
      await h.handle(worker, createEvent({ newId, clock }, 'UserScoped', { userId: USER }));
      await h.handle(worker, createEvent({ newId, clock }, 'UserScoped', { message: 'none' }));
      expect(seen).toEqual([USER, null]);
    });
  });

  describe('AC4: post-commit dispatch and the outbox path, in either order', () => {
    /** Relays the outbox and delivers each published event to `handler`, as the worker would. */
    async function outboxPath(handler: EventHandler) {
      const published: DomainEvent[] = [];
      await relayOnce({
        pool: worker,
        publish: async (_tx, e) => void published.push(e),
        batchSize: 100,
      });
      for (const e of published) await handler.handle(worker, e);
    }

    it('dispatch first, then the outbox copy: the handler runs once', async () => {
      const h = counting('alpha');
      const { logger } = createMemoryLogger();
      const dispatcher = createDispatcher({ pool, handlers: [h], logger });
      const e = ping('order-1');
      await runCommand({ pool, dispatcher, logger }, { userId: USER }, (_tx, emit) => emit(e));
      for (let i = 0; i < 50 && (await processed('alpha')) === 0; i++) await sleep(20);
      await outboxPath(h);
      expect(await effects('alpha', e.id)).toBe(1);
      expect(await processed('alpha')).toBe(1);
    });

    it('outbox copy first, then the deferred in-process dispatch of the same object: runs once', async () => {
      const h = counting('alpha');
      const { logger } = createMemoryLogger();
      const real = createDispatcher({ pool, handlers: [h], logger });
      let deferred: readonly DomainEvent[] = [];
      const holding: Dispatcher = { dispatch: async (events) => void (deferred = events) };
      const e = ping('order-2');
      await runCommand({ pool, dispatcher: holding, logger }, { userId: USER }, (_tx, emit) =>
        emit(e),
      );
      expect(deferred[0]).toBe(e);
      await outboxPath(h);
      await real.dispatch(deferred);
      expect(await effects('alpha', e.id)).toBe(1);
      expect(await processed('alpha')).toBe(1);
    });

    it('a failing in-process dispatch is logged, the command succeeds, and the outbox copy runs the handler', async () => {
      const h = counting('alpha', { failTimes: 1 });
      const { logger, entries } = createMemoryLogger();
      const dispatcher = createDispatcher({ pool, handlers: [h], logger });
      const e = ping('order-3');
      await expect(
        runCommand({ pool, dispatcher, logger }, { userId: USER }, async (_tx, emit) => {
          await emit(e);
          return 'done';
        }),
      ).resolves.toBe('done');
      for (let i = 0; i < 50 && !entries.some((x) => x.level === 'error'); i++) await sleep(20);
      expect(entries.find((x) => x.level === 'error')?.fields).toMatchObject({ eventId: e.id });
      expect(await effects('alpha')).toBe(0);
      await outboxPath(h);
      expect(await effects('alpha', e.id)).toBe(1);
    });
  });

  describe('AC5 property: random interleavings give effect count = event count per consumer', () => {
    it('relay, duplicate sends and in-process dispatch in any order and concurrency', async () => {
      let run = 0;
      const op = fc.record({
        kind: fc.constantFrom('dispatch', 'relay', 'duplicateSend', 'redeliver'),
        event: fc.nat(),
      });
      await fc.assert(
        fc.asyncProperty(
          fc.integer({ min: 1, max: 8 }),
          fc.array(op, { maxLength: 25 }),
          fc.integer({ min: 1, max: 4 }),
          async (n, ops, parallel) => {
            run += 1;
            const consumers = [`p${run}a`, `p${run}b`];
            const handlers = consumers.map((c) => counting(c));
            const { logger } = createMemoryLogger();
            const dispatcher = createDispatcher({ pool, handlers, logger });
            const events: DomainEvent[] = [];
            for (let i = 0; i < n; i++) {
              const e = ping(`prop-${run}-${i}`);
              events.push(e);
              await withUserTx(pool, { userId: USER }, (tx) => appendToOutbox(tx, e));
            }
            const delivered: DomainEvent[] = [];
            const deliver = async (e: DomainEvent) => {
              delivered.push(e);
              await Promise.all(handlers.map((h) => h.handle(worker, e)));
            };
            const step = async (o: { kind: string; event: number }) => {
              const e = events[o.event % n]!;
              if (o.kind === 'dispatch') await dispatcher.dispatch([e]);
              else if (o.kind === 'relay')
                await relayOnce({
                  pool: worker,
                  publish: async (_tx, ev) => void delivered.push(ev),
                  batchSize: 3,
                });
              else if (o.kind === 'duplicateSend') {
                // A repeat send (e.g. a crash before the mark under at-least-once): unmark and relay again.
                await owner.query('UPDATE kernel.outbox SET published_at = NULL WHERE id = $1', [
                  e.id,
                ]);
                await relayOnce({
                  pool: worker,
                  publish: async (_tx, ev) => void delivered.push(ev),
                  batchSize: 3,
                });
              } else await deliver(e);
            };
            for (let i = 0; i < ops.length; i += parallel)
              await Promise.all(ops.slice(i, i + parallel).map(step));
            // Drain: relay everything left, then deliver every relayed copy (duplicates included).
            while (
              (await relayOnce({
                pool: worker,
                publish: async (_tx, ev) => void delivered.push(ev),
                batchSize: 3,
              })) > 0
            );
            for (const e of [...delivered])
              await Promise.all(handlers.map((h) => h.handle(worker, e)));
            for (const c of consumers) {
              expect(await effects(c)).toBe(n);
              expect(await processed(c)).toBe(n);
            }
          },
        ),
        { numRuns: 25 },
      );
    }, 120_000);
  });
  describe('Q5a: kizuna_app appends only; kizuna_worker relays and handles under RLS', () => {
    const denied = { code: '42501' };

    it('kizuna_app can INSERT into kernel.outbox but cannot SELECT or UPDATE it', async () => {
      const e = ping('app-only-inserts');
      await withUserTx(pool, { userId: USER }, (tx) => appendToOutbox(tx, e));
      await expect(pool.query('SELECT id, payload FROM kernel.outbox')).rejects.toMatchObject(
        denied,
      );
      await expect(
        pool.query('UPDATE kernel.outbox SET published_at = now() WHERE id = $1', [e.id]),
      ).rejects.toMatchObject(denied);
      await expect(
        relayOnce({ pool, publish: async () => {}, batchSize: 10 }),
      ).rejects.toMatchObject(denied);
      expect(
        await count('SELECT count(*) AS n FROM kernel.outbox WHERE published_at IS NULL'),
      ).toBe(1);
    });

    it('kizuna_app has nothing on pgboss; kizuna_worker has USAGE and no CREATE', async () => {
      const { rows } = await owner.query<{ role: string; usage: boolean; create: boolean }>(
        `SELECT r AS role, has_schema_privilege(r, 'pgboss', 'USAGE') AS usage,
                has_schema_privilege(r, 'pgboss', 'CREATE') AS create
           FROM unnest(ARRAY['kizuna_app', 'kizuna_worker']) AS r ORDER BY r`,
      );
      expect(rows).toEqual([
        { role: 'kizuna_app', usage: false, create: false },
        { role: 'kizuna_worker', usage: true, create: false },
      ]);
    });

    it('kizuna_worker logs in without superuser or BYPASSRLS', async () => {
      const { rows } = await worker.query<{ who: string; su: boolean; bypass: boolean }>(
        `SELECT current_user AS who, rolsuper AS su, rolbypassrls AS bypass
           FROM pg_roles WHERE rolname = current_user`,
      );
      expect(rows).toEqual([{ who: 'kizuna_worker', su: false, bypass: false }]);
    });

    it('kizuna_worker inherits kizuna_app grants but cannot SET ROLE kizuna_app', async () => {
      const { rows } = await owner.query<{ usage: boolean; set: boolean }>(
        `SELECT pg_has_role('kizuna_worker', 'kizuna_app', 'USAGE') AS usage,
                pg_has_role('kizuna_worker', 'kizuna_app', 'SET') AS set`,
      );
      expect(rows).toEqual([{ usage: true, set: false }]);
      await expect(worker.query('SET ROLE kizuna_app')).rejects.toMatchObject(denied);
    });

    it('kizuna_worker can insert dedup rows but cannot UPDATE or DELETE kernel.processed_event', async () => {
      const e = ping('worker-dedup');
      expect(await counting('wdedup').handle(worker, e)).toBe('processed');
      await expect(
        worker.query("UPDATE kernel.processed_event SET consumer = 'x' WHERE event_id = $1", [
          e.id,
        ]),
      ).rejects.toMatchObject(denied);
      await expect(
        worker.query('DELETE FROM kernel.processed_event WHERE event_id = $1', [e.id]),
      ).rejects.toMatchObject(denied);
      await expect(worker.query('TRUNCATE kernel.processed_event')).rejects.toMatchObject(denied);
      expect(await processed('wdedup')).toBe(1);
    });

    it('kizuna_worker reaches user tables through withUserTx, and RLS still isolates users', async () => {
      await createFixtureTable(db);
      const other = '0190a000-0000-7000-8000-0000000000bb';
      const { id } = await withUserTx(worker, { userId: USER }, (tx) =>
        noteRepo.create(tx, 'worker-wrote-this'),
      );
      expect(
        await withUserTx(worker, { userId: USER }, (tx) => noteRepo.getById(tx, id)),
      ).toMatchObject({ id, user_id: USER });
      expect(await withUserTx(worker, { userId: other }, (tx) => noteRepo.list(tx))).toEqual([]);
      expect((await worker.query('SELECT * FROM test_fixture.note')).rows).toEqual([]);
    });
  });
});
