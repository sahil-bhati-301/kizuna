// W05-4 review: a handler whose payload type has `userId: string` gets a `UserTx` (from withUserTx),
// so repository functions taking `UserTx` need no cast; any other payload gets a plain `TxQuery`.
import type { Pool, PoolClient } from 'pg';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { DomainEvent } from '../index.js';
import { defineHandler, type HandlerTx, type TxQuery, type UserTx } from './index.js';

/** Stands in for a W06 repository method on a user-owned table. */
const userRepo = async (tx: UserTx) => {
  await tx.query('SELECT 1 FROM test_fixture.note');
};

function fakePool() {
  const log: string[] = [];
  const client = {
    query: async (text: string) => {
      log.push(text);
      return { rows: [{ event_id: 'x' }], rowCount: 1 };
    },
    release: () => {},
  };
  return { pool: { connect: async () => client as unknown as PoolClient } as unknown as Pool, log };
}

const event = <P>(payload: P): DomainEvent<string, P> => ({
  id: '0190a000-0000-7000-8000-000000000003',
  type: 'Scoped',
  occurredAt: new Date('2026-12-03T00:00:00Z'),
  payload,
});

describe('HandlerTx', () => {
  it('is UserTx exactly when the payload type has userId: string', () => {
    expectTypeOf<HandlerTx<{ userId: string; n: number }>>().toEqualTypeOf<UserTx>();
    expectTypeOf<HandlerTx<{ message: string }>>().toEqualTypeOf<TxQuery>();
    expectTypeOf<HandlerTx<unknown>>().toEqualTypeOf<TxQuery>();
    // A union that may lack userId is not user-scoped.
    expectTypeOf<HandlerTx<{ userId: string } | { message: string }>>().toEqualTypeOf<TxQuery>();
  });

  it('a userId payload hands fn the withUserTx transaction: repositories take it without a cast', async () => {
    const { pool, log } = fakePool();
    const h = defineHandler<{ userId: string }>('alpha', 'Scoped', async (tx, e) => {
      expectTypeOf(tx).toEqualTypeOf<UserTx>();
      expectTypeOf(e.payload.userId).toBeString();
      await userRepo(tx);
    });
    await expect(
      h.handle(pool, event({ userId: '0190a000-0000-7000-8000-0000000000aa' })),
    ).resolves.toBe('processed');
    // One transaction: scope, dedup row, effects, commit.
    expect(log[0]).toBe('BEGIN');
    expect(log[1]).toMatch(/set_config\('app\.user_id'/);
    expect(log[2]).toMatch(/kernel\.processed_event/);
    expect(log[3]).toMatch(/test_fixture\.note/);
    expect(log.at(-1)).toBe('COMMIT');
    expect(log.filter((t) => t === 'BEGIN')).toHaveLength(1);
  });

  it('a payload without userId gets a plain TxQuery, which a UserTx repository rejects', () => {
    defineHandler<{ message: string }>('alpha', 'Plain', async (tx) => {
      expectTypeOf(tx).toEqualTypeOf<TxQuery>();
      // @ts-expect-error a plain transaction is not user-scoped
      await userRepo(tx);
    });
  });
});
