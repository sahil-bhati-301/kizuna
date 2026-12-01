/**
 * W03-4 AC 5: the report is deterministic (sorted): row order in the input never changes it.
 *
 * Assumed API of `./index.ts`: `validateRelease({ tables, strokeSvgs }): ValidationReport`
 * (see validate.test.ts for the full shape).
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { validateRelease } from './index.ts';

type Row = Readonly<Record<string, unknown>>;

const KANJI = ['日', '本', '生', '人', '鮨'];
const kanjiArb = fc.constantFrom(...KANJI);

const tablesArb = fc
  .record({
    joyo: fc.subarray(KANJI),
    readings: fc.uniqueArray(
      fc.tuple(
        kanjiArb,
        fc.constantFrom('on', 'kun'),
        fc.constantFrom('あ', 'い'),
        fc.boolean(),
        fc.boolean(),
      ),
      { maxLength: 12, selector: ([k, kind, kana]) => `${k}:${kind}:${kana}` },
    ),
    keywords: fc.subarray(KANJI),
    decomposed: fc.subarray(KANJI),
    words: fc.uniqueArray(fc.tuple(fc.integer({ min: 1, max: 8 }), fc.boolean()), {
      maxLength: 8,
      selector: ([e]) => e,
    }),
    wk: fc.uniqueArray(
      fc.tuple(
        fc.integer({ min: 1, max: 9 }),
        fc.nat(2),
        fc.constantFrom(...KANJI, '丸'),
        fc.constantFrom(null, '日:on:あ', '本:kun:い', '生:on:じつ'),
        fc.constantFrom('regular', 'irregular', 'jukujikun', 'ateji'),
      ),
      { maxLength: 15, selector: ([e, p]) => `${e}|${p}` },
    ),
    sentences: fc.array(fc.array(fc.integer({ min: 1, max: 9 }), { maxLength: 3 }), {
      maxLength: 4,
    }),
    relations: fc.uniqueArray(
      fc.tuple(fc.constantFrom(...KANJI, '丸'), fc.constantFrom(...KANJI, '丸')),
      {
        maxLength: 6,
        selector: ([a, b]) => `${a}${b}`,
      },
    ),
    tags: fc.uniqueArray(fc.constantFrom(...KANJI, '丸', '1', '2', '42'), { maxLength: 6 }),
  })
  .map((g) => {
    const tables: Record<string, Row[]> = {
      radical: [],
      kanji: KANJI.map((literal) => ({
        literal,
        codepoint: literal.codePointAt(0)!,
        isJoyo: g.joyo.includes(literal),
      })),
      component: KANJI.map((slug) => ({ slug, glyph: slug })),
      kanji_component: g.decomposed.map((k) => ({ kanjiLiteral: k, componentSlug: k, ord: 1 })),
      reading: g.readings.map(([k, kind, kana, isCore, isPrimaryOfKind]) => ({
        id: `${k}:${kind}:${kana}`,
        kanjiLiteral: k,
        kind,
        kana,
        isCore,
        isPrimaryOfKind,
      })),
      word: g.words.map(([entSeq, isCommon]) => ({ entSeq, headword: `w${entSeq}`, isCommon })),
      word_kanji: g.wk.map(([wordEntSeq, position, kanjiLiteral, readingId, phenomenon]) => ({
        wordEntSeq,
        position,
        kanjiLiteral,
        readingId,
        phenomenon,
      })),
      sentence: g.sentences.map((wordIds, i) => ({ id: String(i + 1), wordIds })),
      relation: g.relations.map(([fromId, toId]) => ({
        fromType: 'kanji',
        fromId,
        toType: 'kanji',
        toId,
        kind: 'visual',
      })),
      feature_tag: g.tags.map((id) => ({
        itemType: /^\d+$/.test(id) ? 'word' : 'kanji',
        itemId: id,
        tag: 't',
      })),
      item_keyword: g.keywords.map((k) => ({
        itemType: 'kanji',
        itemId: k,
        keyword: k,
        source: 'kanjidic2',
        sourceVersion: 'x',
        license: 'CC BY-SA 4.0',
      })),
    };
    return tables;
  });

/** The same tables with every table's rows in another order. */
const pairArb = tablesArb.chain((tables) =>
  fc
    .record(
      Object.fromEntries(
        Object.entries(tables).map(([name, rows]) => [
          name,
          fc.shuffledSubarray(rows, { minLength: rows.length, maxLength: rows.length }),
        ]),
      ) as Record<string, fc.Arbitrary<Row[]>>,
    )
    .map((shuffled) => [tables, shuffled] as const),
);

describe('validation report determinism (AC 5)', () => {
  it('does not depend on the row order of any table', () => {
    fc.assert(
      fc.property(pairArb, ([tables, shuffled]) => {
        const strokeSvgs = new Set(['日', '生']);
        expect(validateRelease({ tables: shuffled, strokeSvgs })).toEqual(
          validateRelease({ tables, strokeSvgs }),
        );
      }),
    );
  });
});
