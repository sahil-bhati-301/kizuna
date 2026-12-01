/**
 * W03-4 AC 4: release diff against the previous release's fingerprint (Q3 a), with meaning
 * changes listed by item (pipeline.md §3.3 "Changes in meaning, not just in ID").
 *
 * Assumed API of `./index.ts` (implementer, match this):
 *   type Row = Readonly<Record<string, unknown>>;
 *   function rowKey(table: string, row: Row): string;   // natural key fields joined by '|':
 *     radical number; kanji literal; component slug; kanji_component kanjiLiteral|ord;
 *     reading id; word entSeq; word_kanji wordEntSeq|position; sentence id;
 *     relation fromType|fromId|toType|toId|kind; feature_tag itemType|itemId|tag;
 *     item_keyword itemType|itemId
 *   interface Fingerprint {
 *     semver: string | null;
 *     ruleCounts: Record<KanjiRule, number> | null;   // Q5: per-rule failure counts; null = none
 *     tables: Record<string, Record<string, string>>;  // table -> rowKey -> first 16 hex chars
 *       // (64-bit prefix, Q9 b) of the sha256 hex of JSON.stringify(row)
 *     ...meaning fields for readings and alignments (shape is the implementer's)
 *   }
 *   const EMPTY_FINGERPRINT: Fingerprint;   // semver null, ruleCounts null, no rows (0.1.0 baseline)
 *   function fingerprint(release: { manifest: { semver: string }; tables: Record<string, readonly Row[]> },
 *     ruleCounts?: Record<KanjiRule, number>): Fingerprint;   // ruleCounts null when omitted
 *   interface TableDiff { table: string; added: number; removed: number; changed: number; kept: number }
 *   type MeaningChange =
 *     | { type: 'primary-changed'; kanji: string; kind: string; from: string | null; to: string | null }
 *     | { type: 'core-lost'; readingId: string }
 *     | { type: 'alignment-changed'; entSeq: number; positions: number[] };
 *   interface ReleaseDiff { from: string | null; to: string; tables: TableDiff[]; meaningChanges: MeaningChange[] }
 *   function diffReleases(prev: Fingerprint, next: Fingerprint): ReleaseDiff;
 * `tables` lists all 11 release tables in RELEASE_TABLES order; `kept` = rows whose key is in
 * both releases (changed or not). Meaning changes are sorted by type in the order above, then
 * by item (code point order).
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { EMPTY_FINGERPRINT, diffReleases, fingerprint, rowKey } from './index.ts';

type Row = Readonly<Record<string, unknown>>;

const TABLES = [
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
];

const release = (semver: string, tables: Record<string, Row[]>) => ({
  manifest: { semver },
  tables: Object.fromEntries(TABLES.map((t) => [t, tables[t] ?? []])),
});
const kanji = (literal: string): Row => ({
  literal,
  codepoint: literal.codePointAt(0)!,
  isJoyo: true,
});
const reading = (id: string, isCore: boolean, isPrimaryOfKind: boolean): Row => {
  const [kanjiLiteral, kind, kana] = id.split(':') as [string, string, string];
  return { id, kanjiLiteral, kind, kana, isCore, isPrimaryOfKind };
};
const word = (entSeq: number, headword: string): Row => ({ entSeq, headword, isCommon: true });
const wk = (
  wordEntSeq: number,
  position: number,
  kanjiLiteral: string,
  readingId: string | null,
  phenomenon = 'regular',
): Row => ({ wordEntSeq, position, kanjiLiteral, readingId, phenomenon });

/** Release A (0.1.0) and B (0.2.0); every difference is listed in the tests below. */
const A = release('0.1.0', {
  kanji: [kanji('日'), kanji('本')],
  reading: [
    reading('日:on:にち', true, true),
    reading('日:on:じつ', true, false),
    reading('日:kun:ひ', true, true),
    reading('日:kun:か', true, false),
    reading('本:on:ほん', true, true),
  ],
  word: [word(1, '日本'), word(2, '日')],
  word_kanji: [
    wk(1, 0, '日', '日:on:にち'),
    wk(1, 1, '本', '本:on:ほん'),
    wk(2, 0, '日', '日:kun:ひ'),
  ],
});
const B = release('0.2.0', {
  kanji: [kanji('日'), kanji('本'), kanji('生')], // 生 added
  reading: [
    reading('日:on:にち', true, false), // primary on: にち -> じつ
    reading('日:on:じつ', true, true),
    reading('日:kun:ひ', true, true),
    reading('日:kun:か', false, false), // lost is_core
    reading('本:on:ほん', true, true),
  ],
  word: [word(1, '日本')], // word 2 removed
  word_kanji: [wk(1, 0, '日', '日:on:にち'), wk(1, 1, '本', null, 'irregular')], // 1|1 realigned, 2|0 removed
});

