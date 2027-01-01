/**
 * Publish (W03-7): a validated release in, the files of `dist/release/<semver>/` out. Pure: no
 * file access, so the fixture golden and the full run share one code path.
 */
import { ciVerdict } from '../domain/validate/index.ts';
import type { ValidationReport } from '../domain/validate/index.ts';
import type { Release } from '../release/build.ts';
import { buildAttribution } from './attribution.ts';
import { buildChunks, jsonBytes, sha256Hex } from './chunks.ts';
import type { ChunkIndex, OutFile } from './chunks.ts';
import { datasetTables, datasetTarGz } from './dataset.ts';
import { kanjivgBodies, strokeSvg } from './svg.ts';
import { buildWebIndex, WEB_INDEX_PATH } from './web-index.ts';
import type { WebIndex } from './web-index.ts';

export class PublishRefusedError extends Error {}

export interface PublishInput {
  readonly release: Release;
  /** The W03-4 report (`report.json`). */
  readonly report: ValidationReport;
  /** The text of the pinned KanjiVG bundle. */
  readonly kanjivgXml: string;
  /** Also refuse on any per-kanji failure (as `release:build --strict`). */
  readonly strict?: boolean;
}

export interface ManifestFile {
  readonly path: string;
  readonly sha256: string;
  readonly size: number;
}

export interface PublishResult {
  readonly files: readonly OutFile[];
  readonly manifest: {
    readonly semver: string;
    readonly generator: string;
    readonly files: readonly ManifestFile[];
    readonly index: ChunkIndex & {
      readonly attribution: string;
      readonly dataset: string;
      readonly web: string;
    };
    readonly missingStrokeSvgs: readonly string[];
  };
  /** The content of `web-index.json`. */
  readonly webIndex: WebIndex;
}

export const PUBLISH_GENERATOR = 'publish@1';

/** Blocking failures: those that fail the W03-4 CI verdict (dangling references; all failures when strict). */
export function blockingFailures(report: ValidationReport, strict: boolean): readonly string[] {
  return ciVerdict(report, { previous: null, strict }).reasons;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function publish(input: PublishInput): PublishResult {
  const { release, report } = input;
  const blocking = blockingFailures(report, input.strict === true);
  if (blocking.length > 0)
    throw new PublishRefusedError(
      `release ${release.manifest.semver} has blocking failures:\n${blocking.map((r) => `  ${r}`).join('\n')}`,
    );
  const semver = release.manifest.semver;
  const kvgPin = release.manifest.sources.find((s) => s.id === 'kanjivg');
  const kvgVersion = kvgPin?.version ?? 'unknown';

  const bodies = kanjivgBodies(input.kanjivgXml);
  const svgFiles = new Map<string, OutFile>();
  const missing: string[] = [];
  for (const k of release.tables.kanji ?? []) {
    if (k.isJoyo !== true) continue;
    const literal = String(k.literal);
    const body = bodies.get(literal);
    if (body === undefined) {
      missing.push(literal);
      continue;
    }
    const bytes = Buffer.from(strokeSvg(body, kvgVersion));
    const hex = literal.codePointAt(0)!.toString(16).padStart(4, '0');
    svgFiles.set(literal, {
      path: `strokes/${hex}.${sha256Hex(bytes).slice(0, 16)}.svg`,
      bytes,
    });
  }

  const strokeFile = (literal: string) => svgFiles.get(literal)?.path ?? null;
  const chunks = buildChunks(release.tables, strokeFile);
  const webIndex = buildWebIndex(semver, release.tables, chunks.index.kanji, strokeFile);
  const attribution = buildAttribution(semver, release.tables, { kanjivg: svgFiles.size });
  const attributionBytes = jsonBytes(attribution);
  const datasetName = `kizuna-dataset-${semver}.tar.gz`;
  const dataset = datasetTarGz(
    semver,
    release.tables,
    // The copy in the dataset counts only the rows the dataset holds.
    jsonBytes(
      buildAttribution(semver, datasetTables(release.tables), { kanjivg: svgFiles.size }),
    ).toString('utf8'),
  );

  const files: OutFile[] = [
    ...chunks.files,
    ...svgFiles.values(),
    { path: 'attribution.json', bytes: attributionBytes },
    { path: datasetName, bytes: dataset },
    { path: WEB_INDEX_PATH, bytes: jsonBytes(webIndex) },
  ].sort((a, b) => cmp(a.path, b.path));

  const manifest = {
    semver,
    generator: PUBLISH_GENERATOR,
    files: files.map((f) => ({ path: f.path, sha256: sha256Hex(f.bytes), size: f.bytes.length })),
    index: {
      ...chunks.index,
      attribution: 'attribution.json',
      dataset: datasetName,
      web: WEB_INDEX_PATH,
    },
    missingStrokeSvgs: missing,
  };
  return {
    files: [...files, { path: 'manifest.json', bytes: jsonBytes(manifest) }],
    manifest,
    webIndex,
  };
}
