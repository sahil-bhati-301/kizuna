// W06-8 AC1: migration 0010 adds identity.user_settings.onboarded_at, backfills it from updated_at
// where ui.onboarded is true and strips that key from ui. Runs 0000-0009 first, seeds rows, then 0010.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrationsFolder } from '../src/index.js';
import { skipReason } from './harness.js';

const DONE = '0190a000-0000-7000-8000-0000000000d1';
const FRESH = '0190a000-0000-7000-8000-0000000000d2';
const STAMP = '2026-11-20T09:30:00Z';

const reason = skipReason();
if (reason) console.warn(`[persistence] skipping onboarded_at migration test: ${reason}`);

describe.skipIf(reason !== undefined)('migration 0010 onboarded_at (W06-8 AC1)', () => {
  let container: StartedPostgreSqlContainer;
  let pool: pg.Pool;
  let tmp: string;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start();
    pool = new pg.Pool({ connectionString: container.getConnectionUri() });
    tmp = mkdtempSync(join(tmpdir(), 'kizuna-mig-'));
    cpSync(migrationsFolder, tmp, { recursive: true });
    const journalPath = join(tmp, 'meta', '_journal.json');
    const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as {
      entries: { tag: string }[];
    };
    const full = readFileSync(journalPath, 'utf8');
    writeFileSync(
      journalPath,
      JSON.stringify({
        ...journal,
        // Everything before 0010: a later migration applied first would make Drizzle skip it.
        entries: journal.entries.slice(
          0,
          journal.entries.findIndex((e) => e.tag === '0010_identity_onboarded_at'),
        ),
      }),
    );
    await migrate(drizzle(pool), { migrationsFolder: tmp });
    for (const [id, ui] of [
      [DONE, '{"onboarded": true, "theme": "dark"}'],
      [FRESH, '{"theme": "light"}'],
    ] as const) {
      await pool.query(
        `INSERT INTO identity."user" (id, email) VALUES ($1::uuid, $1::text || '@example.com')`,
        [id],
      );
      await pool.query(
        `INSERT INTO identity.user_settings (user_id, ui, updated_at) VALUES ($1, $2::jsonb, $3)`,
        [id, ui, STAMP],
      );
    }
    writeFileSync(journalPath, full);
    await migrate(drizzle(pool), { migrationsFolder: tmp });
  }, 180_000);

  afterAll(async () => {
    await pool?.end();
    await container?.stop();
    if (tmp) rmSync(tmp, { recursive: true, force: true });
  });

  const row = async (id: string) =>
    (
      await pool.query<{ onboarded_at: Date | null; ui: Record<string, unknown> }>(
        'SELECT onboarded_at, ui FROM identity.user_settings WHERE user_id = $1',
        [id],
      )
    ).rows[0]!;

  it('backfills onboarded_at from updated_at and removes the ui key', async () => {
    const r = await row(DONE);
    expect(r.onboarded_at?.toISOString()).toBe('2026-11-20T09:30:00.000Z');
    expect(r.ui).toEqual({ theme: 'dark' });
  });

  it('leaves an untouched row alone', async () => {
    const r = await row(FRESH);
    expect(r.onboarded_at).toBeNull();
    expect(r.ui).toEqual({ theme: 'light' });
  });
});
