/**
 * Release diff (W03-4 AC 4, Q3 a): a fingerprint per release (natural key -> sha256 of the
 * canonical row, plus the meaning fields of readings and alignments) and the diff of two
 * fingerprints, with meaning changes listed by item (pipeline.md §3.3 "Changes in meaning").
 * Pure: hashing is a deterministic function of the rows.
 */
import { createHash } from 'node:crypto';
import { compareCodePoints } from '../enrich/index.ts';

export type Row = Readonly<Record<string, unknown>>;

/** Release tables in insert order (as `RELEASE_TABLES` in release/tables.ts). */
export const DIFF_TABLES = [
  'radical',
  'kanji',
  'component',
  'kanji_component',
  'reading',
  'word',
  'word_kanji',
  'sentence',
  'relation',
  'feature_tag',
  'item_keyword',
] as const;

/** Natural key fields per table; `rowKey` joins their values with '|'. */
export const KEY_FIELDS: Readonly<Record<string, readonly string[]>> = {
  radical: ['number'],
  kanji: ['literal'],
  component: ['slug'],
  kanji_component: ['kanjiLiteral', 'ord'],
  reading: ['id'],
  word: ['entSeq'],
  word_kanji: ['wordEntSeq', 'position'],
  sentence: ['id'],
  relation: ['fromType', 'fromId', 'toType', 'toId', 'kind'],
  feature_tag: ['itemType', 'itemId', 'tag'],
  item_keyword: ['itemType', 'itemId'],
};

export function rowKey(table: string, row: Row): string {
  const fields = KEY_FIELDS[table];
  if (!fields) throw new Error(`no natural key for table ${table}`);
  return fields.map((f) => String(row[f])).join('|');
}

const INTEGER = /^\d+$/;

/**
 * Orders row keys part by part ('|'-separated): integer parts before text parts, integers by
 * value (then by text, so "01" and "1" stay distinct), text by code point. A total order.
 */
export function compareKeys(a: string, b: string): number {
  const x = a.split('|');
  const y = b.split('|');
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const p = x[i]!;
    const q = y[i]!;
    const pn = INTEGER.test(p);
    const qn = INTEGER.test(q);
    let d: number;
    if (pn && qn) d = Number(p) - Number(q) || compareCodePoints(p, q);
    else if (pn !== qn) d = pn ? -1 : 1;
    else d = compareCodePoints(p, q);
    if (d !== 0) return d;
  }
  return x.length - y.length;
}

/** The meaning fields of a reading (pipeline.md "Changes in meaning"). */
export interface ReadingMeaning {
  readonly kanji: string;
  readonly kind: string;
  readonly isCore: boolean;
  readonly isPrimaryOfKind: boolean;
}
/** The meaning fields of a word_kanji row. */
export interface AlignmentMeaning {
  readonly readingId: string | null;
  readonly phenomenon: string;
}

export interface Fingerprint {
  readonly semver: string | null;
  /** Q5: per-rule failure counts of the release; null = none recorded (empty baseline). */
  readonly ruleCounts: Readonly<Record<string, number>> | null;
  /** Table -> rowKey -> first 16 hex chars of the sha256 of JSON.stringify(row) (Q9 b). */
  readonly tables: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** Reading ID -> meaning fields. */
  readonly readings: Readonly<Record<string, ReadingMeaning>>;
  /** word_kanji rowKey (wordEntSeq|position) -> meaning fields. */
  readonly alignments: Readonly<Record<string, AlignmentMeaning>>;
}

export const EMPTY_FINGERPRINT: Fingerprint = Object.freeze({
  semver: null,
  ruleCounts: null,
  tables: Object.freeze({}),
  readings: Object.freeze({}),
  alignments: Object.freeze({}),
});

export class DuplicateKeyError extends Error {
  constructor(table: string, key: string) {
    super(`${table}: natural key ${key} appears twice`);
    this.name = 'DuplicateKeyError';
  }
}