const counts = (d: ReturnType<typeof diffReleases>, table: string) =>
  d.tables.find((t) => t.table === table)!;

describe('row keys', () => {
  it('joins the natural key fields with |', () => {
    expect(rowKey('kanji', kanji('日'))).toBe('日');
    expect(rowKey('reading', reading('日:on:にち', true, true))).toBe('日:on:にち');
    expect(rowKey('word', word(1, '日本'))).toBe('1');
    expect(rowKey('word_kanji', wk(1, 1, '本', null))).toBe('1|1');
    expect(rowKey('kanji_component', { kanjiLiteral: '日', componentSlug: '日', ord: 2 })).toBe(
      '日|2',
    );
    expect(
      rowKey('relation', {
        fromType: 'kanji',
        fromId: '日',
        toType: 'kanji',
        toId: '本',
        kind: 'visual',
      }),
    ).toBe('kanji|日|kanji|本|visual');
    expect(rowKey('feature_tag', { itemType: 'word', itemId: '1', tag: 't' })).toBe('word|1|t');
    expect(rowKey('item_keyword', { itemType: 'kanji', itemId: '日', keyword: 'sun' })).toBe(
      'kanji|日',
    );
    expect(rowKey('radical', { number: 72, literal: '日' })).toBe('72');
    expect(rowKey('sentence', { id: '10' })).toBe('10');
    expect(rowKey('component', { slug: '日' })).toBe('日');
  });
});

describe('fingerprint (Q3 a)', () => {
  it('Q5: stores the per-rule failure counts; the empty baseline has none', () => {
    const ruleCounts = { keyword: 3, 'core-reading': 1, decomposition: 0, 'stroke-svg': 2 };
    expect(fingerprint(A, ruleCounts).ruleCounts).toEqual(ruleCounts);
    expect(fingerprint(A).ruleCounts).toBeNull();
    expect(EMPTY_FINGERPRINT.ruleCounts).toBeNull();
    expect(EMPTY_FINGERPRINT.semver).toBeNull();
  });

  it('Q5: rule counts do not affect the row diff', () => {
    const ruleCounts = { keyword: 3, 'core-reading': 1, decomposition: 0, 'stroke-svg': 2 };
    expect(diffReleases(fingerprint(A, ruleCounts), fingerprint(B))).toEqual(
      diffReleases(fingerprint(A), fingerprint(B)),
    );
  });

  it('Q9 b: maps each natural key to a 64-bit prefix (16 hex chars) of the row sha256', () => {
    const fp = fingerprint(A);
    const prefix = (row: Row) =>
      createHash('sha256').update(JSON.stringify(row)).digest('hex').slice(0, 16);
    expect(fp.semver).toBe('0.1.0');
    expect(fp.tables.kanji).toEqual({
      日: prefix(A.tables.kanji![0]!),
      本: prefix(A.tables.kanji![1]!),
    });
    for (const table of TABLES)
      for (const h of Object.values(fp.tables[table] ?? {})) expect(h).toMatch(/^[0-9a-f]{16}$/);
    expect(Object.keys(fp.tables.word_kanji!).sort()).toEqual(['1|0', '1|1', '2|0']);
  });
});

describe('counts per table (AC 4)', () => {
  const d = diffReleases(fingerprint(A), fingerprint(B));

  it('names both releases and lists every table in release order', () => {
    expect(d.from).toBe('0.1.0');
    expect(d.to).toBe('0.2.0');
    expect(d.tables.map((t) => t.table)).toEqual(TABLES);
  });

  it('counts added, removed, changed and kept rows (hand-computed)', () => {
    expect(counts(d, 'kanji')).toEqual({
      table: 'kanji',
      added: 1,
      removed: 0,
      changed: 0,
      kept: 2,
    });
    expect(counts(d, 'reading')).toEqual({
      table: 'reading',
      added: 0,
      removed: 0,
      changed: 3,
      kept: 5,
    });
    expect(counts(d, 'word')).toEqual({ table: 'word', added: 0, removed: 1, changed: 0, kept: 1 });
    expect(counts(d, 'word_kanji')).toEqual({
      table: 'word_kanji',
      added: 0,
      removed: 1,
      changed: 1,
      kept: 2,
    });
    expect(counts(d, 'sentence')).toEqual({
      table: 'sentence',
      added: 0,
      removed: 0,
      changed: 0,
      kept: 0,
    });
  });

  it('diffs 0.1.0 against the empty baseline: every row added', () => {
    const first = diffReleases(EMPTY_FINGERPRINT, fingerprint(A));
    expect(first.from).toBeNull();
    expect(first.to).toBe('0.1.0');
    expect(counts(first, 'reading')).toEqual({
      table: 'reading',
      added: 5,
      removed: 0,
      changed: 0,
      kept: 0,
    });
    expect(counts(first, 'word_kanji')).toEqual({
      table: 'word_kanji',
      added: 3,
      removed: 0,
      changed: 0,
      kept: 0,
    });
    expect(first.meaningChanges).toEqual([]);
  });
});

