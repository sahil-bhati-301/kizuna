import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { buildReleaseIndex, type ReleaseIndex, type ReleaseRows } from '@kizuna/content';

type Row<T extends keyof ReleaseRows> = ReleaseRows[T][number];
interface Fixture {
  readonly semver: string;
  readonly kanji: readonly Pick<Row<'kanji'>, 'literal' | 'grade' | 'freqRank' | 'meanings'>[];
  readonly keyword: readonly (readonly [string, string])[];
  readonly reading: readonly Omit<Row<'reading'>, 'isJoyo' | 'isCore'>[];
  readonly word: readonly Omit<Row<'word'>, 'jlptApprox'>[];
  readonly wordKanji: readonly (readonly [number, number, string])[];
}

const fixture = JSON.parse(
  gunzipSync(readFileSync(new URL('./fixtures/release.json.gz', import.meta.url))).toString(),
) as Fixture;

/** Rows of the fixture release: every school kanji and about 2,500 common words. */
export const fixtureRows = (): ReleaseRows => ({
  radical: [],
  kanji: fixture.kanji.map((k) => ({
    ...k,
    codepoint: k.literal.codePointAt(0)!,
    strokes: 1,
    radicalNumber: 1,
    jlptApprox: null,
    isJoyo: true,
  })),
  component: [],
  kanjiComponent: [],
  reading: fixture.reading.map((r) => ({ ...r, isJoyo: true, isCore: true })),
  word: fixture.word.map((w) => ({ ...w, jlptApprox: null })),
  wordKanji: fixture.wordKanji.map(([wordEntSeq, position, kanjiLiteral]) => ({
    wordEntSeq,
    position,
    kanjiLiteral,
    readingId: null,
    surfaceKana: null,
    phenomenon: 'regular',
  })),
  relation: [],
  featureTag: [],
  itemKeyword: fixture.keyword.map(([itemId, keyword]) => ({
    itemType: 'kanji',
    itemId,
    keyword,
  })),
  idRedirect: [],
});

export const indexOf = (rows: ReleaseRows): ReleaseIndex =>
  buildReleaseIndex({ semver: fixture.semver, contentSha256: '' }, rows);
