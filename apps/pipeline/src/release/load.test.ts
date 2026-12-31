/** W03-5 AC 3 (Testcontainers): one-transaction load, rollback on failure, idempotent reload. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildRelease } from './build.ts';
import type { Release } from './build.ts';
import { fixtureIo } from './fixture.ts';
import { ReleaseConflictError, loadRelease } from './load.ts';
import { RELEASE_TABLES } from './tables.ts';
import { closePool } from '../../test/close-pool.ts';

const dockerUp = (() => {
  try {
    execFileSync('docker', ['info'], { stdio: 'ignore', timeout: 15_000 });
    return true;
  } catch {
    return false;
  }
})();
const ci = process.env.CI === 'true' || process.env.CI === '1';
const skip = !ci && !dockerUp;
if (skip) console.warn('[pipeline] skipping release load test: no Docker daemon (disabled in CI)');

const drizzle = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../packages/persistence/drizzle',
);

async function migrate(pool: pg.Pool): Promise<void> {
  const journal = JSON.parse(readFileSync(join(drizzle, 'meta/_journal.json'), 'utf8')) as {
    entries: { tag: string }[];
  };
  for (const { tag } of journal.entries)
    for (const stmt of readFileSync(join(drizzle, `${tag}.sql`), 'utf8').split(
      '--> statement-breakpoint',
    ))
      if (stmt.trim() !== '') await pool.query(stmt);
}

describe.skipIf(skip)('release load', () => {
  let container: StartedPostgreSqlContainer;
  let pool: pg.Pool;
  let release: Release;

  const count = async (table: string) =>
    Number((await pool.query(`SELECT count(*) AS n FROM content."${table}"`)).rows[0].n);
  const counts = async () =>
    Object.fromEntries(
      await Promise.all(RELEASE_TABLES.map(async (t) => [t.name, await count(t.name)])),
    );

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start();
    pool = new pg.Pool({ connectionString: container.getConnectionUri() });
    await migrate(pool);
    release = (await buildRelease(fixtureIo())).release;
  }, 120_000);
  afterAll(async () => {
    if (pool) await closePool(pool);
    await container?.stop();
  });

  it('loads every table and records the release', async () => {
    expect(await loadRelease(pool, release)).toBe('loaded');
    const counts = await Promise.all(
      RELEASE_TABLES.map(async (t) => [t.name, await count(t.name)] as const),
    );
    for (const [name, n] of counts) expect(n, name).toBe(release.tables[name]!.length);
    const rows = (await pool.query('SELECT * FROM content.content_release')).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ semver: '0.1.0', is_current: true });
    expect(rows[0].source_manifest.sources).toEqual(release.manifest.sources);
    expect(rows[0].source_manifest.engines.relations).toBe('relations@1');
  });

  it('is a no-op when the same release is loaded again', async () => {
    const before = await counts();
    expect(await loadRelease(pool, release)).toBe('unchanged');
    expect(await counts()).toEqual(before);
    expect(await count('content_release')).toBe(1);
  });

  it('refuses the same semver with different content', async () => {
    const changed: Release = {
      ...release,
      tables: { ...release.tables, kanji: release.tables.kanji!.slice(1) },
    };
    await expect(loadRelease(pool, changed)).rejects.toThrow(ReleaseConflictError);
  });

  it('rolls back and leaves the previous rows when the load fails', async () => {
    const before = await counts();
    const bad: Release = {
      manifest: { ...release.manifest, semver: '0.1.1' },
      tables: {
        ...release.tables,
        word_kanji: [
          ...release.tables.word_kanji!,
          { ...release.tables.word_kanji![0]!, wordEntSeq: 99, kanjiLiteral: '無' },
        ],
      },
    };
    await expect(loadRelease(pool, bad)).rejects.toThrow(/foreign key/);
    expect(await counts()).toEqual(before);
    const rows = (await pool.query('SELECT semver, is_current FROM content.content_release')).rows;
    expect(rows).toEqual([{ semver: '0.1.0', is_current: true }]);
  });

  it('replaces the rows and marks the new release current', async () => {
    const next: Release = {
      manifest: { ...release.manifest, semver: '0.1.2' },
      tables: {
        ...release.tables,
        kanji: release.tables.kanji!.filter((k) => k.literal !== '生'),
        reading: release.tables.reading!.filter((r) => r.kanjiLiteral !== '生'),
        word_kanji: release.tables.word_kanji!.filter((r) => r.kanjiLiteral !== '生'),
        component: release.tables.component!.filter((r) => r.kanjiLiteral !== '生'),
        kanji_component: release.tables.kanji_component!.filter((r) => r.kanjiLiteral !== '生'),
      },
    };
    expect(await loadRelease(pool, next)).toBe('loaded');
    expect(await count('kanji')).toBe(2);
    const rows = (
      await pool.query('SELECT semver, is_current FROM content.content_release ORDER BY semver')
    ).rows;
    expect(rows).toEqual([
      { semver: '0.1.0', is_current: false },
      { semver: '0.1.2', is_current: true },
    ]);
  });
});
