/**
 * Attribution manifest (W03-7 AC 3): generated from row provenance, never written by hand. Per
 * source: version, licence, licence URL, attribution text and row counts per table.
 */
import type { Row } from '../release/tables.ts';

interface SourceInfo {
  readonly name: string;
  readonly url: string;
  readonly text: string;
}

/** Credit lines per `source` value in the rows. A source missing here stops the publish. */
const SOURCES: Readonly<Record<string, SourceInfo>> = {
  kanjidic2: {
    name: 'KANJIDIC2',
    url: 'https://www.edrdg.org/wiki/index.php/KANJIDIC_Project',
    text: "KANJIDIC2 is the property of the Electronic Dictionary Research and Development Group (EDRDG) and is used in conformance with the Group's licence.",
  },
  jmdict: {
    name: 'JMdict',
    url: 'https://www.edrdg.org/wiki/index.php/JMdict-EDICT_Dictionary_Project',
    text: "JMdict is the property of the Electronic Dictionary Research and Development Group (EDRDG) and is used in conformance with the Group's licence.",
  },
  kradfile: {
    name: 'KRADFILE',
    url: 'https://www.edrdg.org/krad/kradinf.html',
    text: "KRADFILE is the property of the Electronic Dictionary Research and Development Group (EDRDG) and is used in conformance with the Group's licence.",
  },
  kanjivg: {
    name: 'KanjiVG',
    url: 'http://kanjivg.tagaini.net',
    text: 'KanjiVG, copyright (C) 2009-2013 Ulrich Apel, distributed under Creative Commons Attribution-Share Alike 3.0.',
  },
  'jmdict-furigana': {
    name: 'JmdictFurigana',
    url: 'https://github.com/Doublevil/JmdictFurigana',
    text: 'JmdictFurigana by Doublevil, derived from JMdict (EDRDG) and shared under the same licence.',
  },
  tatoeba: {
    name: 'Tatoeba',
    url: 'https://tatoeba.org',
    text: 'Sentences and translations from the Tatoeba Project, contributed by its users; each sentence carries a link to its page for the author (some sentences are CC0).',
  },
  'unicode-kangxi-radicals': {
    name: 'Unicode Kangxi Radicals block',
    url: 'https://www.unicode.org/license.txt',
    text: 'Unicode data files and software are used under the Unicode License v3.',
  },
};

const LICENCE_URLS: readonly (readonly [RegExp, string])[] = [
  [/CC BY-SA 4\.0/, 'https://creativecommons.org/licenses/by-sa/4.0/'],
  [/CC BY-SA 3\.0/, 'https://creativecommons.org/licenses/by-sa/3.0/'],
  [/CC BY 2\.0 FR/, 'https://creativecommons.org/licenses/by/2.0/fr/'],
  [/Unicode License/, 'https://www.unicode.org/license.txt'],
];

export function licenceUrl(licence: string): string | null {
  return LICENCE_URLS.find(([re]) => re.test(licence))?.[1] ?? null;
}

/** The notice for KanjiVG's drawings, which are files, not rows (svg.ts states the same licence). */
export function strokeNotice() {
  const { name, url, text } = SOURCES.kanjivg!;
  const license = 'CC BY-SA 3.0';
  return { name, license, licenseUrl: licenceUrl(license), url, attribution: text };
}

export interface SourceAttribution {
  readonly source: string;
  readonly name: string;
  readonly version: string;
  readonly license: string;
  readonly licenseUrl: string | null;
  readonly url: string | null;
  readonly attribution: string;
  readonly rows: Readonly<Record<string, number>>;
  readonly totalRows: number;
  /** Files exported from the source (stroke SVGs for KanjiVG). */
  readonly files: number;
}

export interface AttributionManifest {
  readonly semver: string;
  readonly sources: readonly SourceAttribution[];
}

const OWN_SOURCE = /^kizuna/;
const OWN_TEXT =
  'Original Kizuna content (keywords, tags, relations, overrides); licensing is decided separately from the dictionary-derived layer.';

const str = (v: unknown): string => String(v);
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function buildAttribution(
  semver: string,
  tables: Readonly<Record<string, readonly Row[]>>,
  exportedFiles: Readonly<Record<string, number>> = {},
): AttributionManifest {
  const groups = new Map<
    string,
    { source: string; version: string; license: string; rows: Map<string, number> }
  >();
  for (const name of Object.keys(tables).sort(cmp)) {
    for (const row of tables[name] ?? []) {
      const source = str(row.source);
      const version = str(row.sourceVersion);
      const license = str(row.license);
      if (!source || !version || !license || source === 'null')
        throw new Error(`a ${name} row has no provenance`);
      const key = `${source}\0${version}\0${license}`;
      let g = groups.get(key);
      if (!g) groups.set(key, (g = { source, version, license, rows: new Map() }));
      g.rows.set(name, (g.rows.get(name) ?? 0) + 1);
    }
  }
  const sources = [...groups.values()]
    .sort(
      (a, b) => cmp(a.source, b.source) || cmp(a.version, b.version) || cmp(a.license, b.license),
    )
    .map((g): SourceAttribution => {
      const info = SOURCES[g.source];
      if (!info && !OWN_SOURCE.test(g.source))
        throw new Error(
          `no attribution text for source "${g.source}"; add it to publish/attribution.ts`,
        );
      const rows = Object.fromEntries([...g.rows].sort(([a], [b]) => cmp(a, b)));
      return {
        source: g.source,
        name: info?.name ?? g.source,
        version: g.version,
        license: g.license,
        licenseUrl: licenceUrl(g.license),
        url: info?.url ?? null,
        attribution: info?.text ?? OWN_TEXT,
        rows,
        totalRows: Object.values(rows).reduce((a, b) => a + b, 0),
        files: exportedFiles[g.source] ?? 0,
      };
    });
  return { semver, sources };
}
