/**
 * Release build (W03-5 AC 1, 5): runs every stage in order over an injected `ReleaseIo` and
 * returns the canonical in-memory release. No file or network access here, so the fixture build in
 * `pnpm verify` and the full build share one code path.
 */
import { parseDrafts } from '../authoring/index.ts';
import type { DraftEntry } from '../authoring/index.ts';
import { importRelations, relationSummaryLines } from '../import/relations.ts';
import { importTags, tagSummaryLines } from '../import/tags.ts';
import { importEnrichment } from '../import/enrich.ts';
import type { AlignmentImportResult } from '../import/alignment.ts';
import type {
  ImportResult,
  KradfileResult,
  KanjivgImportResult,
  JmdictImportResult,
} from '../import/index.ts';
import type { TatoebaImportResult } from '../import/tatoeba.ts';
import { RELATION_SOURCE_VERSION } from '../domain/relations/index.ts';
import type { CuratedPair } from '../domain/relations/index.ts';
import { TAG_SOURCE_VERSION } from '../domain/tags/index.ts';
import {
  applyOverrides,
  assertProvenance,
  overrideSummaryLines,
} from '../domain/overrides/index.ts';
import type { Override } from '../domain/overrides/index.ts';
import type { Provenance } from '../domain/kanjidic/index.ts';
import { rowKey } from '../domain/diff/index.ts';
import type { DroppedRow } from '../domain/validate/index.ts';
import { RELEASE_TABLES, canonicalRows } from './tables.ts';
import type { Row } from './tables.ts';
import type { SourceRecord } from './sources-check.ts';

/** The version `buildRelease` records unless told otherwise (fixture builds and tests). */
export const RELEASE_SEMVER = '0.1.0';

/** The release the CLIs build: 0.1.1 is the Gate 0 data fix, a patch on 0.1.0 (W04-5 AC 5). */
export const CURRENT_RELEASE_SEMVER = '0.1.1';

/** Engine versions recorded in the manifest (AC 5). */
export const ENGINE_VERSIONS = {
  alignment: 'alignment@1',
  enrichment: 'enrich@1',
  relations: RELATION_SOURCE_VERSION,
  tags: TAG_SOURCE_VERSION,
  keywords: 'keywords@1',
  overrides: 'overrides@1',
  release: 'release-build@1',
} as const;

export const STAGES = [
  'sources',
  'kanjidic',
  'kradfile',
  'kanjivg',
  'jmdict',
  'tatoeba',
  'alignment',
  'enrichment',
  'relations-tags',
  'keywords',
  'overrides',
  'validate',
] as const;
export type Stage = (typeof STAGES)[number];

/** Everything the build reads. Real files in `io.ts`; hand-made rows in the fixture tests. */
export interface ReleaseIo {
  checkSources(): Promise<readonly SourceRecord[]>;
  kanjidic(): Promise<ImportResult>;
  kradfile(): Promise<KradfileResult>;
  kanjivg(): Promise<KanjivgImportResult>;
  jmdict(): Promise<JmdictImportResult>;
  tatoeba(words: JmdictImportResult['words']): Promise<TatoebaImportResult>;
  alignment(input: {
    words: JmdictImportResult['words'];
    kanji: ImportResult['kanji'];
    readings: ImportResult['readings'];
  }): Promise<AlignmentImportResult>;
  curatedVisual(): Promise<readonly CuratedPair[]>;
  /** The text of content/authoring/keywords.draft.yaml, or null when absent. */
  keywordDrafts(): Promise<string | null>;
  overrides(): Promise<readonly Override[]>;
}

export interface ValidationOutcome {
  readonly lines: readonly string[];
}
/** What the build knows beyond the release: the rows `dropDangling` removed (W03-4 Q7). */
export interface ValidationContext {
  readonly dropped: readonly DroppedRow[];
  /** Kanji that KanjiVG gives sub-elements (W03-4 Q10, Q11): the rest are atomic. */
  readonly kanjivgDecomposed: ReadonlySet<string>;
}
/** W03-4 plugs its release validation in here (`release/report.ts`); the default does nothing. */
export type ValidationHook = (
  release: Release,
  ctx?: ValidationContext,
) => Promise<ValidationOutcome> | ValidationOutcome;

export interface ReleaseManifest {
  readonly semver: string;
  readonly engines: Readonly<Record<string, string>>;
  readonly sources: readonly SourceRecord[];
  /** Every applied override (W04-5 AC 2), sorted by ID; empty when there are none. */
  readonly overrides: readonly ManifestOverride[];
}

export interface ManifestOverride {
  readonly id: string;
  readonly file: string;
  readonly author: string;
  readonly table: string;
}

export interface Release {
  readonly manifest: ReleaseManifest;
  /** Canonical rows per table, in `RELEASE_TABLES` order, each sorted. */
  readonly tables: Readonly<Record<string, readonly Row[]>>;
}

