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
  readonly wordKanji: readonly (readonly [number, number, string, string | null])[];
  /** Kanji, slug of the part, depth. */
  readonly kanjiComponent: readonly (readonly [string, string, number])[];
  /** Slug and kanji, only of parts that are kanji. */
  readonly component: readonly (readonly [string, string])[];
  readonly lookAlike: readonly (readonly [string, string, number])[];
}

const fixture = JSON.parse(
  gunzipSync(readFileSync(new URL('./fixtures/release.json.gz', import.meta.url))).toString(),
) as Fixture;

/**
 * Rows of the fixture release: every school kanji with its parts and look-alikes, and about 2,500
 * common words.
 */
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
  component: fixture.component.map(([slug, kanjiLiteral]) => ({
    slug,
    glyph: kanjiLiteral,
    kanjiVgId: null,
    kanjiLiteral,
    radicalNumber: null,
    strokes: null,
  })),
  kanjiComponent: fixture.kanjiComponent.map(([kanjiLiteral, componentSlug, depth], ord) => ({
    kanjiLiteral,
    componentSlug,
    position: 'none',
    role: 'unknown',
    depth,
    ord,
  })),
  reading: fixture.reading.map((r) => ({ ...r, isJoyo: true, isCore: true })),
  word: fixture.word.map((w) => ({ ...w, jlptApprox: null })),
  wordKanji: fixture.wordKanji.map(([wordEntSeq, position, kanjiLiteral, readingId]) => ({
    wordEntSeq,
    position,
    kanjiLiteral,
    readingId,
    surfaceKana: null,
    phenomenon: 'regular',
  })),
  relation: fixture.lookAlike.map(([fromId, toId, weight]) => ({
    fromType: 'kanji',
    fromId,
    toType: 'kanji',
    toId,
    kind: 'visual_similar',
    weight,
    directed: false,
    origin: 'computed',
    evidence: null,
  })),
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
