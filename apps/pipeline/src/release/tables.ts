/**
 * The release tables (W03-5): one spec drives the canonical release.json rows and the DB load.
 * `key` is the camelCase row field, `col` the column in the `content` schema, `pg` the type used
 * to unpack the JSON in the load. A column with `db: false` stays in release.json only.
 */
import { compareCodePoints } from '../domain/enrich/index.ts';

export type Row = Readonly<Record<string, unknown>>;

export interface Column {
  readonly key: string;
  readonly col: string;
  readonly pg: string;
  /** Used when the row has no value (rows added by overrides). */
  readonly def?: unknown;
  readonly db?: boolean;
}

export interface TableSpec {
  /** Name in release.json, the summary and the content schema. */
  readonly name: string;
  readonly columns: readonly Column[];
  readonly sort: (a: Row, b: Row) => number;
}

const c = (key: string, pg: string, def?: unknown, col?: string): Column => ({
  key,
  col: col ?? key.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`),
  pg,
  ...(def === undefined ? {} : { def }),
});
const PROVENANCE = [c('source', 'text'), c('sourceVersion', 'text'), c('license', 'text')];

const str = (r: Row, k: string): string => String(r[k]);
const num = (r: Row, k: string): number => Number(r[k]);
const cp = (r: Row, k: string): number => str(r, k).codePointAt(0)!;
const KIND_ORDER: Readonly<Record<string, number>> = { on: 0, kun: 1, nanori: 2 };

/** Tables in insert order (parents first); the load deletes in reverse. */
export const RELEASE_TABLES: readonly TableSpec[] = [
  {
    name: 'radical',
    columns: [
      c('number', 'smallint'),
      c('literal', 'text'),
      c('variantForms', 'text[]', []),
      c('strokes', 'smallint'),
      ...PROVENANCE,
    ],
    sort: (a, b) => num(a, 'number') - num(b, 'number'),
  },
  {
    name: 'kanji',
    columns: [
      c('literal', 'text'),
      c('codepoint', 'integer'),
      c('strokes', 'smallint'),
      c('radicalNumber', 'smallint'),
      c('grade', 'smallint'),
      c('jlptApprox', 'smallint'),
      c('freqRank', 'integer'),
      c('isJoyo', 'boolean', false),
      c('meanings', 'jsonb', []),
      ...PROVENANCE,
    ],
    sort: (a, b) => num(a, 'codepoint') - num(b, 'codepoint'),
  },
  {
    name: 'component',
    columns: [
      c('slug', 'text'),
      c('glyph', 'text'),
      c('kanjiVgId', 'text', undefined, 'kanjivg_id'),
      c('kanjiLiteral', 'text'),
      c('radicalNumber', 'smallint'),
      c('strokes', 'smallint'),
      ...PROVENANCE,
    ],
    sort: (a, b) => compareCodePoints(str(a, 'slug'), str(b, 'slug')),
  },
  {
    name: 'kanji_component',
    columns: [
      c('kanjiLiteral', 'text'),
      c('componentSlug', 'text'),
      c('position', 'text'),
      c('role', 'text'),
      c('depth', 'smallint'),
      c('ord', 'smallint'),
      ...PROVENANCE,
    ],
    sort: (a, b) => cp(a, 'kanjiLiteral') - cp(b, 'kanjiLiteral') || num(a, 'ord') - num(b, 'ord'),
  },
  {
    name: 'reading',
    columns: [
      c('id', 'text'),
      c('kanjiLiteral', 'text'),
      c('kind', 'text'),
      c('kana', 'text'),
      c('okurigana', 'text'),
      c('isJoyo', 'boolean', false),
      c('isCore', 'boolean', false),
      c('isPrimaryOfKind', 'boolean', false),
      c('usageWeight', 'real', 0),
      ...PROVENANCE,
    ],
    sort: (a, b) =>
      cp(a, 'kanjiLiteral') - cp(b, 'kanjiLiteral') ||
      (KIND_ORDER[str(a, 'kind')] ?? 3) - (KIND_ORDER[str(b, 'kind')] ?? 3) ||
      compareCodePoints(str(a, 'id'), str(b, 'id')),
  },
  {
    name: 'word',
    columns: [
      c('entSeq', 'integer'),
      c('headword', 'text'),
      c('kana', 'text'),
      c('altForms', 'jsonb', []),
      c('senses', 'jsonb', []),
      c('freqRank', 'integer'),
      c('isCommon', 'boolean', false),
      c('jlptApprox', 'smallint'),
      ...PROVENANCE,
    ],
    sort: (a, b) => num(a, 'entSeq') - num(b, 'entSeq'),
  },
  {
    name: 'word_kanji',
    columns: [
      c('wordEntSeq', 'integer'),
      c('position', 'smallint'),
      c('kanjiLiteral', 'text'),
      c('readingId', 'text'),
      c('surfaceKana', 'text'),
      c('phenomenon', 'text'),
      ...PROVENANCE,
    ],
    sort: (a, b) =>
      num(a, 'wordEntSeq') - num(b, 'wordEntSeq') || num(a, 'position') - num(b, 'position'),
  },
  {
    name: 'sentence',
    columns: [
      c('id', 'text'),
      c('japanese', 'text'),
      c('translations', 'jsonb', []),
      c('wordIds', 'integer[]', []),
      c('quality', 'real'),
      { ...c('attributionUrl', 'text'), db: false },
      ...PROVENANCE,
    ],
    sort: (a, b) => num(a, 'id') - num(b, 'id'),
  },
  {
    name: 'relation',
    columns: [
      c('fromType', 'text'),
      c('fromId', 'text'),
      c('toType', 'text'),
      c('toId', 'text'),
      c('kind', 'text'),
      c('weight', 'real'),
      c('directed', 'boolean', false),
      c('origin', 'text'),
      c('evidence', 'jsonb'),
      ...PROVENANCE,
    ],
    sort: (a, b) =>
      compareCodePoints(str(a, 'fromId'), str(b, 'fromId')) ||
      compareCodePoints(str(a, 'toId'), str(b, 'toId')) ||
      compareCodePoints(str(a, 'kind'), str(b, 'kind')) ||
      compareCodePoints(
        str(a, 'fromType') + str(a, 'toType'),
        str(b, 'fromType') + str(b, 'toType'),
      ),
  },
  {
    name: 'feature_tag',
    columns: [c('itemType', 'text'), c('itemId', 'text'), c('tag', 'text'), ...PROVENANCE],
    sort: (a, b) =>
      compareCodePoints(str(a, 'itemType'), str(b, 'itemType')) ||
      compareCodePoints(str(a, 'itemId'), str(b, 'itemId')) ||
      compareCodePoints(str(a, 'tag'), str(b, 'tag')),
  },
  {
    name: 'item_keyword',
    columns: [c('itemType', 'text'), c('itemId', 'text'), c('keyword', 'text'), ...PROVENANCE],
    sort: (a, b) =>
      compareCodePoints(str(a, 'itemType'), str(b, 'itemType')) ||
      compareCodePoints(str(a, 'itemId'), str(b, 'itemId')),
  },
];

/** Projects a row onto the table's columns in spec order, filling defaults; sorted by the caller. */
export function projectRow(spec: TableSpec, row: Row): Row {
  const out: Record<string, unknown> = {};
  for (const col of spec.columns) out[col.key] = row[col.key] ?? col.def ?? null;
  return out;
}

export function canonicalRows(spec: TableSpec, rows: readonly Row[]): Row[] {
  return rows.map((r) => projectRow(spec, r)).sort(spec.sort);
}
