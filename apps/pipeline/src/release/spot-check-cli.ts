/**
 * `pnpm --filter @kizuna/pipeline release:spot-check --seed <n> [releaseFile]`: writes
 * content/review/spot-check-<semver>.csv from a built release (default: dist/release/<semver>/
 * release.json.gz). Same seed, same file (W04-5 AC 4).
 */
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSeed, spotCheckCsv } from '../domain/spot-check/index.ts';
import { CURRENT_RELEASE_SEMVER } from './build.ts';
import { parseReleaseGz } from './serialise.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const args = process.argv.slice(2);
const at = args.indexOf('--seed');
let seed: number;
try {
  seed = parseSeed(args[at + 1]);
} catch (e) {
  console.error(
    `${e instanceof Error ? e.message : String(e)}\nusage: release:spot-check --seed <n> [release.json.gz]`,
  );
  process.exit(1);
}
const file = args.find((a, i) => !a.startsWith('--') && i !== at + 1);
try {
  const path = resolve(
    file ?? join(root, 'apps/pipeline/dist/release', CURRENT_RELEASE_SEMVER, 'release.json.gz'),
  );
  const release = parseReleaseGz(await readFile(path));
  const out = join(root, 'content/review', `spot-check-${release.manifest.semver}.csv`);
  await writeFile(out, spotCheckCsv(release.tables, seed));
  console.log(`${out} (seed ${seed})`);
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}
