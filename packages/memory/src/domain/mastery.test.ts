import {
  buildReleaseIndex,
  type ReadingRow,
  type ReleaseRows,
  type WordKanjiRow,
  type WordRow,
} from '@kizuna/content';
import { describe, expect, it } from 'vitest';
import { kanjiMastery, LAUNCH_FACETS, type MasteryOptions, type MasteryTrace } from './mastery.js';
import type { Stage } from './stage.js';

// W07-4 AC3 and AC4, spec memory.md#46-multidimensional-mastery.

const reading = (id: string, over: Partial<ReadingRow> = {}): ReadingRow => {
  const [kanjiLiteral, kind, kana] = id.split(':') as [string, string, string];
  return {
    id,
    kanjiLiteral,
    kind,
    kana,
    okurigana: null,
    isJoyo: true,
    isCore: true,
    isPrimaryOfKind: true,
    usageWeight: 1,
    ...over,
  };
};
const word = (entSeq: number, headword: string, isCommon: boolean): WordRow => ({
  entSeq,
  headword,
  kana: 'かな',
  altForms: [],
  senses: [],
  freqRank: null,
  isCommon,
  jlptApprox: null,
});
const uses = (
  wordEntSeq: number,
  kanjiLiteral: string,
  readingId: string | null,
  position = 0,
): WordKanjiRow => ({
  wordEntSeq,
  position,
  kanjiLiteral,
  readingId,
  surfaceKana: null,
  phenomenon: 'regular',
});

const SEI = '生:on:せい';
const I = '生:kun:い';
const KAI = '海:on:かい';
const UMI = '海:kun:うみ';
const KEN = '犬:on:けん';

const rows: ReleaseRows = {
  radical: [],
  kanji: ['生', '海', '犬'].map((literal) => ({
    literal,
    codepoint: literal.codePointAt(0)!,
    strokes: 5,
    radicalNumber: 1,
    grade: 1,
    jlptApprox: 4,
    freqRank: 1,
    isJoyo: true,
    meanings: [],
  })),
  component: [],
  kanjiComponent: [],
  reading: [
    // Kun comes first here, so that "on first, then kun" is not just the release order.
    reading(I),
    reading(SEI),
    reading('生:on:しょう', { isPrimaryOfKind: false }),
    reading('生:kun:き', { isCore: false }),
    reading('生:nanori:いく'),
    reading(UMI),
    reading(KAI),
    reading(KEN),
  ],
  word: [
    word(10, '先生', true),
    word(11, '生物', false),
    word(12, '生きる', true),
    word(13, '一生', true),
    word(20, '海外', true),
    word(21, '海', false),
    word(22, '海老', true),
  ],
  wordKanji: [
    uses(10, '生', SEI, 1),
    uses(11, '生', SEI),
    uses(12, '生', I),
    uses(13, '生', '生:on:しょう', 1),
    uses(20, '海', KAI),
    uses(21, '海', UMI),
    uses(22, '海', null),
  ],
  relation: [],
  featureTag: [],
  itemKeyword: [],
  idRedirect: [],
};
const content = buildReleaseIndex({ semver: '1.0.0', contentSha256: 'test' }, rows);

type FacetName = MasteryTrace['facet'];
const kanji = (itemId: string, stage: Stage, facet: FacetName = 'meaning'): MasteryTrace => ({
  itemType: 'kanji',
  itemId,
  facet,
  stage,
});
const context = (entSeq: number, stage: Stage, facet: FacetName = 'context'): MasteryTrace => ({
  itemType: 'word',
  itemId: String(entSeq),
  facet,
  stage,
});
/** Every common word is in the curriculum, unless a test says otherwise. */
const COMMON: MasteryOptions = { isCurriculumWord: (w) => w.isCommon };
const withFacets = (...facets: FacetName[]): MasteryOptions => ({
  ...COMMON,
  enabledFacets: new Set([...LAUNCH_FACETS, ...facets]),
});
const mastery = (literal: string, traces: readonly MasteryTrace[], options = COMMON) =>
  kanjiMastery(literal, traces, content, options);
const stages = (m: ReturnType<typeof mastery>) =>
  Object.fromEntries(m.readings.map((r) => [r.readingId, r.stage]));

it('the launch facets are meaning, context and word_meaning', () => {
  expect([...LAUNCH_FACETS].sort()).toEqual(['context', 'meaning', 'word_meaning']);
});

