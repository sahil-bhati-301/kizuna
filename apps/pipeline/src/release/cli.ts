/**
 * `pnpm --filter @kizuna/pipeline release:build [outDir] [--strict] [--write-fingerprint]`:
 * builds dist/release/<semver>/ (release.json.gz, summary.txt, report.json, diff.json), validates
 * the release (W03-4) and exits 1 when the CI verdict fails (Q4 a). `--strict` also fails on any
 * per-kanji failure; `--write-fingerprint` writes content/releases/<semver>/fingerprint.json.gz.
 */
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CURRENT_RELEASE_SEMVER, buildRelease } from './build.ts';
import { fileIo } from './io.ts';
import {
  diffJson,
  diffSummaryLines,
  fingerprintGz,
  parseFingerprintGz,
  previousSemver,
  reportJson,
  validationHook,
} from './report.ts';
import type { ValidationRun } from './report.ts';
import { releaseGz, sha256, summaryText } from './serialise.ts';
import { trackOf } from './sim-snapshot.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const releasesDir = join(root, 'content/releases');
const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--')));
const outArg = args.find((a) => !a.startsWith('--'));
const started = performance.now();
try {
  const committed = await readdir(releasesDir).catch(() => [] as string[]);
  const prevVersion = previousSemver(committed, CURRENT_RELEASE_SEMVER);
  const previous =
    prevVersion === null
      ? null
      : parseFingerprintGz(await readFile(join(releasesDir, prevVersion, 'fingerprint.json.gz')));
  console.log(`previous release: ${prevVersion ?? 'none (empty baseline)'}`);

  const io = await fileIo(join(root, 'content'));
  // A kanji has a stroke SVG when the KanjiVG bundle lists strokes for it (AC 1).
  const strokeSvgs = new Set<string>();
  let run: ValidationRun | undefined;
  const { release, reportLines } = await buildRelease(
    {
      ...io,
      kanjivg: async () => {
        const kvg = await io.kanjivg();
        for (const s of kvg.strokes) if (s.strokes > 0) strokeSvgs.add(s.kanji);
        return kvg;
      },
    },
    {
      semver: CURRENT_RELEASE_SEMVER,
      onStage: (s) => console.log(`stage ${s}`),
      validate: validationHook({
        strokeSvgs,
        previous,
        strict: flags.has('--strict'),
        onReport: (_report, r) => {
          run = r;
        },
      }),
    },
  );
  if (!run) throw new Error('the validation hook did not run');
  // Stops here if the parts form a loop: the app could plan no session with such a release (W10-1).
  trackOf(release);
  const dir = join(
    resolve(outArg ?? join(root, 'apps/pipeline/dist/release')),
    release.manifest.semver,
  );
  await mkdir(dir, { recursive: true });
  const gz = releaseGz(release);
  await writeFile(join(dir, 'release.json.gz'), gz);
  await writeFile(join(dir, 'summary.txt'), summaryText(release, reportLines));
  await writeFile(join(dir, 'report.json'), reportJson(run.report));
  await writeFile(join(dir, 'diff.json'), diffJson(run.diff, run.coreGained));
  console.log(`${join(dir, 'release.json.gz')}\nsha256 ${sha256(gz)}`);
  console.log(diffSummaryLines(run.diff, run.coreGained).join('\n'));
  if (flags.has('--write-fingerprint')) {
    const fpDir = join(releasesDir, release.manifest.semver);
    await mkdir(fpDir, { recursive: true });
    const fpGz = fingerprintGz(run.fingerprint);
    await writeFile(join(fpDir, 'fingerprint.json.gz'), fpGz);
    console.log(`${join(fpDir, 'fingerprint.json.gz')} (${fpGz.length} bytes)`);
  }
  console.log(`built in ${((performance.now() - started) / 1000).toFixed(1)} s`);
  if (!run.verdict.ok) {
    console.error(`validation failed:\n${run.verdict.reasons.map((r) => `  ${r}`).join('\n')}`);
    process.exit(1);
  }
  console.log('validation verdict: ok');
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}
