/**
 * `pnpm --filter @kizuna/pipeline release:publish [releaseDir] [--strict]`: reads
 * release.json.gz and report.json from dist/release/<semver>/ (written by release:build), refuses
 * a release with blocking failures, and writes chunks, stroke SVGs, attribution.json, the dataset
 * and manifest.json into the same directory. Upload is `release:upload`.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { CURRENT_RELEASE_SEMVER } from '../release/build.ts';
import { parseReleaseGz } from '../release/serialise.ts';
import { writeReleaseFingerprint } from './fingerprint.ts';
import { PublishRefusedError, publish } from './publish.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const args = process.argv.slice(2);
const strict = args.includes('--strict');
const dirArg = args.find((a) => !a.startsWith('--'));
try {
  const dir = resolve(dirArg ?? join(root, 'apps/pipeline/dist/release', CURRENT_RELEASE_SEMVER));
  const release = parseReleaseGz(await readFile(join(dir, 'release.json.gz')));
  const report = JSON.parse(await readFile(join(dir, 'report.json'), 'utf8'));
  const kanjivgPin = release.manifest.sources.find((s) => s.id === 'kanjivg');
  if (!kanjivgPin) throw new Error('the release does not pin kanjivg');
  const kanjivgXml = gunzipSync(
    await readFile(join(root, 'content/sources', kanjivgPin.file)),
  ).toString('utf8');
  const out = dir;
  const { files, manifest } = publish({ release, report, kanjivgXml, strict });
  for (const f of files) {
    await mkdir(dirname(join(out, f.path)), { recursive: true });
    await writeFile(join(out, f.path), f.bytes);
  }
  console.log(`${files.length} files in ${out}`);
  const fp = await writeReleaseFingerprint(join(root, 'content/releases'), release, report);
  console.log(`fingerprint ${fp}`);
  if (manifest.missingStrokeSvgs.length > 0)
    console.log(`no stroke SVG for ${manifest.missingStrokeSvgs.length} teachable kanji`);
} catch (e) {
  console.error(e instanceof PublishRefusedError || e instanceof Error ? e.message : e);
  process.exit(1);
}
