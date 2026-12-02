/** `pnpm --filter @kizuna/pipeline release:load [release.json.gz]`: loads a built release into Postgres. */
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { CURRENT_RELEASE_SEMVER } from './build.ts';
import { loadRelease } from './load.ts';
import { parseReleaseGz } from './serialise.ts';

const here = join(dirname(fileURLToPath(import.meta.url)), '../..');
const path = resolve(
  process.argv[2] ?? join(here, 'dist/release', CURRENT_RELEASE_SEMVER, 'release.json.gz'),
);
const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL ?? 'postgres://kizuna:kizuna@localhost:5432/kizuna',
});
try {
  const release = parseReleaseGz(await readFile(path));
  console.log(`release ${release.manifest.semver}: ${await loadRelease(pool, release)}`);
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  await pool.end();
}
