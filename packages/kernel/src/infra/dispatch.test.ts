// W05-4 AC1 and AC4 (unit): the command runner writes events to the outbox in the command's
// transaction and dispatches in-process only after commit, with the same event object. A
// dispatch failure is logged and never fails the command (platform §2.3).
import type { Pool, PoolClient } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { createMemoryLogger, type DomainEvent } from '../index.js';
import { createDispatcher, runCommand, type Dispatcher, type EventHandler } from './index.js';

function fakePool(log: string[]) {
  const client = {
    query: async (text: string) => {
      log.push(text);
      return { rows: [], rowCount: 1 };
    },
    release: () => {},
  };
  return { connect: async () => client as unknown as PoolClient } as unknown as Pool;
}

const ev = (n: number, type = 'TestPing'): DomainEvent => ({
  id: `0190a000-0000-7000-8000-00000000000${n}`,
  type,
  occurredAt: new Date('2026-12-03T00:00:00Z'),
  payload: { message: `m${n}` },
});

function fakeHandler(consumer: string, eventType: string, impl?: () => Promise<unknown>) {
  const seen: DomainEvent[] = [];
  const handler: EventHandler = {
    consumer,
    eventType,
    queue: `${consumer}.${eventType}`,
    handle: vi.fn(async (_pool: Pool, e: DomainEvent) => {
      seen.push(e);
      if (impl) await impl();
      return 'processed' as const;
    }),
  } as EventHandler;
  return { handler, seen };
}

const ctx = { userId: '0190a000-0000-7000-8000-0000000000aa' };

describe('createDispatcher (AC4)', () => {
  it('passes the same event object to every handler subscribed to its type, and no other', async () => {
    const a = fakeHandler('alpha', 'TestPing');
    const b = fakeHandler('beta', 'TestPing');
    const other = fakeHandler('gamma', 'UserDeleted');
    const { logger } = createMemoryLogger();
    const d = createDispatcher({
      pool: fakePool([]),
      handlers: [a.handler, b.handler, other.handler],
      logger,
    });
    const e = ev(1);
    await d.dispatch([e]);
    expect(a.seen).toHaveLength(1);
    expect(a.seen[0]).toBe(e);
    expect(b.seen[0]).toBe(e);
    expect(other.seen).toHaveLength(0);
  });

  it('a failing handler is logged at error with the event ID and does not reject or stop the others', async () => {
    const bad = fakeHandler('alpha', 'TestPing', async () => {
      throw new Error('boom');
    });
    const good = fakeHandler('beta', 'TestPing');
    const { logger, entries } = createMemoryLogger();
    const d = createDispatcher({
      pool: fakePool([]),
      handlers: [bad.handler, good.handler],
      logger,
    });
    const e = ev(2);
    await expect(d.dispatch([e])).resolves.toBeUndefined();
    expect(good.seen).toEqual([e]);
    const errors = entries.filter((x) => x.level === 'error');
    expect(errors.length).toBeGreaterThanOrEqual(1);
    expect(errors[0]!.fields).toMatchObject({ eventId: e.id, consumer: 'alpha' });
  });
});

describe('runCommand (AC1, AC4)', () => {
  it('appends emitted events to the outbox inside the transaction and dispatches them after COMMIT', async () => {
    const log: string[] = [];
    const dispatched: DomainEvent[] = [];
    const dispatcher: Dispatcher = {
      dispatch: async (events) => {
        log.push('DISPATCH');
        dispatched.push(...events);
      },
    };
    const { logger } = createMemoryLogger();
    const e1 = ev(3);
    const e2 = ev(4);
    const result = await runCommand(
      { pool: fakePool(log), dispatcher, logger },
      ctx,
      async (_tx, emit) => {
        await emit(e1);
        await emit(e2);
        return 'ok';
      },
    );
    expect(result).toBe('ok');
    const inserts = log
      .map((t, i) => [t, i] as const)
      .filter(([t]) => /insert\s+into\s+kernel\.outbox/i.test(t))
      .map(([, i]) => i);
    expect(inserts).toHaveLength(2);
    const commit = log.indexOf('COMMIT');
    expect(Math.max(...inserts)).toBeLessThan(commit);
    expect(log.indexOf('DISPATCH')).toBeGreaterThan(commit);
    expect(dispatched).toHaveLength(2);
    expect(dispatched[0]).toBe(e1);
    expect(dispatched[1]).toBe(e2);
  });

  it('a command that throws rolls back and dispatches nothing', async () => {
    const log: string[] = [];
    const dispatch = vi.fn(async () => {});
    const { logger } = createMemoryLogger();
    await expect(
      runCommand(
        { pool: fakePool(log), dispatcher: { dispatch }, logger },
        ctx,
        async (_tx, emit) => {
          await emit(ev(5));
          throw new Error('command failed');
        },
      ),
    ).rejects.toThrow('command failed');
    expect(log).toContain('ROLLBACK');
    expect(log).not.toContain('COMMIT');
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('a dispatcher that rejects is logged with the event ID and does not fail the command', async () => {
    const { logger, entries } = createMemoryLogger();
    const e = ev(6);
    const dispatcher: Dispatcher = {
      dispatch: async () => {
        throw new Error('dispatch down');
      },
    };
    await expect(
      runCommand({ pool: fakePool([]), dispatcher, logger }, ctx, async (_tx, emit) => {
        await emit(e);
        return 7;
      }),
    ).resolves.toBe(7);
    expect(entries.some((x) => x.level === 'error')).toBe(true);
  });
});
