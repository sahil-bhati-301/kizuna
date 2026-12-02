/**
 * Validation report writer and release hook (W03-4 AC 4, 5): canonical report and diff JSON, the
 * fingerprint file (Q3 a, Q5) and the validation hook the release build calls last.
 */
import { gunzipSync, gzipSync } from 'node:zlib';
import {
  compareKeys,
  coreGained,
  diffReleases,
  EMPTY_FINGERPRINT,
  fingerprint,
  HASH_HEX_CHARS,
} from '../domain/diff/index.ts';
import type {
  AlignmentMeaning,
  Fingerprint,
  ReadingMeaning,
  ReleaseDiff,
} from '../domain/diff/index.ts';
import { ciVerdict, summaryLines, validateRelease } from '../domain/validate/index.ts';
import type { CiVerdict, ValidationReport } from '../domain/validate/index.ts';
import { stringify } from '../import/json.ts';
import type { ValidationHook } from './build.ts';

/** `{"a":[\n{..},\n{..}\n],"b":..}`: one array element per line; ends in '\n'. */
function canonical(doc: Readonly<Record<string, unknown>>): string {
  const parts = Object.entries(doc).map(([key, value]) => {
    const head = `${JSON.stringify(key)}:`;
    if (!Array.isArray(value)) return `${head}${JSON.stringify(value)}`;
    if (value.length === 0) return `${head}[]`;
    return `${head}[${value.map((v) => `\n${JSON.stringify(v)}`).join(',')}\n]`;
  });
  return `{${parts.join(',')}}\n`;
}

/** The validation report as canonical JSON (fixed key order; the lists are sorted already). */
export function reportJson(report: ValidationReport): string {
  return canonical({
    teachable: report.teachable,
    atomic: report.atomic,
    ruleCounts: report.ruleCounts,
    keywords: report.keywords,
    kanjiFailures: report.kanjiFailures,
    dangling: report.dangling,
    curriculumWords: report.curriculumWords,
    missingAlignedWord: report.missingAlignedWord,
    dropped: report.dropped,
  });
}

/** The diff as Prettier-shaped JSON (2-space indent), ending in '\n'. */
export function diffJson(diff: ReleaseDiff, gained: readonly string[] = []): string {
  return `${stringify({
    from: diff.from,
    to: diff.to,
    tables: diff.tables,
    meaningChanges: diff.meaningChanges,
    // W04-5 AC 5: only present when a reading gained is_core, so other releases' diffs keep their shape.
    ...(gained.length > 0 ? { coreGained: gained } : {}),
  })}\n`;
}
/** Human lines for the diff: counts per table and meaning changes by type. */
export function diffSummaryLines(diff: ReleaseDiff, gained: readonly string[] = []): string[] {
  const types = ['primary-changed', 'core-lost', 'alignment-changed'] as const;
  return [
    `release diff ${diff.from ?? '(empty baseline)'} -> ${diff.to}`,
    ...diff.tables.map(
      (t) => `  ${t.table}: +${t.added} -${t.removed} ~${t.changed} (kept ${t.kept})`,
    ),
    `meaning changes: ${types
      .map((type) => `${type} ${diff.meaningChanges.filter((c) => c.type === type).length}`)
      .join(', ')}`,
    ...(gained.length > 0
      ? [`readings that gained is_core: ${gained.length} (see diff.json)`]
      : []),
  ];
}

const FINGERPRINT_FORMAT = 'kizuna-fingerprint@1';
const sortedKeys = (o: Readonly<Record<string, unknown>>): string[] =>
  Object.keys(o).sort(compareKeys);

/**
 * The file layout is columnar so gzip compresses the sorted keys well: per table, the keys
 * (sorted) and their hashes in one string, HASH_HEX_CHARS (16, Q9 b) hex characters per key.
 */
interface FingerprintFile {
  format: string;
  semver: string | null;
  ruleCounts: Record<string, number> | null;
  tables: Record<string, { keys: string[]; hashes: string }>;
  /** [id, kanji, kind, isCore, isPrimaryOfKind] */
  readings: [string, string, string, boolean, boolean][];
  /** [wordEntSeq|position, readingId, phenomenon] */
  alignments: [string, string | null, string][];
}

