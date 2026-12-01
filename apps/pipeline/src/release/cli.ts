/** `pnpm --filter @kizuna/pipeline release:build [outDir]`: builds dist/release/<semver>/. */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRelease } from './build.ts';
import { fileIo } from './io.ts';
import { releaseGz, sha256, summaryText } from './serialise.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const started = performance.now();
try {
  const { release, reportLines } = await buildRelease(await fileIo(join(root, 'content')), {
    onStage: (s) => console.log(`stage ${s}`),
  });
  const dir = join(
    resolve(process.argv[2] ?? join(root, 'apps/pipeline/dist/release')),
    release.manifest.semver,
  );
  await mkdir(dir, { recursive: true });
  const gz = releaseGz(release);
  await writeFile(join(dir, 'release.json.gz'), gz);
  await writeFile(join(dir, 'summary.txt'), summaryText(release, reportLines));
  console.log(`${join(dir, 'release.json.gz')}\nsha256 ${sha256(gz)}`);
  console.log(`built in ${((performance.now() - started) / 1000).toFixed(1)} s`);
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}