it('the rule for words is required, so that nobody forgets it (W10-2 AC5)', () => {
  // @ts-expect-error without it, a reading would be required by a rule of its own.
  const withoutRule: MasteryOptions = {};
  expect(withoutRule).toEqual({});
});

describe('segments (AC3)', () => {
  it('without traces everything is new; core primary on comes first, then kun', () => {
    expect(mastery('生', [])).toEqual({
      literal: '生',
      meaning: 'new',
      readings: [
        { readingId: SEI, stage: 'new', required: true },
        { readingId: I, stage: 'new', required: true },
      ],
      isolated: [],
      mastered: false,
      mature: false,
    });
  });

  it('meaning comes from this kanji’s meaning trace only', () => {
    const traces = [kanji('海', 'mastered'), kanji('生', 'young'), context(10, 'strong')];
    expect(mastery('生', traces).meaning).toBe('young');
  });

  it.each([
    ['one word', [context(10, 'young')], 'young', 'new'],
    [
      'the best of two, best last',
      [context(10, 'learning'), context(11, 'strong')],
      'strong',
      'new',
    ],
    [
      'the best of two, best first',
      [context(11, 'mastered'), context(10, 'mature')],
      'mastered',
      'new',
    ],
    [
      'each reading its own words',
      [context(10, 'mature'), context(12, 'learning')],
      'mature',
      'learning',
    ],
    ['a reading that is not primary adds nothing', [context(13, 'mastered')], 'new', 'new'],
    ['word_meaning does not count', [context(10, 'mastered', 'word_meaning')], 'new', 'new'],
    ['words of other kanji do not count', [context(20, 'mastered')], 'new', 'new'],
    ['a word that is not in the release does not count', [context(999, 'mastered')], 'new', 'new'],
  ] as const)('reading segments: %s', (_name, traces, sei, i) => {
    expect(stages(mastery('生', traces))).toEqual({ [SEI]: sei, [I]: i });
  });

  it('stages rank new < learning < young < mature < strong < mastered', () => {
    const order: Stage[] = ['new', 'learning', 'young', 'mature', 'strong', 'mastered'];
    order.forEach((lower, i) => {
      for (const higher of order.slice(i)) {
        const m = mastery('生', [context(10, lower), context(11, higher)]);
        expect(stages(m)[SEI], `${lower} and ${higher}`).toBe(higher);
      }
    });
  });

  it('required: at least one curriculum word uses the reading', () => {
    expect(mastery('海', []).readings).toEqual([
      { readingId: KAI, stage: 'new', required: true },
      { readingId: UMI, stage: 'new', required: false },
    ]);
    expect(mastery('犬', []).readings).toEqual([{ readingId: KEN, stage: 'new', required: false }]);
  });

  it('traces of facets that are off add no segment and change nothing', () => {
    const on = [kanji('生', 'strong'), context(10, 'mature'), context(12, 'mature')];
    const off = (['reading_on', 'reading_kun', 'recognition'] as const).map((facet) =>
      kanji('生', 'learning', facet),
    );
    expect(mastery('生', [...on, ...off])).toEqual(mastery('生', on));
    expect(mastery('生', [...on, ...off])).toMatchObject({ isolated: [], mastered: true });
  });

  it('enabled flagged facets add a segment where they apply, new without a trace', () => {
    const options = withFacets('reading_on', 'reading_kun', 'recognition');
    const isolated = (literal: string, traces: MasteryTrace[] = []) =>
      Object.fromEntries(mastery(literal, traces, options).isolated.map((s) => [s.facet, s.stage]));
    expect(isolated('生', [kanji('生', 'mature', 'reading_kun')])).toEqual({
      reading_on: 'new',
      reading_kun: 'mature',
      recognition: 'new',
    });
    // 犬 has no core primary kun reading here.
    expect(isolated('犬', [kanji('犬', 'strong', 'recognition')])).toEqual({
      reading_on: 'new',
      recognition: 'strong',
    });
  });
});

