// W05-4 AC3, Q1a, Q3a (unit): handler wrapper shape, queue naming and retry policy, and the
// transaction order defineHandler must follow. Dedup on conflict runs against Postgres in
// packages/persistence/test/outbox.test.ts.
import fc from 'fast-check';
import type { Pool, PoolClient } from 'pg';
import { describe, expect, it } from 'vitest';
import type { DomainEvent } from '../index.js';
import { defineHandler, queueName, RETRY_POLICY } from './index.js';

/** A fake pool with one client that records every statement in order. */
function fakePool() {
  const log: string[] = [];
  const values: (readonly unknown[])[] = [];
  const client = {
    query: async (text: string, v?: readonly unknown[]) => {
      log.push(text);
      values.push(v ?? []);
      return { rows: [{ event_id: 'x' }], rowCount: 1 };
    },
    release: () => {},
  };
  const pool = { connect: async () => client as unknown as PoolClient } as unknown as Pool;
  return { pool, log, values };
}

const event = (payload: unknown): DomainEvent => ({
  id: '0190a000-0000-7000-8000-000000000002',
  type: 'TestPing',
  occurredAt: new Date('2026-12-03T00:00:00Z'),
  payload,
});

describe('queue naming (Q1a)', () => {
  it('each consumer has its own queue <consumer>.<eventType>', () => {
    expect(queueName('engagement', 'ReviewRecorded')).toBe('engagement.ReviewRecorded');
  });

  it('property: the queue name is consumer, a dot, then the event type', () => {
    const word = fc.stringMatching(/^[a-zA-Z][a-zA-Z0-9]{0,15}$/);
    fc.assert(
      fc.property(word, word, (consumer, type) => {
        expect(queueName(consumer, type)).toBe(`${consumer}.${type}`);
        expect(defineHandler(consumer, type, async () => {}).queue).toBe(`${consumer}.${type}`);
      }),
    );
  });
});

describe('retry policy (Q3a)', () => {
  it('retries 5 times with exponential backoff from 10 s', () => {
    expect(RETRY_POLICY).toEqual({ retryLimit: 5, retryDelay: 10, retryBackoff: true });
  });
});

describe('defineHandler (AC3)', () => {
  it('exposes consumer, eventType and queue', () => {
    const h = defineHandler('alpha', 'TestPing', async () => {});
    expect(h).toMatchObject({ consumer: 'alpha', eventType: 'TestPing', queue: 'alpha.TestPing' });
    expect(typeof h.handle).toBe('function');
  });

  it('inserts the processed_event row inside the transaction before fn runs, then commits', async () => {
    const { pool, log } = fakePool();
    let atFn = -1;
    const h = defineHandler('alpha', 'TestPing', async (tx) => {
      atFn = log.length;
      await tx.query('SELECT 1');
    });
    await expect(h.handle(pool, event({ message: 'hi' }))).resolves.toBe('processed');
    const begin = log.indexOf('BEGIN');
    const dedup = log.findIndex((t) => /kernel\.processed_event/i.test(t));
    expect(begin).toBeGreaterThanOrEqual(0);
    expect(dedup).toBeGreaterThan(begin);
    expect(dedup).toBeLessThan(atFn);
    expect(log[atFn]).toBe('SELECT 1');
    expect(log.at(-1)).toBe('COMMIT');
  });

  it('a throwing fn rolls the dedup row back with its effects and rejects (so it is retried)', async () => {
    const { pool, log } = fakePool();
    const h = defineHandler('alpha', 'TestPing', async () => {
      throw new Error('boom');
    });
    await expect(h.handle(pool, event({ message: 'hi' }))).rejects.toThrow('boom');
    expect(log).toContain('ROLLBACK');
    expect(log).not.toContain('COMMIT');
  });

  it('a payload with userId runs in a user-scoped transaction (app.user_id set before the dedup insert)', async () => {
    const { pool, log, values } = fakePool();
    const userId = '0190a000-0000-7000-8000-0000000000aa';
    const h = defineHandler('alpha', 'TestPing', async () => {});
    await h.handle(pool, event({ userId }));
    const scope = log.findIndex((t) => /set_config\('app\.user_id'/.test(t));
    const dedup = log.findIndex((t) => /kernel\.processed_event/i.test(t));
    expect(scope).toBeGreaterThan(-1);
    expect(values[scope]).toContain(userId);
    expect(scope).toBeLessThan(dedup);
  });

  it('a payload without userId sets no user scope', async () => {
    const { pool, log } = fakePool();
    await defineHandler('alpha', 'TestPing', async () => {}).handle(pool, event({ message: 'x' }));
    expect(log.some((t) => /app\.user_id/.test(t))).toBe(false);
  });
});
