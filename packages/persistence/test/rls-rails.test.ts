// W05-3 AC2-AC5: roles, FORCE RLS, withUserTx, the fail-closed RLS helper, withMaintenanceTx.
// Spec: account.md §7.4 (RLS on user_id = current_setting('app.user_id')::uuid, SET LOCAL,
// maintenance role bypasses RLS and is audit-logged). Q2(a) roles, Q3(a) test_fixture schema,
// Q4(a) helpers behind @kizuna/kernel/db.
//
// Expected new API (implementation, not this file):
// - harness: `db.createAppPool({ max })` returns a pg.Pool logged in as `kizuna_app`; `stop()` ends it.
// - SQL helper: `kernel.enable_user_rls(regclass)` enables + forces RLS and adds the USING / WITH CHECK
//   policy on user_id = current_setting('app.user_id', true)::uuid.
// - `withUserTx(pool, ctx, fn)` / `withMaintenanceTx(pool, actor, reason, fn)`; both pass `fn` a
//   transaction handle with `query(text, values?)`.
import { withMaintenanceTx, withUserTx } from '@kizuna/kernel/db';
import fc from 'fast-check';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { skipReason, startTestDatabase, type TestDatabase } from './harness.js';

const reason = skipReason();
if (reason) console.warn(`[persistence] skipping RLS rails test: ${reason}`);

const A = '0190a000-0000-7000-8000-00000000000a';
const B = '0190a000-0000-7000-8000-00000000000b';
const PROBE = 'test_fixture.rls_probe';
const ctxFor = (userId: string) => ({ userId });

class Rollback extends Error {}

async function setting(client: pg.Pool | pg.PoolClient): Promise<string | null> {
  const { rows } = await client.query<{ v: string | null }>(
    "SELECT current_setting('app.user_id', true) AS v",
  );
  return rows[0]?.v ?? null;
}
const noSetting = (v: string | null) => expect(v === null || v === '').toBe(true);

