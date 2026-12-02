/** W04-5 AC 4: the sampler is deterministic and the sheet has the agreed columns. */
import { describe, expect, it } from 'vitest';
import { SPOT_CHECK_COLUMNS, parseSeed, sample, spotCheckCsv, spotCheckRows } from './index.ts';
import type { SpotTables } from './index.ts';

const kanji = Array.from({ length: 300 }, (_, i) => ({
  literal: String.fromCodePoint(0x4e00 + i),
  strokes: (i % 20) + 1,
  isJoyo: i % 3 !== 2,
}));
const tables: SpotTables = {
  kanji,
  item_keyword: kanji.map((k) => ({
    itemId: k.literal,
    keyword: `kw${k.literal}`,
    source: 'kizuna-keywords',
    sourceVersion: 'keywords-draft',
  })),
  reading: [
    {
      id: '一:on:いち',
      kanjiLiteral: '一',
      kind: 'on',
      kana: 'いち',
      okurigana: null,
      isCore: true,
    },
    {
      id: '一:kun:ひと',
      kanjiLiteral: '一',
      kind: 'kun',
      kana: 'ひと',
      okurigana: 'つ',
      isCore: true,
    },
    { id: '一:kun:x', kanjiLiteral: '一', kind: 'kun', kana: 'x', okurigana: null, isCore: false },
  ],
  component: [{ slug: 'c1', glyph: '丶' }],
  kanji_component: [{ kanjiLiteral: '一', componentSlug: 'c1', ord: 1 }],
  word: [
    { entSeq: 2, headword: '一つ', kana: 'ひとつ', isCommon: false, freqRank: null, senses: [] },
    {
      entSeq: 1,
      headword: '一',
      kana: 'いち',
      isCommon: true,
      freqRank: 5,
      senses: [{ glosses: [{ lang: 'eng', text: 'one' }] }],
    },
    { entSeq: 3, headword: '一日', kana: 'いちにち', isCommon: true, freqRank: 9, senses: [] },
  ],
  word_kanji: [
    { wordEntSeq: 1, kanjiLiteral: '一' },
    { wordEntSeq: 2, kanjiLiteral: '一' },
    { wordEntSeq: 3, kanjiLiteral: '一' },
  ],
};

describe('spot-check sheet', () => {
  it('draws 100 distinct Jōyō kanji, the same for the same seed', () => {
    const a = spotCheckRows(tables, 7);
    expect(a).toHaveLength(100);
    expect(new Set(a.map((r) => r[0])).size).toBe(100);
    for (const r of a) expect(kanji.find((k) => k.literal === r[0])?.isJoyo).toBe(true);
    expect(spotCheckCsv(tables, 7)).toBe(spotCheckCsv(tables, 7));
    expect(spotCheckCsv(tables, 8)).not.toBe(spotCheckCsv(tables, 7));
  });

  it('does not depend on input order', () => {
    const shuffled = { ...tables, kanji: [...kanji].reverse() };
    expect(spotCheckCsv(shuffled, 3)).toBe(spotCheckCsv(tables, 3));
  });

  it('has the agreed columns, with empty ok and note', () => {
    const csv = spotCheckCsv(tables, 1, 1000).split('\n');
    expect(csv[0]).toBe(SPOT_CHECK_COLUMNS.join(','));
    expect(SPOT_CHECK_COLUMNS).toEqual([
      'kanji',
      'keyword',
      'keyword_status',
      'core_readings',
      'components',
      'strokes',
      'word_1',
      'word_2',
      'ok',
      'note',
    ]);
    const row = spotCheckRows(tables, 1, 1000).find((r) => r[0] === '一')!;
    expect(row).toEqual([
      '一',
      'kw一',
      'draft',
      'kun:ひと.つ on:いち',
      '丶',
      '1',
      '一(いち) one',
      '一日(いちにち)',
      '',
      '',
    ]);
  });

  it('samples without repeats', () => {
    const s = sample([1, 2, 3, 4, 5], 5, 42);
    expect([...s].sort()).toEqual([1, 2, 3, 4, 5]);
  });
});

describe('seed parsing', () => {
  it('accepts integers from 0 to 2^32 - 1', () => {
    expect(parseSeed('0')).toBe(0);
    expect(parseSeed('4294967295')).toBe(4294967295);
  });
  it.each(['4294967296', '-1', '1.5', 'abc', '', undefined])('rejects %s', (v) => {
    expect(() => parseSeed(v)).toThrow(/--seed/);
  });
});
