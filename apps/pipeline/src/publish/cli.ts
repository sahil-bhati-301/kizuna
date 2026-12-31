/**
 * `pnpm --filter @kizuna/pipeline release:publish [releaseDir] [--strict] [--web-only]`: reads
 * release.json.gz and report.json from dist/release/<semver>/ (written by release:build), refuses
 * a release with blocking failures, and writes chunks, stroke SVGs, attribution.json, the dataset
 * and manifest.json into the same directory. Upload is `release:upload`.
 * `--web-only` (`pnpm content:load`) writes only what a browser loads, web-index.json last, and
 * leaves the release fingerprints in content/releases alone.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { CURRENT_RELEASE_SEMVER } from '../release/build.ts';
import { parseReleaseGz } from '../release/serialise.ts';
import { writeReleaseFingerprint } from './fingerprint.ts';
import { PublishRefusedError, publish } from './publish.ts';
import { webFilePaths } from './web-index.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const args = process.argv.slice(2);
const strict = args.includes('--strict');
const webOnly = args.includes('--web-only');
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
  const { files: all, manifest, webIndex } = publish({ release, report, kanjivgXml, strict });
  const byPath = new Map(all.map((f) => [f.path, f]));
  const files = webOnly ? webFilePaths(webIndex).map((path) => byPath.get(path)!) : all;
  for (const f of files) {
    await mkdir(dirname(join(out, f.path)), { recursive: true });
    await writeFile(join(out, f.path), f.bytes);
  }
  console.log(`${files.length} files in ${out}`);
  if (!webOnly) {
    const fp = await writeReleaseFingerprint(join(root, 'content/releases'), release, report);
    console.log(`fingerprint ${fp}`);
  }
  if (manifest.missingStrokeSvgs.length > 0)
    console.log(`no stroke SVG for ${manifest.missingStrokeSvgs.length} teachable kanji`);
} catch (e) {
  console.error(e instanceof PublishRefusedError || e instanceof Error ? e.message : e);
  process.exit(1);
}
