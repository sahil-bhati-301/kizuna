import type { Pool, PoolClient } from 'pg';
import { describe, expect, it } from 'vitest';
import { inTransaction } from './tx.js';

/** A fake pool whose client fails the statements listed in `failing`. */
function fakePool(failing: string[]) {
  const released: unknown[] = [];
  const client = {
    query: async (text: string) => {
      if (failing.includes(text)) throw new Error(`${text} failed`);
      return { rows: [] };
    },
    release: (err?: unknown) => {
      released.push(err);
    },
  };
  const pool = { connect: async () => client as unknown as PoolClient } as unknown as Pool;
  return { pool, released };
}

const noop = async () => undefined;

describe('inTransaction releases broken clients', () => {
  it('releases a healthy client as reusable', async () => {
    const { pool, released } = fakePool([]);
    await inTransaction(pool, noop, async () => 1);
    expect(released).toEqual([undefined]);
  });

  it('destroys the client when BEGIN fails, and never runs the work', async () => {
    const { pool, released } = fakePool(['BEGIN']);
    let ran = false;
    await expect(
      inTransaction(pool, noop, async () => {
        ran = true;
      }),
    ).rejects.toThrow('BEGIN failed');
    expect(ran).toBe(false);
    expect(released).toHaveLength(1);
    expect(released[0]).toBeInstanceOf(Error);
  });

  it('destroys the client when ROLLBACK fails, and rethrows the original error', async () => {
    const { pool, released } = fakePool(['ROLLBACK']);
    await expect(
      inTransaction(pool, noop, async () => {
        throw new Error('work failed');
      }),
    ).rejects.toThrow('work failed');
    expect(released[0]).toBeInstanceOf(Error);
  });
});
