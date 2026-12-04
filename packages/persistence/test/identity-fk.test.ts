// W06-1 review: identity.user_settings.user_id references identity.user (ON DELETE CASCADE), so a
// settings row cannot outlive or precede its user.
import { withUserTx } from '@kizuna/kernel/db';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { skipReason, startTestDatabase, type TestDatabase } from './harness.js';

const U = '0190a000-0000-7000-8000-0000000000c1';
const GHOST = '0190a000-0000-7000-8000-0000000000c2';

const reason = skipReason();
if (reason) console.warn(`[persistence] skipping identity foreign key test: ${reason}`);

describe.skipIf(reason !== undefined)('identity.user_settings foreign key (W06-1)', () => {
  let db: TestDatabase;
  let app: pg.Pool;

  beforeAll(async () => {
    db = await startTestDatabase();
    app = db.createAppPool({ max: 2 });
  });
  afterAll(async () => {
    await db?.stop();
  });

  it('references identity.user with ON DELETE CASCADE', async () => {
    const { rows } = await db.pool.query<{ confdeltype: string; target: string }>(
      `SELECT confdeltype, confrelid::regclass::text AS target FROM pg_constraint
        WHERE conrelid = 'identity.user_settings'::regclass AND contype = 'f'`,
    );
    expect(rows).toEqual([{ confdeltype: 'c', target: 'identity."user"' }]);
  });

  it('refuses settings for a user that does not exist', async () => {
    await expect(
      withUserTx(app, { userId: GHOST }, (tx) =>
        tx.query('INSERT INTO identity.user_settings (user_id) VALUES ($1)', [GHOST]),
      ),
    ).rejects.toThrow(/foreign key/);
  });

  it('deletes the settings with the user', async () => {
    await db.pool.query(`INSERT INTO identity."user" (id, email) VALUES ($1, 'fk@example.test')`, [
      U,
    ]);
    await withUserTx(app, { userId: U }, (tx) =>
      tx.query('INSERT INTO identity.user_settings (user_id) VALUES ($1)', [U]),
    );
    await db.pool.query(`DELETE FROM identity."user" WHERE id = $1`, [U]);
    const { rows } = await db.pool.query(
      'SELECT 1 FROM identity.user_settings WHERE user_id = $1',
      [U],
    );
    expect(rows).toEqual([]);
  });
});
