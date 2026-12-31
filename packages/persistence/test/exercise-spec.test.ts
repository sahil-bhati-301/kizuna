// W08-2 AC5: the shared store of exercise specs, its grants and two sessions writing at once.
import { hashSpec, putSpecs } from '@kizuna/drills';
import type { ExerciseSpec } from '@kizuna/contracts';
import type { TxQuery } from '@kizuna/kernel/db';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { skipReason, startTestDatabase, type TestDatabase } from './harness.js';

const reason = skipReason();
if (reason) console.warn(`[persistence] skipping exercise spec test: ${reason}`);

const spec = (text: string): ExerciseSpec => ({
  version: 1,
  type: 'E1',
  input: 'typed',
  prompt: { text },
  key: { kind: 'meaning', accept: ['sea', `"${text}", {a,b}\\`], rejects: [] },
});
const hex = (hash: Uint8Array) => Buffer.from(hash).toString('hex');

describe.skipIf(reason !== undefined)('drills.exercise_spec', () => {
  let db: TestDatabase;
  let app: pg.Pool;
  const on = (client: pg.Pool | pg.PoolClient) => client as unknown as TxQuery;
  const stored = async () =>
    (
      await db.pool.query<{ hash: Buffer; exercise_type: string; spec: ExerciseSpec }>(
        'SELECT hash, exercise_type, spec FROM drills.exercise_spec ORDER BY hash',
      )
    ).rows;

  beforeAll(async () => {
    db = await startTestDatabase();
    app = db.createAppPool({ max: 2 });
  });
  afterAll(async () => {
    await db?.stop();
  });
  beforeEach(async () => {
    await db.pool.query('TRUNCATE drills.exercise_spec');
  });

  it('stores each distinct spec once and returns the hashes in the order given', async () => {
    const [sea, day] = [spec('海'), spec('日')];
    // The same content with its keys in another order.
    const seaAgain = Object.fromEntries(Object.entries(sea).reverse()) as unknown as ExerciseSpec;
    const hashes = await putSpecs(on(app), [sea, day, seaAgain]);
    expect(hashes.map(hex)).toEqual([sea, day, sea].map((s) => hex(hashSpec(s))));
    await putSpecs(on(app), [day]);

    const rows = await stored();
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.exercise_type).toBe('E1');
      // The hash can be recomputed from the stored spec.
      expect(hex(hashSpec(row.spec))).toBe(hex(row.hash));
    }
    expect(await putSpecs(on(app), [])).toEqual([]);
  });

  it('lets the app read and add, never change or remove', async () => {
    await putSpecs(on(app), [spec('海')]);
    expect((await app.query('SELECT * FROM drills.exercise_spec')).rows).toHaveLength(1);
    for (const sql of [
      `UPDATE drills.exercise_spec SET exercise_type = 'E5'`,
      'DELETE FROM drills.exercise_spec',
      'TRUNCATE drills.exercise_spec',
    ])
      await expect(app.query(sql)).rejects.toThrow(/permission denied/);
  });

  it('has no user column, and refuses a hash that is not SHA-256', async () => {
    const { rows } = await db.pool.query<{ name: string }>(
      `SELECT column_name AS name FROM information_schema.columns
        WHERE table_schema = 'drills' AND table_name = 'exercise_spec' ORDER BY 1`,
    );
    expect(rows.map((r) => r.name)).toEqual(['created_at', 'exercise_type', 'hash', 'spec']);
    await expect(
      app.query(
        `INSERT INTO drills.exercise_spec (hash, exercise_type, spec) VALUES ('\\x00', 'E1', '{}')`,
      ),
    ).rejects.toThrow(/exercise_spec_hash_check/);
  });

  it('two sessions storing the same specs at once: the second waits, neither fails', async () => {
    const specs = Array.from({ length: 200 }, (_, i) => spec(String(i)));
    const [a, b] = [await app.connect(), await app.connect()];
    try {
      await a.query('BEGIN');
      await b.query('BEGIN');
      await putSpecs(on(a), specs.slice(0, 150));
      let done = false;
      const second = putSpecs(on(b), [...specs.slice(50)].reverse()).then(() => (done = true));
      await expect
        .poll(async () => {
          const { rows } = await db.pool.query(
            `SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND usename = 'kizuna_app'`,
          );
          return rows.length;
        })
        .toBe(1);
      expect(done).toBe(false);
      await a.query('COMMIT');
      await second;
      await b.query('COMMIT');
    } finally {
      a.release();
      b.release();
    }
    expect(await stored()).toHaveLength(200);
  });

  it('overlapping sets in opposite orders never deadlock', async () => {
    const run = async (specs: ExerciseSpec[]) => {
      const client = await app.connect();
      try {
        await client.query('BEGIN');
        await putSpecs(on(client), specs);
        await client.query('COMMIT');
      } finally {
        client.release();
      }
    };
    for (let round = 0; round < 10; round++) {
      const specs = Array.from({ length: 200 }, (_, i) => spec(`${round}-${i}`));
      await Promise.all([run(specs), run([...specs].reverse())]);
    }
    expect(await stored()).toHaveLength(2000);
  });
});
