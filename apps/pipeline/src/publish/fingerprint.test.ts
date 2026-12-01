import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildRelease } from '../release/build.ts';
import { fixtureIo } from '../release/fixture.ts';
import { validationHook } from '../release/report.ts';
import type { ValidationReport } from '../domain/validate/index.ts';
import { FingerprintConflictError, writeReleaseFingerprint } from './fingerprint.ts';

async function built() {
  let report!: ValidationReport;
  const { release } = await buildRelease(fixtureIo(), {
    validate: validationHook({
      strokeSvgs: new Set(['日', '本']),
      previous: null,
      onReport: (r) => {
        report = r;
      },
    }),
  });
  return { release, report };
}

describe('writeReleaseFingerprint', () => {
  it('writes when absent, is a no-op when equal, refuses when different', async () => {
    const { release, report } = await built();
    const dir = await mkdtemp(join(tmpdir(), 'fp-'));
    const file = join(dir, release.manifest.semver, 'fingerprint.json.gz');
    expect(await writeReleaseFingerprint(dir, release, report)).toBe('written');
    const first = await readFile(file);
    expect(await writeReleaseFingerprint(dir, release, report)).toBe('unchanged');
    expect((await readFile(file)).equals(first)).toBe(true);

    const other = {
      ...release,
      tables: { ...release.tables, kanji: (release.tables.kanji ?? []).slice(1) },
    };
    await expect(writeReleaseFingerprint(dir, other, report)).rejects.toThrow(
      FingerprintConflictError,
    );
    await writeFile(file, 'junk');
    await expect(writeReleaseFingerprint(dir, release, report)).rejects.toThrow(
      FingerprintConflictError,
    );
  });
});