describe('Mastered (AC4)', () => {
  const strong = kanji('生', 'strong');
  const both = [context(10, 'mature'), context(12, 'mature')];
  const flagged = withFacets('recognition');
  const all: MasteryOptions = { isCurriculumWord: () => true };
  const none: MasteryOptions = { isCurriculumWord: () => false };

  it.each<[string, string, MasteryTrace[], MasteryOptions | undefined, boolean]>([
    ['meaning Strong, every required reading Mature', '生', [strong, ...both], undefined, true],
    ['meaning Mastered', '生', [kanji('生', 'mastered'), ...both], undefined, true],
    ['meaning only Mature', '生', [kanji('生', 'mature'), ...both], undefined, false],
    ['no meaning trace', '生', both, undefined, false],
    ['one reading only Young', '生', [strong, both[0]!, context(12, 'young')], undefined, false],
    ['one reading without a trace', '生', [strong, both[0]!], undefined, false],
    [
      'one Mature word is enough',
      '生',
      [strong, ...both, context(11, 'learning')],
      undefined,
      true,
    ],
    [
      'an uncommon word can show it',
      '生',
      [strong, context(11, 'mature'), both[1]!],
      undefined,
      true,
    ],
    [
      'a reading with no curriculum word is not required',
      '海',
      [kanji('海', 'strong'), context(20, 'mature')],
      undefined,
      true,
    ],
    [
      'its other reading still is',
      '海',
      [kanji('海', 'strong'), context(21, 'mastered')],
      undefined,
      false,
    ],
    ['no reading with a curriculum word: Strong', '犬', [kanji('犬', 'strong')], undefined, true],
    ['no reading with a curriculum word: Mature', '犬', [kanji('犬', 'mature')], undefined, false],
    [
      'custom rule, every word: うみ is required',
      '海',
      [kanji('海', 'strong'), context(20, 'mature')],
      all,
      false,
    ],
    ['custom rule, no word: meaning alone', '生', [strong], none, true],
    ['an enabled facet without a trace blocks', '生', [strong, ...both], flagged, false],
    [
      'an enabled facet at Mature blocks',
      '生',
      [strong, ...both, kanji('生', 'mature', 'recognition')],
      flagged,
      false,
    ],
    [
      'an enabled facet at Strong passes',
      '生',
      [strong, ...both, kanji('生', 'strong', 'recognition')],
      flagged,
      true,
    ],
    [
      'an enabled facet that does not apply does not block',
      '犬',
      [kanji('犬', 'strong')],
      withFacets('reading_kun'),
      true,
    ],
    [
      'meaning alone still needs the enabled facets',
      '犬',
      [kanji('犬', 'strong')],
      withFacets('reading_on'),
      false,
    ],
  ])('%s', (_name, literal, traces, options, expected) => {
    expect(mastery(literal, traces, options).mastered).toBe(expected);
  });

  it('gives the curriculum rule the word row', () => {
    const onlySensei: MasteryOptions = { isCurriculumWord: (w) => w.headword === '先生' };
    expect(mastery('生', [], onlySensei).readings.map((r) => r.required)).toEqual([true, false]);
  });
});

describe('Mature (AC4)', () => {
  it.each<[string, string, MasteryTrace[], boolean]>([
    ['meaning Mature, one word Young', '生', [kanji('生', 'mature'), context(10, 'young')], true],
    ['meaning Young', '生', [kanji('生', 'young'), context(10, 'mastered')], false],
    ['no meaning trace', '生', [context(10, 'mastered')], false],
    ['its words are all Learning', '生', [kanji('生', 'strong'), context(10, 'learning')], false],
    [
      'one Young word among Learning ones',
      '生',
      [kanji('生', 'mature'), context(10, 'learning'), context(12, 'young')],
      true,
    ],
    ['no context words: meaning alone', '生', [kanji('生', 'mature')], true],
    [
      'words of another kanji are not its context words',
      '生',
      [kanji('生', 'mature'), context(20, 'learning')],
      true,
    ],
    [
      'a word_meaning trace is not a context word',
      '生',
      [kanji('生', 'mature'), context(10, 'learning', 'word_meaning')],
      true,
    ],
    [
      'a word with a reading that is not primary counts',
      '生',
      [kanji('生', 'mature'), context(10, 'learning'), context(13, 'young')],
      true,
    ],
    [
      'a word whose row names no reading counts',
      '海',
      [kanji('海', 'mature'), context(22, 'learning')],
      false,
    ],
  ])('%s', (_name, literal, traces, expected) => {
    expect(mastery(literal, traces).mature).toBe(expected);
  });
});

it('a kanji that is not in the release rests on its meaning trace', () => {
  expect(mastery('鬱', [kanji('鬱', 'strong')])).toEqual({
    literal: '鬱',
    meaning: 'strong',
    readings: [],
    isolated: [],
    mastered: true,
    mature: true,
  });
  expect(mastery('鬱', [])).toMatchObject({ meaning: 'new', mastered: false, mature: false });
});
