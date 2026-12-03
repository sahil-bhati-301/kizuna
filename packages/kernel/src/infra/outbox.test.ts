// W05-4 AC1 (unit): appendToOutbox writes through the caller's transaction handle only, with
// outbox.id = event.id and topic = event.type (platform §2.3, §7.5). The rollback case runs
// against Postgres in packages/persistence/test/outbox.test.ts.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { DomainEvent } from '../index.js';
import * as db from './index.js';
import { appendToOutbox } from './index.js';
import type { TxQuery } from './index.js';

function recordingTx() {
  const calls: { text: string; values: readonly unknown[] }[] = [];
  const tx: TxQuery = {
    query: (async (text: string, values?: readonly unknown[]) => {
      calls.push({ text, values: values ?? [] });
      return { rows: [], rowCount: 1, command: 'INSERT', oid: 0, fields: [] };
    }) as TxQuery['query'],
  };
  return { tx, calls };
}

const ping = (id: string): DomainEvent<'TestPing', { message: string }> => ({
  id,
  type: 'TestPing',
  occurredAt: new Date('2026-12-03T00:00:00Z'),
  payload: { message: 'hi' },
});

describe('appendToOutbox (AC1)', () => {
  it('is exported from @kizuna/kernel/db', () => {
    expect(typeof db.appendToOutbox).toBe('function');
  });

  it('inserts one kernel.outbox row on the given tx, keyed by the event ID and typed by topic', async () => {
    const { tx, calls } = recordingTx();
    const event = ping('0190a000-0000-7000-8000-000000000001');
    await appendToOutbox(tx, event);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.text).toMatch(/insert\s+into\s+kernel\.outbox/i);
    expect(calls[0]!.values).toContain(event.id);
    expect(calls[0]!.values).toContain(event.type);
  });

  it('property: any event ID and type reach the insert unchanged', async () => {
    await fc.assert(
      fc.asyncProperty(fc.uuid(), fc.string({ minLength: 1 }), async (id, type) => {
        const { tx, calls } = recordingTx();
        await appendToOutbox(tx, { ...ping(id), type });
        expect(calls).toHaveLength(1);
        expect(calls[0]!.values).toContain(id);
        expect(calls[0]!.values).toContain(type);
      }),
    );
  });
});
