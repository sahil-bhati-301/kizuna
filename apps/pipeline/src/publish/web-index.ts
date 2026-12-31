/**
 * The browser's index (W10-4 AC 1): the school kanji with the names of their two files, and the
 * credits that must travel with the data (AC 6). Small enough to load on a phone; the full
 * manifest is for the upload. Pure. The browser's side: apps/web/src/shared/content.
 */
import type { Row } from '../release/tables.ts';
import { buildAttribution, strokeNotice } from './attribution.ts';

export const WEB_INDEX_PATH = 'web-index.json';
/** Raise it when the shape changes; the browser refuses a format it does not know. */
export const WEB_INDEX_FORMAT = 1;

export interface WebIndexEntry {
  readonly detail: string;
  /** Null when KanjiVG has no drawing of the kanji. */
  readonly strokes: string | null;
}

export interface WebIndexCredit {
  readonly name: string;
  readonly license: string;
  readonly licenseUrl: string | null;
  readonly url: string | null;
  readonly attribution: string;
}

export interface WebIndex {
  readonly format: typeof WEB_INDEX_FORMAT;
  readonly semver: string;
  readonly kanji: Readonly<Record<string, WebIndexEntry>>;
  readonly credits: readonly WebIndexCredit[];
}

/** The tables a kanji's file draws on; sentences, for example, are not in it. */
const KANJI_FILE_TABLES = ['kanji', 'reading', 'kanji_component', 'word', 'word_kanji'] as const;

export function buildWebIndex(
  semver: string,
  tables: Readonly<Record<string, readonly Row[]>>,
  kanjiFiles: Readonly<Record<string, string>>,
  strokeFile: (literal: string) => string | null,
): WebIndex {
  const kanji: Record<string, WebIndexEntry> = {};
  for (const row of tables.kanji ?? []) {
    if (row.isJoyo !== true) continue;
    const literal = String(row.literal);
    kanji[literal] = { detail: kanjiFiles[literal]!, strokes: strokeFile(literal) };
  }
  const used = Object.fromEntries(KANJI_FILE_TABLES.map((name) => [name, tables[name] ?? []]));
  const credits = new Map<string, WebIndexCredit>();
  if (Object.values(kanji).some((k) => k.strokes !== null)) credits.set('kanjivg', strokeNotice());
  for (const s of buildAttribution(semver, used).sources) {
    // Our own rows need no notice; one entry per source, also when it has several versions.
    if (s.source.startsWith('kizuna') || credits.has(s.source)) continue;
    const { name, license, licenseUrl, url, attribution } = s;
    credits.set(s.source, { name, license, licenseUrl, url, attribution });
  }
  return { format: WEB_INDEX_FORMAT, semver, kanji, credits: [...credits.values()] };
}

/** The paths a browser can ask for; the index comes last, so that it never names a missing file. */
export function webFilePaths(index: WebIndex): string[] {
  const files = Object.values(index.kanji).flatMap(({ detail, strokes }) =>
    strokes === null ? [detail] : [detail, strokes],
  );
  return [...files, WEB_INDEX_PATH];
}
