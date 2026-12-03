// W05-3 AC3 (type level) and Q4(a): helpers live in src/infra behind the `@kizuna/kernel/db`
// subpath, so the main entry stays free of `pg`. account.md §7.4: "At the type level, no
// repository method can run without a user scope."
import { readFileSync } from 'node:fs';
import type { Pool, PoolClient } from 'pg';
import { describe, expect, expectTypeOf, it } from 'vitest';
import * as main from '../index.js';
import * as db from './index.js';
import type { UserTx } from './index.js';

// A repository function for a user-owned table: it accepts only UserTx.
async function listNotes(tx: UserTx): Promise<unknown[]> {
  return (await tx.query('SELECT 1')).rows;
}

describe('@kizuna/kernel/db subpath (Q4a)', () => {
  it('package.json exports ./db next to .', () => {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
    expect(Object.keys(pkg.exports).sort()).toEqual(['.', './db']);
  });

  it('exports withUserTx and withMaintenanceTx from the subpath only', () => {
    expect(typeof db.withUserTx).toBe('function');
    expect(typeof db.withMaintenanceTx).toBe('function');
    expect(main).not.toHaveProperty('withUserTx');
    expect(main).not.toHaveProperty('withMaintenanceTx');
  });
});

describe('UserTx is branded (type-level, checked by tsc)', () => {
  it('a plain pool, pool client or look-alike object is not a UserTx', () => {
    expectTypeOf<Pool>().not.toMatchTypeOf<UserTx>();
    expectTypeOf<PoolClient>().not.toMatchTypeOf<UserTx>();
    expectTypeOf<{ query: PoolClient['query'] }>().not.toMatchTypeOf<UserTx>();

    const typeOnly = (pool: Pool, client: PoolClient) => {
      // @ts-expect-error a pool has no user scope
      void listNotes(pool);
      // @ts-expect-error a raw client has no user scope
      void listNotes(client);
      // @ts-expect-error neither does a structural look-alike
      void listNotes({ query: client.query.bind(client) });
    };
    expect(typeof typeOnly).toBe('function');
  });

  it('withUserTx hands its callback a UserTx', () => {
    const typeOnly = (pool: Pool) =>
      db.withUserTx(pool, { userId: '0190a000-0000-7000-8000-00000000000a' }, async (tx) => {
        expectTypeOf(tx).toEqualTypeOf<UserTx>();
        return listNotes(tx);
      });
    expectTypeOf(typeOnly).returns.resolves.toEqualTypeOf<unknown[]>();
  });
});
