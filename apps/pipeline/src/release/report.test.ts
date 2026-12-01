/**
 * W03-4 AC 4, 5 and test plan golden: two fixture releases -> validation report and release diff,
 * byte-compared; the fingerprint file (Q3 a); the validation hook in the release build.
 *
 * Assumed API of `./report.ts` (implementer, match this):
 *   function reportJson(report: ValidationReport): string;   // canonical JSON, sorted, ends in '\n'
 *   function diffJson(diff: ReleaseDiff): string;             // canonical JSON, ends in '\n'
 *   function fingerprintGz(fp: Fingerprint): Buffer;          // content/releases/<semver>/fingerprint.json.gz
 *   function parseFingerprintGz(bytes: Uint8Array): Fingerprint;
 *   function validationHook(opts: {
 *     strokeSvgs: ReadonlySet<string>;
 *     previous: Fingerprint | null;
 *     onReport?: (report: ValidationReport) => void;   // receives the full report
 *   }): ValidationHook;   // outcome.lines = summaryLines(validateRelease(...))
 * Q7: build.ts calls the hook as `validate(release, { dropped })`, passing the keys
 * ({ table, key }, rowKey format) of the rows `dropDangling` removed; the hook forwards them to
 * `validateRelease({ ..., dropped })`. `ValidationHook` gains that optional second parameter.
 * Q5: the fingerprint file stores the per-rule failure counts (`fingerprint(release, ruleCounts)`).
 * plus `validateRelease`, `summaryLines` from domain/validate and `fingerprint`, `diffReleases`,
 * `EMPTY_FINGERPRINT` from domain/diff (see their tests).
 * Goldens are written on the first run when absent (the W03-5 convention): review them by hand.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { EMPTY_FINGERPRINT, diffReleases, fingerprint } from '../domain/diff/index.ts';
import { summaryLines, validateRelease } from '../domain/validate/index.ts';
import { buildRelease } from './build.ts';
import type { Release } from './build.ts';
import { fixtureIo } from './fixture.ts';
import {
  diffJson,
  fingerprintGz,
  parseFingerprintGz,
  reportJson,
  validationHook,
} from './report.ts';
import type { Row } from './tables.ts';
import type { ReleaseIo } from './build.ts';
import type { ValidationReport } from '../domain/validate/index.ts';

const GOLDEN_DIR = join(dirname(fileURLToPath(import.meta.url)), '__golden__');
const golden = (name: string, text: string) => {
  const path = join(GOLDEN_DIR, name);
  if (!existsSync(path)) writeFileSync(path, text);
  expect(text).toBe(readFileSync(path, 'utf8'));
};

/** The fixture build lists no stroke SVG; 生 is left out so the stroke-svg rule fires. */
const SVGS: ReadonlySet<string> = new Set(['日', '本']);

/** Release A: the W03-5 fixture build (0.1.0). */
const releaseA = async (): Promise<Release> => (await buildRelease(fixtureIo())).release;

/**
 * Release B (0.2.0), derived from A by fixed edits: 日:kun:ひ loses is_core and primary; word 1
 * position 1 becomes irregular; kanji 一 is added with nothing else (fails keyword, core reading,
 * decomposition, stroke SVG); the sentences are replaced by one linking a missing word 99.
 */
function releaseB(a: Release): Release {
  const t = a.tables;
  const tables: Record<string, readonly Row[]> = {
    ...t,
    kanji: [
      {
        ...t.kanji![0]!,
        literal: '一',
        codepoint: 0x4e00,
        radicalNumber: 1,
        meanings: [{ lang: 'en', text: 'one' }],
      },
      ...t.kanji!,
    ],
    reading: t.reading!.map((r) =>
      r.id === '日:kun:ひ' ? { ...r, isCore: false, isPrimaryOfKind: false } : r,
    ),
    word_kanji: t.word_kanji!.map((r) =>
      r.wordEntSeq === 1 && r.position === 1
        ? { ...r, readingId: null, surfaceKana: null, phenomenon: 'irregular' }
        : r,
    ),
    sentence: [{ ...t.sentence![0]!, id: '12', wordIds: [1, 99] }],
  };
  return { manifest: { ...a.manifest, semver: '0.2.0' }, tables };
}

const reportText = (r: Release) => {
  const report = validateRelease({ tables: r.tables, strokeSvgs: SVGS });
  return `${reportJson(report)}\n${summaryLines(report).join('\n')}\n`;
};