describe.skipIf(reason !== undefined)('persistence rails (W05-3)', () => {
  let db: TestDatabase;
  let app: pg.Pool; // kizuna_app, one connection: every call reuses the same session
  let ownerRows: number;

  /** Runs `fn` in a transaction on an app-role connection and always rolls back. */
  async function inAppTx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
    const c = await app.connect();
    try {
      await c.query('BEGIN');
      return await fn(c);
    } finally {
      await c.query('ROLLBACK').catch(() => undefined);
      c.release();
    }
  }

  beforeAll(async () => {
    db = await startTestDatabase();
    app = db.createAppPool({ max: 1 });
    await db.pool.query(`CREATE SCHEMA IF NOT EXISTS test_fixture`);
    await db.pool.query(
      `CREATE TABLE ${PROBE} (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, body text NOT NULL)`,
    );
    await db.pool.query(`SELECT kernel.enable_user_rls('${PROBE}'::regclass)`);
    await db.pool.query(`GRANT USAGE ON SCHEMA test_fixture TO kizuna_app`);
    await db.pool.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ${PROBE} TO kizuna_app`);
    await db.pool.query(
      `INSERT INTO ${PROBE} (user_id, body) VALUES ($1, 'a1'), ($1, 'a2'), ($2, 'b1')`,
      [A, B],
    );
    ownerRows = 3;
  }, 120_000);
  afterAll(async () => {
    await db?.stop();
  });

  describe('AC2: roles and FORCE ROW LEVEL SECURITY', () => {
    it('kizuna_app logs in, is not superuser and has no BYPASSRLS', async () => {
      const { rows } = await db.pool.query(
        `SELECT rolsuper, rolbypassrls, rolcanlogin FROM pg_roles WHERE rolname = 'kizuna_app'`,
      );
      expect(rows).toEqual([{ rolsuper: false, rolbypassrls: false, rolcanlogin: true }]);
    });

    it('kizuna_maint has BYPASSRLS and cannot log in', async () => {
      const { rows } = await db.pool.query(
        `SELECT rolbypassrls, rolcanlogin FROM pg_roles WHERE rolname = 'kizuna_maint'`,
      );
      expect(rows).toEqual([{ rolbypassrls: true, rolcanlogin: false }]);
    });

    it('kizuna_app owns no relation', async () => {
      const { rows } = await db.pool.query(
        `SELECT count(*)::int AS n FROM pg_class WHERE relowner = 'kizuna_app'::regrole`,
      );
      expect(rows[0].n).toBe(0);
    });

    it('the app connection really is kizuna_app', async () => {
      const { rows } = await app.query('SELECT current_user AS u');
      expect(rows[0].u).toBe('kizuna_app');
    });

    it('enables and forces RLS on the user-owned table', async () => {
      const { rows } = await db.pool.query(
        `SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = '${PROBE}'::regclass`,
      );
      expect(rows).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }]);
    });

    it('the app role sees no rows without app.user_id', async () => {
      const owner = await db.pool.query(`SELECT count(*)::int AS n FROM ${PROBE}`);
      expect(owner.rows[0].n).toBeGreaterThanOrEqual(ownerRows);
      noSetting(await setting(app));
      const { rows } = await app.query(`SELECT * FROM ${PROBE}`);
      expect(rows).toEqual([]);
    });

    it('the app role cannot switch RLS off', async () => {
      await expect(app.query(`ALTER TABLE ${PROBE} NO FORCE ROW LEVEL SECURITY`)).rejects.toThrow();
      await expect(app.query(`ALTER TABLE ${PROBE} DISABLE ROW LEVEL SECURITY`)).rejects.toThrow();
    });

    it('closes the owner-bypass hole: a non-superuser table owner sees no rows without app.user_id', async () => {
      const tx = await db.begin();
      try {
        const c = tx.client;
        await c.query(`CREATE ROLE w05_3_probe_owner NOLOGIN`);
        await c.query(`GRANT USAGE ON SCHEMA test_fixture TO w05_3_probe_owner`);
        await c.query(
          `CREATE TABLE test_fixture.owned_probe (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL)`,
        );
        await c.query(`SELECT kernel.enable_user_rls('test_fixture.owned_probe'::regclass)`);
        await c.query(`INSERT INTO test_fixture.owned_probe (user_id) VALUES ($1)`, [A]);
        await c.query(`ALTER TABLE test_fixture.owned_probe OWNER TO w05_3_probe_owner`);
        await c.query(`SET LOCAL ROLE w05_3_probe_owner`);
        const { rows } = await c.query(`SELECT * FROM test_fixture.owned_probe`);
        expect(rows).toEqual([]);
      } finally {
        await tx.rollback();
      }
    });
  });

  describe('AC3: withUserTx', () => {
    it('sets app.user_id from ctx.userId inside the transaction and shows only that user rows', async () => {
      const seen = await withUserTx(app, ctxFor(A), async (tx) => {
        const s = await tx.query<{ v: string }>("SELECT current_setting('app.user_id', true) AS v");
        const r = await tx.query<{ user_id: string; body: string }>(
          `SELECT user_id, body FROM ${PROBE} ORDER BY body`,
        );
        return { setting: s.rows[0]?.v, rows: r.rows };
      });
      expect(seen.setting).toBe(A);
      expect(seen.rows).toEqual([
        { user_id: A, body: 'a1' },
        { user_id: A, body: 'a2' },
      ]);
    });

    it('passes the user id as a parameter, not as SQL text', async () => {
      const hostile = `${A}'; RESET ROLE; --`;
      const v = await withUserTx(app, ctxFor(hostile), async (tx) => {
        const s = await tx.query<{ v: string }>("SELECT current_setting('app.user_id', true) AS v");
        return s.rows[0]?.v;
      });
      expect(v).toBe(hostile);
    });

    it('leaves no app.user_id on the pooled connection after commit', async () => {
      await withUserTx(app, ctxFor(A), async (tx) => {
        await tx.query(`INSERT INTO ${PROBE} (user_id, body) VALUES ($1, 'commit')`, [A]);
      });
      noSetting(await setting(app));
      expect((await app.query(`SELECT * FROM ${PROBE}`)).rows).toEqual([]);
      const owner = await db.pool.query(
        `SELECT count(*)::int AS n FROM ${PROBE} WHERE body = 'commit'`,
      );
      expect(owner.rows[0].n).toBe(1);
    });

    it('leaves no app.user_id after rollback, rethrows, and discards the writes', async () => {
      await expect(
        withUserTx(app, ctxFor(B), async (tx) => {
          await tx.query(`INSERT INTO ${PROBE} (user_id, body) VALUES ($1, 'rolled-back')`, [B]);
          throw new Rollback('boom');
        }),
      ).rejects.toBeInstanceOf(Rollback);
      noSetting(await setting(app));
      const owner = await db.pool.query(
        `SELECT count(*)::int AS n FROM ${PROBE} WHERE body = 'rolled-back'`,
      );
      expect(owner.rows[0].n).toBe(0);
    });

    it('property: random interleaving of A and B on a pool of 2 never shows the other user rows or leaks the setting', async () => {
      const pool2 = db.createAppPool({ max: 2 });
      try {
        await fc.assert(
          fc.asyncProperty(
            fc.array(
              fc.record({ user: fc.constantFrom(A, B), commit: fc.boolean(), yields: fc.nat(3) }),
              {
                minLength: 1,
                maxLength: 12,
              },
            ),
            async (ops) => {
              const results = await Promise.allSettled(
                ops.map((op) =>
                  withUserTx(pool2, ctxFor(op.user), async (tx) => {
                    await tx.query(`INSERT INTO ${PROBE} (user_id, body) VALUES ($1, 'prop')`, [
                      op.user,
                    ]);
                    for (let i = 0; i < op.yields; i++) await new Promise((r) => setImmediate(r));
                    const s = await tx.query<{ v: string }>(
                      "SELECT current_setting('app.user_id', true) AS v",
                    );
                    const r = await tx.query<{ user_id: string }>(`SELECT user_id FROM ${PROBE}`);
                    if (!op.commit) throw new Rollback();
                    return { setting: s.rows[0]?.v, owners: r.rows.map((x) => x.user_id) };
                  }),
                ),
              );
              results.forEach((res, i) => {
                const op = ops[i]!;
                if (op.commit) {
                  expect(res.status).toBe('fulfilled');
                  if (res.status !== 'fulfilled') return;
                  expect(res.value.setting).toBe(op.user);
                  expect(res.value.owners.length).toBeGreaterThan(0);
                  expect(res.value.owners.every((u) => u === op.user)).toBe(true);
                } else {
                  expect(res.status === 'rejected' && res.reason instanceof Rollback).toBe(true);
                }
              });
              // Both pooled connections, after use: no setting, no rows.
              const [c1, c2] = await Promise.all([pool2.connect(), pool2.connect()]);
              try {
                for (const c of [c1, c2]) {
                  noSetting(await setting(c));
                  expect((await c.query(`SELECT * FROM ${PROBE}`)).rows).toEqual([]);
                }
              } finally {
                c1.release();
                c2.release();
              }
            },
          ),
          { numRuns: 25 },
        );
      } finally {
        await pool2.end();
      }
    }, 60_000);
  });

  describe('AC4: fail-closed RLS helper (kernel.enable_user_rls) on the test_fixture table', () => {
    it('adds one policy with both USING and WITH CHECK on app.user_id', async () => {
      const { rows } = await db.pool.query<{ qual: string | null; with_check: string | null }>(
        `SELECT qual, with_check FROM pg_policies WHERE schemaname = 'test_fixture' AND tablename = 'rls_probe'`,
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]?.qual).toMatch(/app\.user_id/);
      expect(rows[0]?.with_check).toMatch(/app\.user_id/);
    });

    it('setting missing: reads return no rows and writes fail', async () => {
      await inAppTx(async (c) => {
        noSetting(await setting(c));
        expect((await c.query(`SELECT * FROM ${PROBE}`)).rows).toEqual([]);
      });
      await inAppTx(async (c) => {
        await expect(
          c.query(`INSERT INTO ${PROBE} (user_id, body) VALUES ($1, 'x')`, [A]),
        ).rejects.toThrow();
      });
    });

    it('setting empty: reads return no rows (no cast error) and writes fail', async () => {
      await inAppTx(async (c) => {
        await c.query("SELECT set_config('app.user_id', '', true)");
        expect((await c.query(`SELECT * FROM ${PROBE}`)).rows).toEqual([]);
      });
      await inAppTx(async (c) => {
        await c.query("SELECT set_config('app.user_id', '', true)");
        await expect(
          c.query(`INSERT INTO ${PROBE} (user_id, body) VALUES ($1, 'x')`, [A]),
        ).rejects.toThrow();
      });
    });

    it('setting missing: updates and deletes touch nothing', async () => {
      await inAppTx(async (c) => {
        expect((await c.query(`UPDATE ${PROBE} SET body = 'hacked'`)).rowCount).toBe(0);
        expect((await c.query(`DELETE FROM ${PROBE}`)).rowCount).toBe(0);
      });
    });

    it('WITH CHECK: user A cannot insert a row for B or move a row to B', async () => {
      await inAppTx(async (c) => {
        await c.query("SELECT set_config('app.user_id', $1, true)", [A]);
        await expect(
          c.query(`INSERT INTO ${PROBE} (user_id, body) VALUES ($1, 'x')`, [B]),
        ).rejects.toThrow(/row-level security/);
      });
      await inAppTx(async (c) => {
        await c.query("SELECT set_config('app.user_id', $1, true)", [A]);
        await expect(
          c.query(`UPDATE ${PROBE} SET user_id = $1 WHERE body = 'a1'`, [B]),
        ).rejects.toThrow(/row-level security/);
      });
    });
  });

  describe('AC5: withMaintenanceTx', () => {
    it('runs as kizuna_maint, bypasses RLS and writes a kernel.audit_log row in the same transaction', async () => {
      const seen = await withMaintenanceTx(
        db.pool,
        'ops:w05-3-ok',
        'repair probe rows',
        async (tx) => {
          const u = await tx.query<{ u: string }>('SELECT current_user AS u');
          const n = await tx.query<{ n: number }>(
            `SELECT count(DISTINCT user_id)::int AS n FROM ${PROBE}`,
          );
          return { user: u.rows[0]?.u, users: n.rows[0]?.n };
        },
      );
      expect(seen).toEqual({ user: 'kizuna_maint', users: 2 });
      const { rows } = await db.pool.query<{ j: string }>(
        `SELECT row_to_json(a)::text AS j FROM kernel.audit_log a WHERE actor = $1`,
        ['ops:w05-3-ok'],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]?.j).toContain('repair probe rows');
    });

    it('writes no audit row when the work rolls back', async () => {
      await expect(
        withMaintenanceTx(db.pool, 'ops:w05-3-fail', 'will fail', async () => {
          throw new Rollback('boom');
        }),
      ).rejects.toBeInstanceOf(Rollback);
      const { rows } = await db.pool.query(`SELECT 1 FROM kernel.audit_log WHERE actor = $1`, [
        'ops:w05-3-fail',
      ]);
      expect(rows).toEqual([]);
    });

    it('does not leak the maintenance role onto the pooled connection', async () => {
      const one = new pg.Pool({ connectionString: db.pool.options.connectionString, max: 1 });
      try {
        const before = (await one.query('SELECT current_user AS u')).rows[0].u;
        await withMaintenanceTx(one, 'ops:w05-3-leak', 'leak check', async () => undefined);
        expect((await one.query('SELECT current_user AS u')).rows[0].u).toBe(before);
      } finally {
        await one.end();
      }
    });

    it('the app role cannot assume the maintenance role', async () => {
      await inAppTx(async (c) => {
        await expect(c.query('SET LOCAL ROLE kizuna_maint')).rejects.toThrow(/permission denied/);
      });
      await expect(app.query('SET ROLE kizuna_maint')).rejects.toThrow(/permission denied/);
      await expect(
        withMaintenanceTx(app, 'ops:w05-3-app', 'app tries', async (tx) =>
          tx.query(`SELECT * FROM ${PROBE}`),
        ),
      ).rejects.toThrow();
      const { rows } = await db.pool.query(`SELECT 1 FROM kernel.audit_log WHERE actor = $1`, [
        'ops:w05-3-app',
      ]);
      expect(rows).toEqual([]);
    });
  });
});
