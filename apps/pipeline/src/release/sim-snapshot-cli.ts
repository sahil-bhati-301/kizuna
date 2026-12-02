/**
 * `pnpm sim:snapshot [releaseFile]` (W04-6): writes content/sim/curriculum-<semver>.json.gz from a
 * built release (default apps/pipeline/dist/release/<CURRENT>/release.json.gz; run
 * `release:build` first). The release's committed fingerprint is hashed into the file.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CURRENT_RELEASE_SEMVER } from './build.ts';
import { parseReleaseGz } from './serialise.ts';
import { buildSimSnapshot, simSnapshotGz } from './sim-snapshot.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const file = resolve(
  process.argv[2] ??
    join(root, `apps/pipeline/dist/release/${CURRENT_RELEASE_SEMVER}/release.json.gz`),
);
try {
  const release = parseReleaseGz(await readFile(file));
  const semver = release.manifest.semver;
  const fp = await readFile(join(root, `content/releases/${semver}/fingerprint.json.gz`));
  const snapshot = buildSimSnapshot(release, createHash('sha256').update(fp).digest('hex'));
  const gz = simSnapshotGz(snapshot);
  const out = join(root, `content/sim/curriculum-${semver}.json.gz`);
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, gz);
  const withWords = snapshot.kanji.filter((k) => k.coreReadings.some((r) => r.words.length > 0));
  console.log(
    `${out}\n${snapshot.kanji.length} kanji, ${snapshot.words.length} words, ` +
      `${withWords.length} kanji with words, ${gz.length} bytes`,
  );
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}
