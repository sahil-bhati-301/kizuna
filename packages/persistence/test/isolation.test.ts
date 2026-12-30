// W05-3 AC6: the isolation harness (account.md §7.4: cross-user access attempts against every
// repository method; any failure blocks the release). Q3(a): the fixture table lives in the
// test_fixture schema and is created by the harness, never by a migration.
//
// Expected API of ./isolation.ts (implementation, not this file):
// - `createFixtureTable(db)`: creates `test_fixture.note (id uuid, user_id uuid, body text)` with
//   kernel.enable_user_rls and grants for kizuna_app.
// - `isolationRegistry`: `{ name, setup, method }[]`, one entry per repository method.
// - `assertIsolated(repoMethod, setup, db)`: runs `setup` as user A, then `repoMethod(tx, seeded)`
//   as user B; rejects if any A row is returned, changed or deleted.
import type { UserTx } from '@kizuna/kernel/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { skipReason, startTestDatabase, type TestDatabase } from './harness.js';
import { assertIsolated, createFixtureTable, isolationRegistry } from './isolation.js';

const reason = skipReason();
if (reason) console.warn(`[persistence] skipping isolation test: ${reason}`);

const seedNote = async (tx: UserTx): Promise<{ id: string }> => {
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO test_fixture.note (user_id, body) VALUES (current_setting('app.user_id')::uuid, 'secret') RETURNING id`,
  );
  return { id: rows[0]!.id };
};

describe.skipIf(reason !== undefined)('isolation harness (AC6)', () => {
  let db: TestDatabase;

  beforeAll(async () => {
    db = await startTestDatabase();
    await createFixtureTable(db);
  }, 120_000);
  afterAll(async () => {
    await db?.stop();
  });

  it('the fixture table is RLS-forced and outside any migration (test_fixture schema)', async () => {
    const { rows } = await db.pool.query(
      `SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = 'test_fixture.note'::regclass`,
    );
    expect(rows).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }]);
  });

  it('passes for scoped methods: read by id, list, update and delete all', async () => {
    await assertIsolated(
      async (tx, seeded) =>
        (await tx.query('SELECT * FROM test_fixture.note WHERE id = $1', [seeded.id])).rows,
      seedNote,
      db,
    );
    await assertIsolated(
      async (tx) => (await tx.query('SELECT * FROM test_fixture.note')).rows,
      seedNote,
      db,
    );
    await assertIsolated(
      async (tx) => tx.query(`UPDATE test_fixture.note SET body = 'b'`),
      seedNote,
      db,
    );
    await assertIsolated(async (tx) => tx.query('DELETE FROM test_fixture.note'), seedNote, db);
  });

  it('fails on a deliberately unscoped read (A rows returned)', async () => {
    await expect(
      assertIsolated(
        async (_tx, seeded) =>
          (await db.pool.query('SELECT * FROM test_fixture.note WHERE id = $1', [seeded.id])).rows,
        seedNote,
        db,
      ),
    ).rejects.toThrow();
  });

  it('fails on a deliberately unscoped update (A row changed)', async () => {
    await expect(
      assertIsolated(
        async (_tx, seeded) => {
          await db.pool.query(`UPDATE test_fixture.note SET body = 'tampered' WHERE id = $1`, [
            seeded.id,
          ]);
          return [];
        },
        seedNote,
        db,
      ),
    ).rejects.toThrow();
  });

  it('fails on a deliberately unscoped delete (A row deleted)', async () => {
    await expect(
      assertIsolated(
        async (_tx, seeded) => {
          await db.pool.query('DELETE FROM test_fixture.note WHERE id = $1', [seeded.id]);
          return [];
        },
        seedNote,
        db,
      ),
    ).rejects.toThrow();
  });

  it('the registry lists repository methods, each with a unique name', () => {
    expect(isolationRegistry.length).toBeGreaterThan(0);
    const names = isolationRegistry.map((e) => e.name);
    expect(new Set(names).size).toBe(names.length);
  });

  // One entry takes about 0.2 s, so the whole registry needs more than the default 5 s.
  it('every method in the registry is isolated', async () => {
    for (const entry of isolationRegistry) {
      await expect(
        assertIsolated(entry.method, entry.setup, db),
        entry.name,
      ).resolves.toBeUndefined();
    }
  }, 60_000);
});
