/** Writes the release fingerprint once per published release (W03-4 handoff, W03-7). */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fingerprint } from '../domain/diff/index.ts';
import type { ValidationReport } from '../domain/validate/index.ts';
import type { Release } from '../release/build.ts';
import { fingerprintGz } from '../release/report.ts';

export type FingerprintOutcome = 'written' | 'unchanged';

export class FingerprintConflictError extends Error {}

/**
 * Writes `<releasesDir>/<semver>/fingerprint.json.gz` with the same writer as
 * `release:build --write-fingerprint`. Equal content already there: no-op. Different: refuses.
 */
export async function writeReleaseFingerprint(
  releasesDir: string,
  release: Release,
  report: ValidationReport,
): Promise<FingerprintOutcome> {
  const dir = join(releasesDir, release.manifest.semver);
  const path = join(dir, 'fingerprint.json.gz');
  const bytes = fingerprintGz(fingerprint(release, report.ruleCounts));
  const existing = await readFile(path).catch(() => null);
  if (existing !== null) {
    if (existing.equals(bytes)) return 'unchanged';
    throw new FingerprintConflictError(
      `${path} exists with different content; bump the semver (a published release's fingerprint is fixed)`,
    );
  }
  await mkdir(dir, { recursive: true });
  await writeFile(path, bytes);
  return 'written';
}