describe('golden: two fixture releases (AC 4, 5)', () => {
  it('validation report of release A', async () => {
    golden('validation-a.txt', reportText(await releaseA()));
  });

  it('validation report of release B', async () => {
    golden('validation-b.txt', reportText(releaseB(await releaseA())));
  });

  it('diff of release A against the empty baseline', async () => {
    golden(
      'diff-empty-a.json',
      diffJson(diffReleases(EMPTY_FINGERPRINT, fingerprint(await releaseA()))),
    );
  });

  it('diff of release B against release A', async () => {
    const a = await releaseA();
    golden('diff-a-b.json', diffJson(diffReleases(fingerprint(a), fingerprint(releaseB(a)))));
  });

  it('the B report catches each edit', async () => {
    const report = validateRelease({ tables: releaseB(await releaseA()).tables, strokeSvgs: SVGS });
    expect(report.kanjiFailures).toContainEqual({
      kanji: '一',
      rules: ['keyword', 'core-reading', 'decomposition', 'stroke-svg'],
    });
    expect(report.dangling).toContainEqual({
      table: 'sentence',
      key: '12',
      field: 'wordIds',
      missing: '99',
    });
  });

  it('the A -> B diff lists the realigned word and the lost core reading', async () => {
    const a = await releaseA();
    const d = diffReleases(fingerprint(a), fingerprint(releaseB(a)));
    expect(d.meaningChanges).toContainEqual({
      type: 'alignment-changed',
      entSeq: 1,
      positions: [1],
    });
    const hiWasCore = a.tables.reading!.find((r) => r.id === '日:kun:ひ')!.isCore === true;
    if (hiWasCore)
      expect(d.meaningChanges).toContainEqual({ type: 'core-lost', readingId: '日:kun:ひ' });
    expect(d.tables.find((t) => t.table === 'kanji')).toMatchObject({ added: 1, removed: 0 });
    expect(d.tables.find((t) => t.table === 'sentence')).toMatchObject({
      added: 1,
      removed: 1,
      kept: 0,
    });
  });

  it('writes byte-identical report and diff text on a second run', async () => {
    const a1 = await releaseA();
    const a2 = await releaseA();
    expect(reportText(releaseB(a1))).toBe(reportText(releaseB(a2)));
    expect(diffJson(diffReleases(fingerprint(a1), fingerprint(releaseB(a1))))).toBe(
      diffJson(diffReleases(fingerprint(a2), fingerprint(releaseB(a2)))),
    );
  });
});

describe('fingerprint file (Q3 a)', () => {
  it('round-trips and gives the same bytes for the same release', async () => {
    const fp = fingerprint(await releaseA());
    const bytes = fingerprintGz(fp);
    expect(Buffer.compare(bytes, fingerprintGz(fingerprint(await releaseA())))).toBe(0);
    expect(parseFingerprintGz(bytes)).toEqual(fp);
  });

  it('Q5: keeps the per-rule failure counts through the file', async () => {
    const a = await releaseA();
    const report = validateRelease({ tables: a.tables, strokeSvgs: SVGS });
    const fp = fingerprint(a, report.ruleCounts);
    expect(parseFingerprintGz(fingerprintGz(fp)).ruleCounts).toEqual(report.ruleCounts);
  });

  it('diffs the same against the parsed file as against the in-memory fingerprint', async () => {
    const a = await releaseA();
    const b = releaseB(a);
    const parsed = parseFingerprintGz(fingerprintGz(fingerprint(a)));
    expect(diffReleases(parsed, fingerprint(b))).toEqual(
      diffReleases(fingerprint(a), fingerprint(b)),
    );
  });
});

describe('validation hook in the release build (AC 5)', () => {
  it('appends the summary (at most 40 lines) as the last report lines', async () => {
    const hook = validationHook({ strokeSvgs: SVGS, previous: null });
    const { release, reportLines } = await buildRelease(fixtureIo(), { validate: hook });
    const expected = summaryLines(validateRelease({ tables: release.tables, strokeSvgs: SVGS }));
    expect(expected.length).toBeLessThanOrEqual(40);
    expect(reportLines.slice(-expected.length)).toEqual(expected);
  });

  it('Q7: passes the keys of rows dropped by the build to validation, which lists them', async () => {
    const base = fixtureIo();
    // A kanji_component row whose component is missing: dropDangling removes it (key 日|2).
    const io: ReleaseIo = {
      ...base,
      kanjivg: async () => {
        const kvg = await base.kanjivg();
        const extra = { ...kvg.kanjiComponents[0]!, componentSlug: '丸', ord: 2 };
        return { ...kvg, kanjiComponents: [...kvg.kanjiComponents, extra] };
      },
    };
    let seen: ValidationReport | undefined;
    const hook = validationHook({
      strokeSvgs: SVGS,
      previous: null,
      onReport: (r) => {
        seen = r;
      },
    });
    const { release } = await buildRelease(io, { validate: hook });
    expect(release.tables.kanji_component!.some((r) => r.ord === 2)).toBe(false);
    expect(seen?.dropped).toEqual([{ table: 'kanji_component', key: '日|2' }]);
    expect(seen?.dangling).toEqual([]);
  });
});