export interface BuildOptions {
  readonly semver?: string;
  readonly validate?: ValidationHook;
  /** Called as each stage starts. */
  readonly onStage?: (stage: Stage) => void;
}

export interface BuildResult {
  readonly release: Release;
  /** Deterministic text lines: stage reports, row counts excluded (see `summaryText`). */
  readonly reportLines: readonly string[];
}

const KANGXI_FIRST = 0x2f00;
const RADICAL_PROVENANCE: Provenance = {
  source: 'unicode-kangxi-radicals',
  sourceVersion: 'Unicode Kangxi Radicals block (U+2F00-U+2FD5), NFKC',
  license: 'Unicode License v3',
};

/** The 214 Kangxi radicals: the block's code points map to the plain ideographs under NFKC. */
export function kangxiRadicals(): Row[] {
  return Array.from({ length: 214 }, (_, i) => ({
    number: i + 1,
    literal: String.fromCodePoint(KANGXI_FIRST + i).normalize('NFKC'),
    variantForms: [],
    strokes: null,
    ...RADICAL_PROVENANCE,
  }));
}

const KEYWORD_LICENSE = 'CC BY-SA 4.0';

/**
 * Keywords (W03-4 Q1 b): a draft or reviewed keyword from keywords.draft.yaml; every Jōyō kanji
 * without one gets its first KANJIDIC2 meaning, marked by KANJIDIC2 provenance (a placeholder).
 */
export function keywordRows(
  kanji: readonly Row[],
  drafts: readonly DraftEntry[],
): { rows: Row[]; drafted: number; reviewed: number; placeholders: number; unknownKanji: number } {
  const byLiteral = new Map(kanji.map((k) => [String(k.literal), k]));
  const rows: Row[] = [];
  const have = new Set<string>();
  let reviewed = 0;
  let unknownKanji = 0;
  for (const d of drafts) {
    if (!byLiteral.has(d.kanji) || have.has(d.kanji)) {
      unknownKanji += byLiteral.has(d.kanji) ? 0 : 1;
      continue;
    }
    have.add(d.kanji);
    const status = d.status === 'reviewed' ? 'reviewed' : 'draft';
    if (status === 'reviewed') reviewed += 1;
    rows.push({
      itemType: 'kanji',
      itemId: d.kanji,
      keyword: d.keyword,
      source: 'kizuna-keywords',
      sourceVersion: `keywords-${status}`,
      license: KEYWORD_LICENSE,
    });
  }
  let placeholders = 0;
  for (const k of kanji) {
    if (k.isJoyo !== true || have.has(String(k.literal))) continue;
    const meanings = (k.meanings as readonly { lang: string; text: string }[]) ?? [];
    const first = meanings.find((m) => m.lang === 'en') ?? meanings[0];
    if (!first) continue;
    placeholders += 1;
    rows.push({
      itemType: 'kanji',
      itemId: k.literal,
      keyword: first.text,
      source: k.source,
      sourceVersion: k.sourceVersion,
      license: k.license,
    });
  }
  return { rows, drafted: have.size - reviewed, reviewed, placeholders, unknownKanji };
}

/**
 * Foreign keys inside `content` must resolve for the load. Rows whose parent is missing (a word
 * kanji outside KANJIDIC2, say) are dropped and counted; their keys go to validation, which lists
 * them (W03-4 Q7).
 */
function dropDangling(tables: Record<string, Row[]>): { lines: string[]; dropped: DroppedRow[] } {
  const lines: string[] = [];
  const dropped: DroppedRow[] = [];
  const keep = (name: string, ok: (r: Row) => boolean) => {
    const before = tables[name]!.length;
    const kept: Row[] = [];
    for (const r of tables[name]!) {
      if (ok(r)) kept.push(r);
      else dropped.push({ table: name, key: rowKey(name, r) });
    }
    tables[name] = kept;
    if (kept.length < before)
      lines.push(`dropped ${before - kept.length} ${name} rows with a missing parent row`);
  };
  const set = (name: string, key: string) => new Set(tables[name]!.map((r) => String(r[key])));
  const kanji = set('kanji', 'literal');
  const component = set('component', 'slug');
  const word = new Set(tables.word!.map((r) => Number(r.entSeq)));
  const radical = new Set(tables.radical!.map((r) => Number(r.number)));
  keep('kanji', (r) => radical.has(Number(r.radicalNumber)));
  keep('component', (r) => r.radicalNumber === null || radical.has(Number(r.radicalNumber)));
  keep(
    'kanji_component',
    (r) => kanji.has(String(r.kanjiLiteral)) && component.has(String(r.componentSlug)),
  );
  keep('reading', (r) => kanji.has(String(r.kanjiLiteral)));
  const reading = set('reading', 'id');
  keep(
    'word_kanji',
    (r) =>
      word.has(Number(r.wordEntSeq)) &&
      kanji.has(String(r.kanjiLiteral)) &&
      (r.readingId === null || reading.has(String(r.readingId))),
  );
  return { lines, dropped };
}