export function fingerprintGz(fp: Fingerprint): Buffer {
  const tables: FingerprintFile['tables'] = {};
  for (const name of Object.keys(fp.tables)) {
    const map = fp.tables[name]!;
    const keys = sortedKeys(map);
    tables[name] = { keys, hashes: keys.map((k) => map[k]).join('') };
  }
  const file: FingerprintFile = {
    format: FINGERPRINT_FORMAT,
    semver: fp.semver,
    ruleCounts: fp.ruleCounts === null ? null : { ...fp.ruleCounts },
    tables,
    readings: sortedKeys(fp.readings).map((id) => {
      const r = fp.readings[id]!;
      return [id, r.kanji, r.kind, r.isCore, r.isPrimaryOfKind];
    }),
    alignments: sortedKeys(fp.alignments).map((key) => {
      const a = fp.alignments[key]!;
      return [key, a.readingId, a.phenomenon];
    }),
  };
  const text = canonical(file as unknown as Record<string, unknown>);
  return gzipSync(Buffer.from(text), { level: 9 });
}

export function parseFingerprintGz(bytes: Uint8Array): Fingerprint {
  const file = JSON.parse(gunzipSync(bytes).toString('utf8')) as FingerprintFile;
  if (file.format !== FINGERPRINT_FORMAT)
    throw new Error(`fingerprint format ${String(file.format)} is not ${FINGERPRINT_FORMAT}`);
  const tables: Record<string, Record<string, string>> = {};
  for (const [name, { keys, hashes }] of Object.entries(file.tables)) {
    if (hashes.length !== keys.length * HASH_HEX_CHARS)
      throw new Error(
        `fingerprint table ${name}: ${keys.length} keys, ${hashes.length} hash chars`,
      );
    const map: Record<string, string> = {};
    keys.forEach((k, i) => {
      map[k] = hashes.slice(i * HASH_HEX_CHARS, (i + 1) * HASH_HEX_CHARS);
    });
    tables[name] = map;
  }
  const readings: Record<string, ReadingMeaning> = {};
  for (const [id, kanji, kind, isCore, isPrimaryOfKind] of file.readings)
    readings[id] = { kanji, kind, isCore, isPrimaryOfKind };
  const alignments: Record<string, AlignmentMeaning> = {};
  for (const [key, readingId, phenomenon] of file.alignments)
    alignments[key] = { readingId, phenomenon };
  return { semver: file.semver, ruleCounts: file.ruleCounts, tables, readings, alignments };
}

/** Everything one validation run produced, for the CLI. */
export interface ValidationRun {
  readonly report: ValidationReport;
  readonly verdict: CiVerdict;
  readonly fingerprint: Fingerprint;
  readonly diff: ReleaseDiff;
  /** Reading IDs that gained is_core since the previous release (W04-5 AC 5). */
  readonly coreGained: readonly string[];
}

export interface ValidationHookOptions {
  readonly strokeSvgs: ReadonlySet<string>;
  /** The previous release's fingerprint; null = the empty baseline (0.1.0). */
  readonly previous: Fingerprint | null;
  /** Q4 a: `release:build --strict` fails on any per-kanji failure (Gate 0 target). */
  readonly strict?: boolean;
  readonly onReport?: (report: ValidationReport, run: ValidationRun) => void;
}

/**
 * The release build's validation hook: validates the release (with the rows the build dropped,
 * Q7), gives the summary lines to the build report, and hands the report, the CI verdict, the
 * new fingerprint (with rule counts, Q5) and the diff against `previous` to `onReport`.
 */
export function validationHook(opts: ValidationHookOptions): ValidationHook {
  return (release, ctx) => {
    const report = validateRelease({
      tables: release.tables,
      strokeSvgs: opts.strokeSvgs,
      dropped: ctx?.dropped ?? [],
      ...(ctx ? { kanjivgDecomposed: ctx.kanjivgDecomposed } : {}),
    });
    if (opts.onReport) {
      const previous = opts.previous ?? EMPTY_FINGERPRINT;
      const fp = fingerprint(release, report.ruleCounts);
      opts.onReport(report, {
        report,
        verdict: ciVerdict(report, { previous: previous.ruleCounts, strict: opts.strict === true }),
        fingerprint: fp,
        diff: diffReleases(previous, fp),
        coreGained: coreGained(previous, fp),
      });
    }
    return { lines: summaryLines(report) };
  };
}

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

function compareSemver(a: string, b: string): number {
  const x = SEMVER.exec(a)!.slice(1).map(Number);
  const y = SEMVER.exec(b)!.slice(1).map(Number);
  return x[0]! - y[0]! || x[1]! - y[1]! || x[2]! - y[2]!;
}

/**
 * The release the diff and the "no regressions" gate compare with (Q3 a, Q5): the highest
 * committed fingerprint version below `current`; null when there is none (0.1.0: empty baseline).
 * Names that are not plain semver are ignored.
 */
export function previousSemver(committed: readonly string[], current: string): string | null {
  const older = committed
    .filter((v) => SEMVER.test(v) && compareSemver(v, current) < 0)
    .sort(compareSemver);
  return older.at(-1) ?? null;
}
