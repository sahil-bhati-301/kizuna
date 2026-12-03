// W05-3 review (AC5): audit rows are written only on the maintenance path. The app role cannot
// insert (forge), read, change or delete kernel.audit_log rows.
import { withMaintenanceTx } from '@kizuna/kernel/db';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { skipReason, startTestDatabase, type TestDatabase } from './harness.js';

const reason = skipReason();
if (reason) console.warn(`[persistence] skipping audit log test: ${reason}`);

describe.skipIf(reason !== undefined)('kernel.audit_log privileges', () => {
  let db: TestDatabase;
  let app: pg.Pool;

  beforeAll(async () => {
    db = await startTestDatabase();
    app = db.createAppPool({ max: 1 });
  }, 120_000);
  afterAll(async () => {
    await db?.stop();
  });

  it('the app role cannot insert an audit row', async () => {
    await expect(
      app.query(
        `INSERT INTO kernel.audit_log (actor, action, meta) VALUES ('ops:forged', 'maintenance', '{}')`,
      ),
    ).rejects.toThrow(/permission denied/);
    const { rows } = await db.pool.query(
      `SELECT 1 FROM kernel.audit_log WHERE actor = 'ops:forged'`,
    );
    expect(rows).toEqual([]);
  });

  it('the app role cannot read, update or delete audit rows', async () => {
    await withMaintenanceTx(db.pool, 'ops:real', 'probe', async () => undefined);
    await expect(app.query('SELECT * FROM kernel.audit_log')).rejects.toThrow(/permission denied/);
    await expect(app.query(`UPDATE kernel.audit_log SET actor = 'x'`)).rejects.toThrow(
      /permission denied/,
    );
    await expect(app.query('DELETE FROM kernel.audit_log')).rejects.toThrow(/permission denied/);
  });

  it('the app role has no privilege at all on kernel.audit_log', async () => {
    const { rows } = await db.pool.query<{ p: string }>(
      `SELECT privilege_type AS p FROM information_schema.role_table_grants
        WHERE table_schema = 'kernel' AND table_name = 'audit_log' AND grantee = 'kizuna_app'`,
    );
    expect(rows).toEqual([]);
  });
});