export interface FingerprintInput {
  readonly manifest: { readonly semver: string };
  readonly tables: Readonly<Record<string, readonly Row[]>>;
}

/** Q9 b: hex characters of the row sha256 kept per row (a 64-bit prefix). */
export const HASH_HEX_CHARS = 16;

const rowHash = (text: string): string =>
  createHash('sha256').update(text).digest('hex').slice(0, HASH_HEX_CHARS);

export function fingerprint(
  release: FingerprintInput,
  ruleCounts?: Readonly<Record<string, number>>,
): Fingerprint {
  const tables: Record<string, Record<string, string>> = {};
  for (const table of DIFF_TABLES) {
    const rows = release.tables[table] ?? [];
    const keyed = rows.map((row) => [rowKey(table, row), rowHash(JSON.stringify(row))] as const);
    keyed.sort((a, b) => compareKeys(a[0], b[0]));
    const map: Record<string, string> = {};
    for (const [key, hash] of keyed) {
      if (Object.hasOwn(map, key)) throw new DuplicateKeyError(table, key);
      map[key] = hash;
    }
    tables[table] = map;
  }
  const readings: Record<string, ReadingMeaning> = {};
  for (const r of release.tables.reading ?? [])
    readings[String(r.id)] = {
      kanji: String(r.kanjiLiteral),
      kind: String(r.kind),
      isCore: r.isCore === true,
      isPrimaryOfKind: r.isPrimaryOfKind === true,
    };
  const alignments: Record<string, AlignmentMeaning> = {};
  for (const r of release.tables.word_kanji ?? [])
    alignments[rowKey('word_kanji', r)] = {
      readingId: r.readingId === null || r.readingId === undefined ? null : String(r.readingId),
      phenomenon: String(r.phenomenon),
    };
  return {
    semver: release.manifest.semver,
    ruleCounts: ruleCounts ? { ...ruleCounts } : null,
    tables,
    readings,
    alignments,
  };
}

export interface TableDiff {
  readonly table: string;
  readonly added: number;
  readonly removed: number;
  readonly changed: number;
  /** Rows whose key is in both releases, changed or not. */
  readonly kept: number;
}

export type MeaningChange =
  | {
      readonly type: 'primary-changed';
      readonly kanji: string;
      readonly kind: string;
      readonly from: string | null;
      readonly to: string | null;
    }
  | { readonly type: 'core-lost'; readonly readingId: string }
  | { readonly type: 'alignment-changed'; readonly entSeq: number; readonly positions: number[] };

export interface ReleaseDiff {
  readonly from: string | null;
  readonly to: string;
  readonly tables: TableDiff[];
  readonly meaningChanges: MeaningChange[];
}

function tableDiff(
  table: string,
  prev: Readonly<Record<string, string>>,
  next: Readonly<Record<string, string>>,
): TableDiff {
  let added = 0;
  let changed = 0;
  let kept = 0;
  for (const [key, hash] of Object.entries(next)) {
    if (!Object.hasOwn(prev, key)) added += 1;
    else {
      kept += 1;
      if (prev[key] !== hash) changed += 1;
    }
  }
  return { table, added, removed: Object.keys(prev).length - kept, changed, kept };
}

const KIND_ORDER: Readonly<Record<string, number>> = { on: 0, kun: 1, nanori: 2 };
const kindRank = (k: string): number => KIND_ORDER[k] ?? 3;

/** Kanji -> kind -> the primary reading ID (lowest by code point if, unexpectedly, several). */
function primaries(fp: Fingerprint): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  for (const [id, r] of Object.entries(fp.readings)) {
    if (!r.isPrimaryOfKind) continue;
    let kinds = out.get(r.kanji);
    if (!kinds) out.set(r.kanji, (kinds = new Map()));
    const have = kinds.get(r.kind);
    if (have === undefined || compareCodePoints(id, have) < 0) kinds.set(r.kind, id);
  }
  return out;
}

