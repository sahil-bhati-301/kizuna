import { describe, expect, it } from 'vitest';
import { buildReleaseIndex } from './build.js';
import * as q from './queries.js';
import type { ReleaseRows } from './types.js';

const rows: ReleaseRows = {
  radical: [{ number: 1, literal: '一', variantForms: [], strokes: 1 }],
  kanji: [
    {
      literal: '生',
      codepoint: 0x751f,
      strokes: 5,
      radicalNumber: 1,
      grade: 1,
      jlptApprox: 4,
      freqRank: 1,
      isJoyo: true,
      meanings: [],
    },
    {
      literal: '先',
      codepoint: 0x5148,
      strokes: 6,
      radicalNumber: 1,
      grade: 1,
      jlptApprox: 4,
      freqRank: 2,
      isJoyo: true,
      meanings: [],
    },
  ],
  component: [
    {
      slug: 'ichi',
      glyph: '一',
      kanjiVgId: null,
      kanjiLiteral: null,
      radicalNumber: 1,
      strokes: 1,
    },
  ],
  kanjiComponent: [
    {
      kanjiLiteral: '生',
      componentSlug: 'ichi',
      position: 'kamae',
      role: 'form',
      depth: 1,
      ord: 0,
    },
  ],
  reading: [
    {
      id: '生:on:せい',
      kanjiLiteral: '生',
      kind: 'on',
      kana: 'せい',
      okurigana: null,
      isJoyo: true,
      isCore: true,
      isPrimaryOfKind: true,
      usageWeight: 1,
    },
    {
      id: '先:on:せん',
      kanjiLiteral: '先',
      kind: 'on',
      kana: 'せん',
      okurigana: null,
      isJoyo: true,
      isCore: true,
      isPrimaryOfKind: true,
      usageWeight: 1,
    },
  ],
  word: [
    {
      entSeq: 10,
      headword: '先生',
      kana: 'せんせい',
      altForms: [],
      senses: [],
      freqRank: 1,
      isCommon: true,
      jlptApprox: 5,
    },
    {
      entSeq: 11,
      headword: '生生',
      kana: 'せいせい',
      altForms: [],
      senses: [],
      freqRank: null,
      isCommon: false,
      jlptApprox: null,
    },
  ],
  wordKanji: [
    {
      wordEntSeq: 10,
      position: 0,
      kanjiLiteral: '先',
      readingId: '先:on:せん',
      surfaceKana: null,
      phenomenon: 'regular',
    },
    {
      wordEntSeq: 10,
      position: 1,
      kanjiLiteral: '生',
      readingId: '生:on:せい',
      surfaceKana: null,
      phenomenon: 'regular',
    },
    {
      wordEntSeq: 11,
      position: 0,
      kanjiLiteral: '生',
      readingId: '生:on:せい',
      surfaceKana: null,
      phenomenon: 'regular',
    },
    {
      wordEntSeq: 11,
      position: 1,
      kanjiLiteral: '生',
      readingId: '生:on:せい',
      surfaceKana: null,
      phenomenon: 'regular',
    },
  ],
  relation: [
    {
      fromType: 'kanji',
      fromId: '生',
      toType: 'kanji',
      toId: '先',
      kind: 'visual',
      weight: 0.5,
      directed: false,
      origin: 'computed',
      evidence: null,
    },
    {
      fromType: 'kanji',
      fromId: '先',
      toType: 'word',
      toId: '10',
      kind: 'in_word',
      weight: 1,
      directed: true,
      origin: 'computed',
      evidence: null,
    },
  ],
  featureTag: [{ itemType: 'kanji', itemId: '生', tag: 'grade1' }],
  itemKeyword: [{ itemType: 'kanji', itemId: '生', keyword: 'life' }],
  idRedirect: [
    { oldId: 'a', newId: 'b', releaseSemver: '1' },
    { oldId: 'b', newId: 'c', releaseSemver: '1' },
    { oldId: 'x', newId: 'y', releaseSemver: '1' },
    { oldId: 'y', newId: 'x', releaseSemver: '1' },
  ],
};
const ix = buildReleaseIndex({ semver: '9.9.9', contentSha256: 'abc' }, rows);

