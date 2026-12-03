// W05-3 review: the harness also catches leaks of A's non-key values and of aggregates over
// other users' rows, not only A's ids.
import type { UserTx } from '@kizuna/kernel/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { skipReason, startTestDatabase, type TestDatabase } from './harness.js';
import { assertIsolated, createFixtureTable } from './isolation.js';

const reason = skipReason();
if (reason) console.warn(`[persistence] skipping isolation leak test: ${reason}`);

const seedNote = async (tx: UserTx): Promise<{ id: string }> => {
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO test_fixture.note (user_id, body)
     VALUES (current_setting('app.user_id')::uuid, 'a-private-body') RETURNING id`,
  );
  return { id: rows[0]!.id };
};

describe.skipIf(reason !== undefined)('isolation harness: value and aggregate leaks', () => {
  let db: TestDatabase;

  beforeAll(async () => {
    db = await startTestDatabase();
    await createFixtureTable(db);
  }, 120_000);
  afterAll(async () => {
    await db?.stop();
  });

  it('fails on an unscoped method that returns only A body (no id, no user_id)', async () => {
    await expect(
      assertIsolated(
        async (_tx, seeded) =>
          (await db.pool.query('SELECT body FROM test_fixture.note WHERE id = $1', [seeded.id]))
            .rows,
        seedNote,
        db,
      ),
    ).rejects.toThrow(/a-private-body/);
  });

  it('fails on an unscoped method that returns only a count of other users rows', async () => {
    await expect(
      assertIsolated(
        async () =>
          (await db.pool.query('SELECT count(*)::int AS n FROM test_fixture.note')).rows[0],
        seedNote,
        db,
      ),
    ).rejects.toThrow(/depends on other users/);
  });

  it('fails on an unscoped count of A rows (by the owner of the seeded row)', async () => {
    await expect(
      assertIsolated(
        async (_tx, seeded) =>
          (
            await db.pool.query(
              `SELECT count(*)::int AS n FROM test_fixture.note
                WHERE user_id = (SELECT user_id FROM test_fixture.note WHERE id = $1)`,
              [seeded.id],
            )
          ).rows[0],
        seedNote,
        db,
      ),
    ).rejects.toThrow(/depends on other users/);
  });

  it('passes for the same count when it runs under RLS', async () => {
    await assertIsolated(
      async (tx) => (await tx.query('SELECT count(*)::int AS n FROM test_fixture.note')).rows[0],
      seedNote,
      db,
    );
  });

  it('passes for a scoped method that errors the same way for B every time', async () => {
    await assertIsolated(
      async (tx, seeded) => {
        const { rows } = await tx.query('SELECT 1 FROM test_fixture.note WHERE id = $1', [
          seeded.id,
        ]);
        if (rows.length === 0) throw new Error('note not found');
        return rows;
      },
      seedNote,
      db,
    );
  });
});