function primaryChanges(prev: Fingerprint, next: Fingerprint): MeaningChange[] {
  const prevKanji = prev.tables.kanji ?? {};
  const nextKanji = next.tables.kanji ?? {};
  const a = primaries(prev);
  const b = primaries(next);
  const out: { kanji: string; kind: string; from: string | null; to: string | null }[] = [];
  const kanji = new Set([...a.keys(), ...b.keys()]);
  for (const k of kanji) {
    if (!Object.hasOwn(prevKanji, k) || !Object.hasOwn(nextKanji, k)) continue;
    const kinds = new Set([...(a.get(k)?.keys() ?? []), ...(b.get(k)?.keys() ?? [])]);
    for (const kind of kinds) {
      const from = a.get(k)?.get(kind) ?? null;
      const to = b.get(k)?.get(kind) ?? null;
      if (from !== to) out.push({ kanji: k, kind, from, to });
    }
  }
  out.sort((x, y) => compareCodePoints(x.kanji, y.kanji) || kindRank(x.kind) - kindRank(y.kind));
  return out.map((c) => ({ type: 'primary-changed', ...c }));
}

/** A reading that was core and is no longer: kept but not core, or removed for any reason (Q12). */
function coreLost(prev: Fingerprint, next: Fingerprint): MeaningChange[] {
  const ids: string[] = [];
  for (const [id, r] of Object.entries(prev.readings)) {
    if (!r.isCore) continue;
    const now = next.readings[id];
    if (now === undefined || !now.isCore) ids.push(id);
  }
  ids.sort(compareCodePoints);
  return ids.map((readingId) => ({ type: 'core-lost', readingId }));
}

/**
 * Readings both releases hold that were not core and now are (W04-5 AC 5: owner overrides), sorted
 * by ID. Not a meaning change (gaining is_core does not affect traces), so it is listed apart.
 */
export function coreGained(prev: Fingerprint, next: Fingerprint): string[] {
  const ids: string[] = [];
  for (const [id, r] of Object.entries(next.readings)) {
    const before = prev.readings[id];
    if (r.isCore && before !== undefined && !before.isCore) ids.push(id);
  }
  return ids.sort(compareCodePoints);
}

function alignmentChanges(prev: Fingerprint, next: Fingerprint): MeaningChange[] {
  const prevWords = prev.tables.word ?? {};
  const nextWords = next.tables.word ?? {};
  const byWord = new Map<number, Set<number>>();
  const mark = (key: string) => {
    const [entSeq, position] = key.split('|').map(Number) as [number, number];
    if (!Object.hasOwn(prevWords, String(entSeq)) || !Object.hasOwn(nextWords, String(entSeq)))
      return;
    let positions = byWord.get(entSeq);
    if (!positions) byWord.set(entSeq, (positions = new Set()));
    positions.add(position);
  };
  for (const [key, a] of Object.entries(prev.alignments)) {
    const b = next.alignments[key];
    if (b === undefined || a.readingId !== b.readingId || a.phenomenon !== b.phenomenon) mark(key);
  }
  for (const key of Object.keys(next.alignments))
    if (!Object.hasOwn(prev.alignments, key)) mark(key);
  return [...byWord.entries()]
    .sort((x, y) => x[0] - y[0])
    .map(([entSeq, positions]) => ({
      type: 'alignment-changed',
      entSeq,
      positions: [...positions].sort((x, y) => x - y),
    }));
}

export function diffReleases(prev: Fingerprint, next: Fingerprint): ReleaseDiff {
  return {
    from: prev.semver,
    to: next.semver ?? '',
    tables: DIFF_TABLES.map((t) => tableDiff(t, prev.tables[t] ?? {}, next.tables[t] ?? {})),
    meaningChanges: [
      ...primaryChanges(prev, next),
      ...coreLost(prev, next),
      ...alignmentChanges(prev, next),
    ],
  };
}
