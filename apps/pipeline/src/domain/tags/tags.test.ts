import { describe, expect, it } from 'vitest';
import { computeTags, countFamilies, strokeBucket } from './index.ts';
import type { TagInput } from './index.ts';

const base: TagInput = {
  kanji: [{ literal: '持', strokes: 9, radicalNumber: 64, grade: 3 }],
  radicals: [{ number: 64, literal: '手' }],
  kanjiComponents: [
    { kanjiLiteral: '持', componentSlug: '扌', position: 'hen', role: 'semantic' },
    { kanjiLiteral: '持', componentSlug: '寺', position: 'tsukuri', role: 'phonetic' },
    { kanjiLiteral: '持', componentSlug: '土', position: 'kanmuri', role: 'unknown' },
    { kanjiLiteral: '持', componentSlug: '土', position: 'kanmuri', role: 'unknown' },
    { kanjiLiteral: '持', componentSlug: '寸', position: 'unknown', role: 'unknown' },
  ],
  readings: [
    { id: '持:on:じ', kanjiLiteral: '持', kind: 'on', okurigana: null, isCore: true },
    { id: '持:kun:も.つ', kanjiLiteral: '持', kind: 'kun', okurigana: 'つ', isCore: true },
    { id: '持:kun:もち', kanjiLiteral: '持', kind: 'kun', okurigana: null, isCore: false },
    { id: '持:nanori:x', kanjiLiteral: '持', kind: 'nanori', okurigana: null, isCore: true },
  ],
  wordKanji: [],
};
const tagsOf = (input: TagInput, type: 'kanji' | 'word', id: string) =>
  computeTags(input)
    .filter((r) => r.itemType === type && r.itemId === id)
    .map((r) => r.tag);

describe('kanji tags', () => {
  it('emits each family once, sorted, skipping unknown positions', () => {
    expect(tagsOf(base, 'kanji', '持')).toEqual([
      'component:土',
      'component:寸',
      'component:寺',
      'component:扌',
      'grade:3',
      'phonetic:寺',
      'position:hen',
      'position:kanmuri',
      'position:tsukuri',
      'radical:手',
      'reading:持:kun:も.つ',
      'reading:持:on:じ',
      'reading_kind:kun',
      'reading_kind:on',
      'strokes:6-10',
    ]);
  });
  it('omits grade when null and throws on a missing radical', () => {
    const k = { ...base, kanji: [{ ...base.kanji[0]!, grade: null }] };
    expect(tagsOf(k, 'kanji', '持').some((t) => t.startsWith('grade:'))).toBe(false);
    expect(() => computeTags({ ...base, radicals: [] })).toThrow(/radical 64/u);
  });
  it('buckets stroke counts at the edges', () => {
    const edges = [1, 5, 6, 10, 11, 15, 16, 20, 21, 30].map(strokeBucket);
    expect(edges).toEqual([
      '1-5',
      '1-5',
      '6-10',
      '6-10',
      '11-15',
      '11-15',
      '16-20',
      '16-20',
      '21+',
      '21+',
    ]);
  });
});

describe('word tags', () => {
  const input: TagInput = {
    ...base,
    wordKanji: [
      { wordEntSeq: 1, readingId: '持:on:じ', phenomenon: 'regular' },
      { wordEntSeq: 2, readingId: '持:kun:も.つ', phenomenon: 'regular' },
      { wordEntSeq: 3, readingId: null, phenomenon: 'jukujikun' },
      { wordEntSeq: 3, readingId: null, phenomenon: 'irregular' },
    ],
  };
  it('tags phenomenon and okurigana from the rows', () => {
    expect(tagsOf(input, 'word', '1')).toEqual(['okurigana:no', 'phenomenon:regular']);
    expect(tagsOf(input, 'word', '2')).toEqual(['okurigana:yes', 'phenomenon:regular']);
    expect(tagsOf(input, 'word', '3')).toEqual([
      'okurigana:no',
      'phenomenon:irregular',
      'phenomenon:jukujikun',
    ]);
  });
  it('carries provenance and counts families', () => {
    const rows = computeTags(input);
    expect(
      rows.every(
        (r) =>
          r.source === 'kizuna-pipeline' &&
          r.sourceVersion === 'tags@1' &&
          r.license === 'CC BY-SA 4.0',
      ),
    ).toBe(true);
    expect(Object.fromEntries(countFamilies(rows))['okurigana']).toBe(3);
  });
});

describe('explicit edge cases', () => {
  it('throws when a kanji has no radical row', () => {
    expect(() => computeTags({ ...base, radicals: [] })).toThrow(/radical 64/u);
  });
  it('gives no position tag for an unknown position', () => {
    const input: TagInput = {
      ...base,
      kanjiComponents: [
        { kanjiLiteral: '持', componentSlug: '寸', position: 'unknown', role: 'unknown' },
      ],
    };
    expect(tagsOf(input, 'kanji', '持').some((t) => t.startsWith('position:'))).toBe(false);
  });
  it('gives no reading tags for a non-core reading', () => {
    const input: TagInput = {
      ...base,
      readings: [
        { id: '持:on:じ', kanjiLiteral: '持', kind: 'on', okurigana: null, isCore: false },
      ],
    };
    const tags = tagsOf(input, 'kanji', '持');
    expect(tags.some((t) => t.startsWith('reading:') || t.startsWith('reading_kind:'))).toBe(false);
  });
});
