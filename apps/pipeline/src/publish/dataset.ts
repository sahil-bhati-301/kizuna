/**
 * The share-alike dataset (W03-7 AC 4): the dictionary-derived layer only. Original content
 * (keywords, mnemonics, tags, relations) is never in it (pipeline.md obligations and policy).
 */
import type { Row } from '../release/tables.ts';
import type { TarEntry } from './tar.ts';
import { tarGz } from './tar.ts';

/** Tables built from dictionary sources. Everything else is original content or ours to license. */
export const DATASET_TABLES: readonly string[] = [
  'radical',
  'kanji',
  'component',
  'kanji_component',
  'reading',
  'word',
  'word_kanji',
  'sentence',
];

/** Rows of the dataset tables, minus any row of our own source (defence in depth). */
export function datasetTables(
  tables: Readonly<Record<string, readonly Row[]>>,
): Record<string, readonly Row[]> {
  const out: Record<string, readonly Row[]> = {};
  for (const name of DATASET_TABLES)
    out[name] = (tables[name] ?? []).filter((r) => !/^kizuna/.test(String(r.source)));
  return out;
}

export function licenseText(semver: string): string {
  return `Kizuna dictionary-derived dataset, release ${semver}

This dataset is licensed under the Creative Commons Attribution-ShareAlike 4.0
International licence (CC BY-SA 4.0): https://creativecommons.org/licenses/by-sa/4.0/
Full legal text: https://creativecommons.org/licenses/by-sa/4.0/legalcode

You may share and adapt it, with attribution, if you license your contribution under the same
terms. Attribution for every source, with versions and row counts, is in attribution.json.

Third-party notices

- KANJIDIC2, JMdict, KRADFILE (EDRDG) and JmdictFurigana: CC BY-SA 4.0. These files are the
  property of the Electronic Dictionary Research and Development Group and are used in conformance
  with the Group's licence: https://www.edrdg.org/edrdg/licence.html
- KanjiVG stroke data (copyright (C) 2009-2013 Ulrich Apel, http://kanjivg.tagaini.net) is licensed
  under CC BY-SA 3.0: https://creativecommons.org/licenses/by-sa/3.0/ . Rows derived from it
  (components and their structure) remain under that licence.
- Tatoeba sentences and translations are licensed under CC BY 2.0 FR
  (https://creativecommons.org/licenses/by/2.0/fr/), some under CC0. Each sentence row carries
  attributionUrl, the link to its page and its author.
- The Kangxi radical list is from the Unicode Character Database, under the Unicode License v3
  (https://www.unicode.org/license.txt).

Original Kizuna content (keywords, mnemonics, tags, relations) is not part of this dataset.
`;
}

/** One JSON object per line, rows in release order. */
export function tableLines(rows: readonly Row[]): string {
  return rows.map((r) => `${JSON.stringify(r)}\n`).join('');
}

export function datasetEntries(
  semver: string,
  tables: Readonly<Record<string, readonly Row[]>>,
  attributionJson: string,
): TarEntry[] {
  const root = `kizuna-dataset-${semver}`;
  const text = (s: string) => Buffer.from(s, 'utf8');
  const entries: TarEntry[] = [
    { path: `${root}/LICENSE`, bytes: text(licenseText(semver)) },
    { path: `${root}/attribution.json`, bytes: text(attributionJson) },
  ];
  for (const [name, rows] of Object.entries(datasetTables(tables)))
    entries.push({ path: `${root}/data/${name}.jsonl`, bytes: text(tableLines(rows)) });
  return entries;
}

export function datasetTarGz(
  semver: string,
  tables: Readonly<Record<string, readonly Row[]>>,
  attributionJson: string,
): Buffer {
  return tarGz(datasetEntries(semver, tables, attributionJson));
}
