// W05-3 AC1: the kernel schema migration (arch §7.5), one journal per Q1(a).
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrationsFolder, runMigrations } from '../src/index.js';
import { skipReason, startTestDatabase, type TestDatabase } from './harness.js';

interface JournalEntry {
  idx: number;
  tag: string;
}
const journalPath = join(migrationsFolder, 'meta', '_journal.json');
const readJournal = (): { entries: JournalEntry[] } & Record<string, unknown> =>
  JSON.parse(readFileSync(journalPath, 'utf8'));

describe('kernel migration files (Q1a: one journal, file named with its module)', () => {
  it('has a 0005_kernel_* migration in the journal, after the content migrations', () => {
    const entry = readJournal().entries.find((e) => e.idx === 5);
    expect(entry?.tag).toMatch(/^0005_kernel_/);
    expect(existsSync(join(migrationsFolder, `${entry?.tag}.sql`))).toBe(true);
  });
});

const reason = skipReason();
if (reason) console.warn(`[persistence] skipping kernel schema test: ${reason}`);

// Types the digest fixes: UUIDv7 ids (uuid), timestamptz, jsonb. Other column types are left open.
const COLUMNS: Record<string, Record<string, string>> = {
  outbox: {
    id: 'uuid',
    payload: 'jsonb',
    created_at: 'timestamp with time zone',
    published_at: 'timestamp with time zone',
  },
  audit_log: {
    id: 'uuid',
    at: 'timestamp with time zone',
    meta: 'jsonb',
  },
  engine_version_set: { id: 'uuid', versions: 'jsonb' },
  processed_event: {
    processed_at: 'timestamp with time zone',
  },
};

// Every column the digest names (platform.md §7.5 kernel schema).
const DIGEST_COLUMNS: Record<string, string[]> = {
  outbox: ['id', 'topic', 'payload', 'created_at', 'published_at'],
  audit_log: ['id', 'actor', 'action', 'target', 'at', 'meta'],
  engine_version_set: ['id', 'versions'],
  processed_event: ['consumer', 'event_id', 'processed_at'],
};

async function kernelColumns(pool: pg.Pool): Promise<Record<string, Record<string, string>>> {
  const { rows } = await pool.query<{ t: string; c: string; ty: string }>(
    `SELECT table_name AS t, column_name AS c, data_type AS ty
       FROM information_schema.columns WHERE table_schema = 'kernel'`,
  );
  const out: Record<string, Record<string, string>> = {};
  for (const r of rows) (out[r.t] ??= {})[r.c] = r.ty;
  return out;
}

describe.skipIf(reason !== undefined)('kernel schema (AC1)', () => {
  let db: TestDatabase;

  beforeAll(async () => {
    db = await startTestDatabase();
  }, 120_000);
  afterAll(async () => {
    await db?.stop();
  });

  it('creates outbox, audit_log, engine_version_set and processed_event with uuid ids and timestamptz', async () => {
    const cols = await kernelColumns(db.pool);
    for (const [table, expected] of Object.entries(COLUMNS)) {
      expect(cols[table], table).toMatchObject(expected);
      expect(Object.keys(cols[table] ?? {}), table).toEqual(
        expect.arrayContaining(DIGEST_COLUMNS[table] ?? ['missing']),
      );
    }
  });

  it('keys processed_event on (consumer, event_id) and makes engine_version_set.versions unique', async () => {
    const pk = await db.pool.query<{ cols: string[] }>(
      `SELECT array_agg(a.attname::text ORDER BY a.attname) AS cols
         FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
        WHERE i.indrelid = 'kernel.processed_event'::regclass AND i.indisprimary`,
    );
    expect(pk.rows[0]?.cols).toEqual(['consumer', 'event_id']);
    await db.pool.query(
      `INSERT INTO kernel.engine_version_set (id, versions) VALUES ('0190a000-0000-7000-8000-000000000001', '{"scheduler":"1"}')`,
    );
    await expect(
      db.pool.query(
        `INSERT INTO kernel.engine_version_set (id, versions) VALUES ('0190a000-0000-7000-8000-000000000002', '{"scheduler":"1"}')`,
      ),
    ).rejects.toThrow(/unique|duplicate/i);
  });

  it('applies on a database that already has the content migrations (0000-0004)', async () => {
    const name = 'staged_w05_3';
    await db.pool.query(`CREATE DATABASE ${name}`);
    const uri = new URL(db.pool.options.connectionString ?? '');
    uri.pathname = `/${name}`;
    const staged = new pg.Pool({ connectionString: uri.toString() });
    const dir = mkdtempSync(join(tmpdir(), 'w05-3-'));
    try {
      cpSync(migrationsFolder, dir, { recursive: true });
      const journal = readJournal();
      journal.entries = journal.entries.filter((e) => e.idx <= 4);
      writeFileSync(join(dir, 'meta', '_journal.json'), JSON.stringify(journal));
      await migrate(drizzle(staged), { migrationsFolder: dir });
      const before = await staged.query("SELECT to_regclass('kernel.outbox') AS t");
      expect(before.rows[0].t).toBeNull();

      await runMigrations(staged);
      const cols = await kernelColumns(staged);
      expect(Object.keys(cols).sort()).toEqual(
        ['audit_log', 'engine_version_set', 'outbox', 'processed_event'].sort(),
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
      await staged.end();
    }
  });
});