describe('release index queries', () => {
  it('is frozen and carries semver, hash and counts', () => {
    expect(Object.isFrozen(ix)).toBe(true);
    expect([ix.semver, ix.contentSha256, ix.counts.word]).toEqual(['9.9.9', 'abc', 2]);
  });
  it('rows are frozen: mutating one throws', () => {
    const k = q.kanjiByLiteral(ix, '生')!;
    expect(() => {
      (k as { strokes: number }).strokes = 99;
    }).toThrow(TypeError);
    expect(() => (q.readingsOfKanji(ix, '生') as unknown[]).push(1)).toThrow(TypeError);
  });
  it('kanji by ID and literal', () => {
    expect(q.kanjiById(ix, '生')?.strokes).toBe(5);
    expect(q.kanjiByLiteral(ix, '先')?.strokes).toBe(6);
    expect(q.kanjiById(ix, '無')).toBeUndefined();
    expect(q.kanjiByLiteral(ix, '')).toBeUndefined();
  });
  it('readings with flags', () => {
    expect(q.readingsOfKanji(ix, '生')).toMatchObject([{ isCore: true, isPrimaryOfKind: true }]);
    expect(q.readingsOfKanji(ix, '無')).toEqual([]);
  });
  it('components', () => {
    expect(q.componentsOfKanji(ix, '生').map((c) => c.componentSlug)).toEqual(['ichi']);
    expect(q.componentsOfKanji(ix, '無')).toEqual([]);
  });
  it('words of kanji and reading, word by ID', () => {
    expect(q.wordsOfKanji(ix, '生').map((w) => w.entSeq)).toEqual([10, 11]);
    expect(q.wordsOfKanji(ix, '先').map((w) => w.entSeq)).toEqual([10]);
    expect(q.wordsOfReading(ix, '生:on:せい').map((w) => w.entSeq)).toEqual([10, 11]);
    expect(q.wordsOfReading(ix, 'none')).toEqual([]);
    expect(q.wordById(ix, 10)?.headword).toBe('先生');
    expect(q.wordById(ix, 99)).toBeUndefined();
  });
  it('every word_kanji row is reachable both ways', () => {
    for (const wk of rows.wordKanji) {
      expect(q.wordKanjiOfWord(ix, wk.wordEntSeq)).toContain(wk);
      expect(q.wordsOfKanji(ix, wk.kanjiLiteral).map((w) => w.entSeq)).toContain(wk.wordEntSeq);
    }
  });
  it('relations by kind, undirected from both ends', () => {
    expect(q.relationsOf(ix, 'kanji', '生')).toHaveLength(1);
    expect(q.relationsOf(ix, 'kanji', '先', 'visual')).toHaveLength(1);
    expect(q.relationsOf(ix, 'kanji', '先')).toHaveLength(2);
    expect(q.relationsOf(ix, 'word', '10')).toEqual([]);
    expect(q.relationsOf(ix, 'kanji', '先', 'nope')).toEqual([]);
  });
  it('feature tags and keyword', () => {
    expect(q.featureTagsOf(ix, 'kanji', '生')).toEqual(['grade1']);
    expect(q.featureTagsOf(ix, 'kanji', '先')).toEqual([]);
    expect(q.keywordOf(ix, 'kanji', '生')).toBe('life');
    expect(q.keywordOf(ix, 'kanji', '先')).toBeUndefined();
  });
  it('resolveId follows chains, survives cycles, passes unknown IDs through', () => {
    expect(q.resolveId(ix, 'word', 'a')).toBe('c');
    expect(q.resolveId(ix, 'word', 'c')).toBe('c');
    expect(q.resolveId(ix, 'word', 'zzz')).toBe('zzz');
    expect(['x', 'y']).toContain(q.resolveId(ix, 'word', 'x'));
  });
});