describe('meaning changes (AC 4, pipeline.md "Changes in meaning")', () => {
  it('lists each type by item, in order', () => {
    expect(diffReleases(fingerprint(A), fingerprint(B)).meaningChanges).toEqual([
      { type: 'primary-changed', kanji: '日', kind: 'on', from: '日:on:にち', to: '日:on:じつ' },
      { type: 'core-lost', readingId: '日:kun:か' },
      { type: 'alignment-changed', entSeq: 1, positions: [1] },
    ]);
  });

  it('primary-changed: a different reading is is_primary_of_kind for the same kanji and kind', () => {
    const a = release('1', {
      kanji: [kanji('生')],
      reading: [reading('生:on:せい', true, true), reading('生:on:しょう', true, false)],
    });
    const b = release('2', {
      kanji: [kanji('生')],
      reading: [reading('生:on:せい', true, false), reading('生:on:しょう', true, true)],
    });
    expect(diffReleases(fingerprint(a), fingerprint(b)).meaningChanges).toEqual([
      { type: 'primary-changed', kanji: '生', kind: 'on', from: '生:on:せい', to: '生:on:しょう' },
    ]);
  });

  it('core-lost: a kept reading that was is_core and is no longer', () => {
    const a = release('1', {
      kanji: [kanji('生')],
      reading: [reading('生:kun:なま', true, false)],
    });
    const b = release('2', {
      kanji: [kanji('生')],
      reading: [reading('生:kun:なま', false, false)],
    });
    expect(diffReleases(fingerprint(a), fingerprint(b)).meaningChanges).toEqual([
      { type: 'core-lost', readingId: '生:kun:なま' },
    ]);
    // Gaining is_core is not a meaning change that affects traces.
    expect(diffReleases(fingerprint(b), fingerprint(a)).meaningChanges).toEqual([]);
  });

  it('alignment-changed: a kept word whose reading or phenomenon at a position changed', () => {
    const a = release('1', {
      word: [word(5, '生日')],
      word_kanji: [wk(5, 0, '生', '生:on:せい'), wk(5, 1, '日', '日:on:にち')],
    });
    const b = release('2', {
      word: [word(5, '生日')],
      word_kanji: [wk(5, 0, '生', '生:on:しょう'), wk(5, 1, '日', '日:on:にち', 'rendaku')],
    });
    expect(diffReleases(fingerprint(a), fingerprint(b)).meaningChanges).toEqual([
      { type: 'alignment-changed', entSeq: 5, positions: [0, 1] },
    ]);
  });

  it('Q12: a removed core reading is core-lost, even with its kanji; a removed word or non-core reading is a removal only', () => {
    const a = release('1', {
      kanji: [kanji('生')],
      reading: [reading('生:kun:なま', true, false), reading('生:on:しょう', false, false)],
      word: [word(5, '生')],
      word_kanji: [wk(5, 0, '生', '生:kun:なま')],
    });
    const b = release('2', {});
    const d = diffReleases(fingerprint(a), fingerprint(b));
    expect(d.meaningChanges).toEqual([{ type: 'core-lost', readingId: '生:kun:なま' }]);
    expect(counts(d, 'reading')).toEqual({
      table: 'reading',
      added: 0,
      removed: 2,
      changed: 0,
      kept: 0,
    });
    expect(counts(d, 'word')).toMatchObject({ removed: 1 });
  });

  it('a non-meaning field change (usage weight) changes the row but lists no meaning change', () => {
    const a = release('1', {
      reading: [{ ...reading('生:on:せい', true, true), usageWeight: 0.5 }],
    });
    const b = release('2', {
      reading: [{ ...reading('生:on:せい', true, true), usageWeight: 0.7 }],
    });
    const d = diffReleases(fingerprint(a), fingerprint(b));
    expect(counts(d, 'reading').changed).toBe(1);
    expect(d.meaningChanges).toEqual([]);
  });
});
