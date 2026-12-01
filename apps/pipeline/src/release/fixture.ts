/** A hand-made release input (日 本 生): the fixture build run in `pnpm verify` (W03-5 AC 4). */
import { importAlignment } from '../import/alignment.ts';
import type { ReleaseIo, Stage } from './build.ts';
import type { SourceRecord } from './sources-check.ts';

const P = { source: 'kanjidic2', sourceVersion: '2026-331', license: 'CC BY-SA 4.0' };
const V = { source: 'kanjivg', sourceVersion: 'fixture', license: 'CC BY-SA 3.0' };
const W = { source: 'jmdict', sourceVersion: 'fixture', license: 'CC BY-SA 4.0 (EDRDG licence)' };

const kanji = (literal: string, strokes: number, radicalNumber: number, en: string, grade = 1) => ({
  literal,
  codepoint: literal.codePointAt(0)!,
  strokes,
  radicalNumber,
  grade,
  freqRank: null,
  isJoyo: true,
  meanings: [{ lang: 'en', text: en }],
  ...P,
});
const reading = (id: string) => {
  const [kanjiLiteral, kind, text] = id.split(':') as [string, 'on' | 'kun' | 'nanori', string];
  const [kana, okurigana = null] = text.split('.');
  return { id, kanjiLiteral, kind, kana: kana!, okurigana, isJoyo: true, ...P };
};
const kc = (kanjiLiteral: string, componentSlug: string, ord: number) => ({
  kanjiLiteral,
  componentSlug,
  position: 'none' as const,
  role: 'unknown' as const,
  depth: 1,
  ord,
  kvgId: `kvg:${kanjiLiteral}-${ord}`,
  parentKvgId: null,
  ...V,
});
const word = (entSeq: number, headword: string, kana: string, isCommon: boolean) => ({
  entSeq,
  headword,
  kana,
  headwordInfo: [],
  altForms: [],
  senses: [{ pos: ['n'], glosses: [{ lang: 'en', text: headword }] }],
  freqRank: entSeq,
  isCommon,
  jlptApprox: null,
  ...W,
});

export const FIXTURE_SOURCES: readonly SourceRecord[] = [
  {
    id: 'jmdict',
    version: 'fixture',
    file: 'JMdict.gz',
    sha256: 'a'.repeat(64),
    license: 'CC BY-SA 4.0',
  },
  {
    id: 'kanjidic2',
    version: '2026-331',
    file: 'kanjidic2.xml.gz',
    sha256: 'b'.repeat(64),
    license: 'CC BY-SA 4.0',
  },
];

export interface FixtureOptions {
  readonly drafts?: string | null;
  readonly log?: string[];
  readonly checkSources?: () => Promise<readonly SourceRecord[]>;
}

export function fixtureIo(opts: FixtureOptions = {}): ReleaseIo {
  const note = (s: Stage) => opts.log?.push(s);
  const words = [word(1, '日本', 'にほん', true), word(2, '生', 'せい', false)];
  return {
    checkSources: async () => {
      note('sources');
      return opts.checkSources ? opts.checkSources() : FIXTURE_SOURCES;
    },
    kanjidic: async () => {
      note('kanjidic');
      return {
        kanji: [kanji('日', 4, 72, 'day'), kanji('本', 5, 75, 'book'), kanji('生', 5, 100, 'life')],
        readings: [
          '日:on:にち',
          '日:kun:ひ',
          '本:on:ほん',
          '本:kun:もと',
          '生:on:せい',
          '生:kun:い.きる',
        ].map(reading),
        report: {
          missingKanji: [],
          missingReadings: [],
          ambiguousReadings: [],
          excludedCharacters: [],
        },
      } as never;
    },
    kradfile: async () => {
      note('kradfile');
      return {
        kanji: [
          {
            literal: '日',
            codepoint: 0x65e5,
            components: [{ component: '日', radical: 72 }],
            ...P,
          },
        ],
        badLines: [],
      } as never;
    },
    kanjivg: async () => {
      note('kanjivg');
      return {
        components: [
          { slug: '日', glyph: '日', kanjiVgId: null, radicalNumber: 72, ...V },
          { slug: '本', glyph: '本', kanjiVgId: null, radicalNumber: 75, ...V },
          { slug: '生', glyph: '生', kanjiVgId: null, radicalNumber: 100, ...V },
        ],
        kanjiComponents: [kc('日', '日', 1), kc('本', '本', 1), kc('生', '生', 1)],
        strokes: [],
        report: {},
      } as never;
    },
    jmdict: async () => {
      note('jmdict');
      return { words, report: {} } as never;
    },
    tatoeba: async () => {
      note('tatoeba');
      return {
        sentences: [
          {
            id: '10',
            japanese: '日本に生まれた。',
            translations: [{ lang: 'eng', id: 11, text: 'I was born in Japan.' }],
            wordIds: [1, 2],
            quality: 1,
            attributionUrl: 'https://tatoeba.org/en/sentences/show/10',
            source: 'tatoeba',
            sourceVersion: 'fixture',
            license: 'CC BY 2.0 FR',
          },
        ],
        report: {},
      } as never;
    },
    alignment: async (input) => {
      note('alignment');
      return importAlignment({
        ...input,
        furigana: '日本|にほん|0:に;1:ほん\n生|せい|0:せい\n',
        provenance: {
          source: 'jmdict-furigana',
          sourceVersion: 'fixture',
          license: 'CC BY-SA 4.0',
        },
        jmdictVersions: { furigana: 'fixture', ours: 'fixture' },
      });
    },
    curatedVisual: async () => [],
    keywordDrafts: async () =>
      opts.drafts === undefined
        ? 'entries:\n  - kanji: 日\n    keyword: sun-day\n    status: draft\n'
        : opts.drafts,
    overrides: async () => [
      {
        id: 'grade:U+672C',
        file: 'fixture.yaml',
        author: 'owner',
        reason: 'fixture',
        table: 'kanji',
        key: { literal: '本' },
        change: { op: 'set', mode: 'value', field: 'grade', value: 2 },
      } as never,
    ],
  };
}
