/** W05-5 AC 4 (Testcontainers): release:load of the fixture release, then loadReleaseIndex. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { loadReleaseIndex, NoCurrentReleaseError } from '@kizuna/content';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildRelease } from './build.ts';
import { fixtureIo } from './fixture.ts';
import { loadRelease } from './load.ts';
import { contentSha256 } from './serialise.ts';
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
if (skip) console.warn('[pipeline] skipping index round trip: no Docker daemon (disabled in CI)');

const drizzle = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../packages/persistence/drizzle',
);

describe.skipIf(skip)('loadReleaseIndex round trip', () => {
  let container: StartedPostgreSqlContainer;
  let pool: pg.Pool;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start();
    pool = new pg.Pool({ connectionString: container.getConnectionUri() });
    const journal = JSON.parse(readFileSync(join(drizzle, 'meta/_journal.json'), 'utf8')) as {
      entries: { tag: string }[];
    };
    for (const { tag } of journal.entries)
      for (const stmt of readFileSync(join(drizzle, `${tag}.sql`), 'utf8').split(
        '--> statement-breakpoint',
      ))
        if (stmt.trim() !== '') await pool.query(stmt);
  }, 120_000);
  afterAll(async () => {
    if (pool) await closePool(pool);
    await container?.stop();
  });

  it('throws a typed error with no current release, then matches the release counts', async () => {
    await expect(loadReleaseIndex(pool)).rejects.toBeInstanceOf(NoCurrentReleaseError);
    const { release } = await buildRelease(fixtureIo());
    await loadRelease(pool, release);
    const ix = await loadReleaseIndex(pool);
    expect(Object.isFrozen(ix)).toBe(true);
    expect(ix.semver).toBe(release.manifest.semver);
    expect(ix.contentSha256).toBe(contentSha256(release));
    const tables = {
      radical: 'radical',
      kanji: 'kanji',
      component: 'component',
      kanjiComponent: 'kanji_component',
      reading: 'reading',
      word: 'word',
      wordKanji: 'word_kanji',
      relation: 'relation',
      featureTag: 'feature_tag',
      itemKeyword: 'item_keyword',
      idRedirect: 'id_redirect',
    } as const;
    for (const [key, name] of Object.entries(tables))
      expect(ix.counts[key as keyof typeof tables], name).toBe(release.tables[name]?.length ?? 0);
  }, 120_000);
});
