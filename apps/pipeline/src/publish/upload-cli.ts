/**
 * `pnpm --filter @kizuna/pipeline release:upload [releaseDir]`: uploads the files listed in
 * manifest.json (plus the manifest) from a `release:publish` output directory to
 * `releases/<semver>/` in an S3-compatible bucket. The manifest goes last, so a failed upload leaves
 * no new manifest; rerun to resume (uploaded chunks are skipped). Objects already present with the same sha256
 * are skipped. Environment: S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY.
 */
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CURRENT_RELEASE_SEMVER } from '../release/build.ts';
import { createS3Store } from './s3-store.ts';
import { assertSafePath, uploadRelease } from './upload.ts';
import type { UploadFile } from './upload.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const names = ['S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'] as const;
try {
  const missing = names.filter((n) => !process.env[n]);
  if (missing.length > 0) throw new Error(`set ${missing.join(', ')}`);
  const env = process.env as Record<(typeof names)[number], string>;
  const dir = resolve(
    process.argv.slice(2).find((a) => !a.startsWith('--')) ??
      join(root, 'apps/pipeline/dist/release', CURRENT_RELEASE_SEMVER),
  );
  const manifestBytes = await readFile(join(dir, 'manifest.json'));
  const manifest = JSON.parse(manifestBytes.toString('utf8')) as {
    semver: string;
    files: { path: string }[];
  };
  const files: UploadFile[] = [{ path: 'manifest.json', bytes: manifestBytes }];
  for (const f of manifest.files) assertSafePath(f.path);
  for (const f of manifest.files)
    files.push({ path: f.path, bytes: await readFile(join(dir, f.path)) });
  const store = createS3Store({
    endpoint: env.S3_ENDPOINT,
    bucket: env.S3_BUCKET,
    accessKeyId: env.S3_ACCESS_KEY_ID,
    secretAccessKey: env.S3_SECRET_ACCESS_KEY,
  });
  const { uploaded, skipped } = await uploadRelease(store, manifest.semver, files);
  console.log(`release ${manifest.semver}: ${uploaded.length} uploaded, ${skipped.length} skipped`);
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}