export async function buildRelease(io: ReleaseIo, opts: BuildOptions = {}): Promise<BuildResult> {
  const semver = opts.semver ?? RELEASE_SEMVER;
  const stage = (s: Stage) => opts.onStage?.(s);
  const report: string[] = [];

  stage('sources');
  const sources = await io.checkSources();
  stage('kanjidic');
  const kanjidic = await io.kanjidic();
  stage('kradfile');
  const krad = await io.kradfile();
  stage('kanjivg');
  const kvg = await io.kanjivg();
  stage('jmdict');
  const jmdict = await io.jmdict();
  stage('tatoeba');
  const tatoeba = await io.tatoeba(jmdict.words);
  stage('alignment');
  const alignment = await io.alignment({
    words: jmdict.words,
    kanji: kanjidic.kanji,
    readings: kanjidic.readings,
  });

  stage('enrichment');
  const enriched = importEnrichment({
    readings: kanjidic.readings,
    rows: alignment.rows,
    words: jmdict.words,
  });
  report.push(
    `enrichment: ${enriched.readings.length} readings, core readings missing for ${enriched.report.missingCore.length} kanji, ${enriched.report.tieBreaks.length} tie-breaks`,
  );

  stage('relations-tags');
  const radicals = kangxiRadicals();
  const joyo = kanjidic.kanji.filter((k) => k.isJoyo);
  const kanjiLiterals = new Set(kanjidic.kanji.map((k) => k.literal));
  // A component is the kanji of the same glyph when KANJIDIC2 has one (the phonetic series head).
  const components = kvg.components.map((comp) => ({
    ...comp,
    kanjiLiteral: kanjiLiterals.has(comp.glyph) && comp.kanjiVgId === null ? comp.glyph : null,
    strokes: null,
  }));
  const relations = importRelations({
    kanji: kanjidic.kanji,
    teachSet: joyo.map((k) => k.literal),
    components,
    kanjiComponents: kvg.kanjiComponents,
    readings: enriched.readings,
    curatedVisual: await io.curatedVisual(),
  });
  report.push(...relationSummaryLines(relations));
  const tags = importTags({
    kanji: kanjidic.kanji,
    radicals: radicals.map((r) => ({ number: Number(r.number), literal: String(r.literal) })),
    kanjiComponents: kvg.kanjiComponents,
    readings: enriched.readings,
    wordKanji: alignment.rows,
  });
  report.push(...tagSummaryLines(tags));

  stage('keywords');
  const draftText = await io.keywordDrafts();
  const keywords = keywordRows(
    kanjidic.kanji as unknown as Row[],
    draftText === null ? [] : parseDrafts(draftText),
  );
  report.push(
    `keywords: ${keywords.rows.length} (drafts ${keywords.drafted}, reviewed ${keywords.reviewed}, placeholders from KANJIDIC2 ${keywords.placeholders}); draft entries for unknown kanji: ${keywords.unknownKanji}`,
  );

  stage('overrides');
  const overridden = applyOverrides(
    {
      kanji: kanjidic.kanji as unknown as Row[],
      readings: enriched.readings as unknown as Row[],
      kradfile: krad.kanji as unknown as Row[],
    },
    await io.overrides(),
  );
  // The summary keeps the count line only; the manifest lists every override (W04-5 AC 2, 3).
  report.push(...overrideSummaryLines(overridden.applied).slice(0, 1));

  const raw: Record<string, Row[]> = {
    radical: radicals,
    kanji: [...overridden.tables.kanji!],
    component: components as unknown as Row[],
    kanji_component: kvg.kanjiComponents as unknown as Row[],
    reading: [...overridden.tables.readings!],
    word: jmdict.words as unknown as Row[],
    word_kanji: alignment.rows as unknown as Row[],
    sentence: tatoeba.sentences as unknown as Row[],
    relation: relations.rows as unknown as Row[],
    feature_tag: tags.rows as unknown as Row[],
    item_keyword: keywords.rows,
  };
  assertProvenance(raw);
  const tables: Record<string, Row[]> = {};
  for (const spec of RELEASE_TABLES) tables[spec.name] = canonicalRows(spec, raw[spec.name] ?? []);
  const dangling = dropDangling(tables);
  report.push(...dangling.lines);

  const release: Release = {
    manifest: {
      semver,
      engines: { ...ENGINE_VERSIONS },
      sources,
      overrides: overridden.applied
        .map(({ id, file, author, table }) => ({ id, file, author, table }))
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    },
    tables,
  };
  stage('validate');
  const outcome = await (opts.validate ?? (() => ({ lines: [] })))(release, {
    dropped: dangling.dropped,
    kanjivgDecomposed: new Set(kvg.kanjiComponents.map((r) => r.kanjiLiteral)),
  });
  report.push(...outcome.lines);
  return { release, reportLines: report };
}
