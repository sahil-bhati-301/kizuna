/**
 * W03-5 unit and golden tests: stage order (AC 1), checksum mismatch stops the build (AC 2),
 * fixture-sized determinism and golden (AC 4), manifest (AC 5).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { STAGES, buildRelease } from './build.ts';
import type { Stage } from './build.ts';
import { fixtureIo } from './fixture.ts';
import { releaseGz, releaseJson, sha256, summaryText } from './serialise.ts';
import { SourceChecksumError, checkSources } from './sources-check.ts';

const GOLDEN = join(dirname(fileURLToPath(import.meta.url)), '__golden__/release-fixture.txt');

describe('release build', () => {
  it('runs the stages in the documented order', async () => {
    const started: Stage[] = [];
    const io = fixtureIo();
    await buildRelease(io, { onStage: (s) => started.push(s) });
    expect(started).toEqual([...STAGES]);
  });

  it('reads the sources in the documented order', async () => {
    const log: string[] = [];
    await buildRelease(fixtureIo({ log }));
    expect(log).toEqual([
      'sources',
      'kanjidic',
      'kradfile',
      'kanjivg',
      'jmdict',
      'tatoeba',
      'alignment',
    ]);
  });

  it('stops before any parsing when the sources check fails', async () => {
    const log: string[] = [];
    const checkFails = () => Promise.reject(new SourceChecksumError('x.gz does not match'));
    await expect(buildRelease(fixtureIo({ log, checkSources: checkFails }))).rejects.toThrow(
      /x\.gz/,
    );
    expect(log).toEqual(['sources']);
  });

  it('calls the validation hook last, with the release', async () => {
    let seen = -1;
    const { reportLines } = await buildRelease(fixtureIo(), {
      validate: (r) => {
        seen = r.tables.kanji!.length;
        return { lines: ['validation: ok'] };
      },
    });
    expect(seen).toBe(3);
    expect(reportLines.at(-1)).toBe('validation: ok');
  });

  it('records semver 0.1.0 and the engine versions in the manifest', async () => {
    const { release } = await buildRelease(fixtureIo());
    expect(release.manifest.semver).toBe('0.1.0');
    expect(release.manifest.engines).toMatchObject({ relations: 'relations@1', tags: 'tags@1' });
  });

  it('uses a draft keyword, else a KANJIDIC2 placeholder', async () => {
    const { release } = await buildRelease(fixtureIo());
    const kw = Object.fromEntries(release.tables.item_keyword!.map((r) => [r.itemId, r]));
    expect(kw['日']).toMatchObject({ keyword: 'sun-day', source: 'kizuna-keywords' });
    expect(kw['本']).toMatchObject({ keyword: 'book', source: 'kanjidic2' });
  });

  it('applies overrides and enrichment', async () => {
    const { release } = await buildRelease(fixtureIo());
    expect(release.tables.kanji!.find((k) => k.literal === '本')!.grade).toBe(2);
    expect(release.tables.reading!.find((r) => r.id === '日:on:にち')).toHaveProperty('isCore');
    expect(release.tables.radical).toHaveLength(214);
  });

  it('builds byte-identical releases twice (fixture-sized determinism)', async () => {
    const a = releaseGz((await buildRelease(fixtureIo())).release);
    const b = releaseGz((await buildRelease(fixtureIo())).release);
    expect(sha256(a)).toBe(sha256(b));
  });

  it('matches the golden release', async () => {
    const { release, reportLines } = await buildRelease(fixtureIo());
    const text = releaseJson(release) + '\n' + summaryText(release, reportLines);
    if (!existsSync(GOLDEN)) writeFileSync(GOLDEN, text);
    expect(text).toBe(readFileSync(GOLDEN, 'utf8'));
  });
});

describe('sources check', () => {
  const lock = (sha: string) => `sources:
  - id: kanjidic2
    url: https://example.test/kanjidic2.xml.gz
    version: v1
    fetched: '2026-11-27'
    file: kanjidic2.xml.gz
    sha256: '${sha}'
    license: CC BY-SA 4.0
`;
  const content = async (bytes: string) => {
    const dir = await mkdtemp(join(tmpdir(), 'sources-'));
    await mkdir(join(dir, 'sources'));
    await writeFile(join(dir, 'sources/kanjidic2.xml.gz'), bytes);
    return dir;
  };

  it('accepts files that match the lock', async () => {
    const sha = createHash('sha256').update('data').digest('hex');
    const records = await checkSources(await content('data'), lock(sha));
    expect(records).toEqual([
      {
        id: 'kanjidic2',
        version: 'v1',
        file: 'kanjidic2.xml.gz',
        sha256: sha,
        license: 'CC BY-SA 4.0',
      },
    ]);
  });

  it('names the file whose sha256 does not match', async () => {
    const sha = createHash('sha256').update('data').digest('hex');
    await expect(checkSources(await content('tampered'), lock(sha))).rejects.toThrow(
      /kanjidic2\.xml\.gz/,
    );
  });
});
