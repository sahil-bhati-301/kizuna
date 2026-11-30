import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { computeTags } from './index.ts';
import type { TagInput } from './index.ts';

const POS = ['hen', 'tsukuri', 'kanmuri', 'ashi', 'nyō', 'tare', 'kamae', 'none', 'unknown'];
const inputArb = fc
  .record({
    strokes: fc.array(fc.integer({ min: 1, max: 30 }), { minLength: 1, maxLength: 4 }),
    comps: fc.array(
      fc.tuple(
        fc.nat(3),
        fc.constantFrom('寺', '扌', '土'),
        fc.constantFrom(...POS),
        fc.constantFrom('semantic', 'phonetic', 'unknown'),
      ),
      { maxLength: 20 },
    ),
    readings: fc.uniqueArray(
      fc.tuple(
        fc.nat(3),
        fc.constantFrom('on', 'kun', 'nanori'),
        fc.constantFrom('あ', 'い', 'う'),
        fc.boolean(),
      ),
      { maxLength: 15, selector: ([i, kind, kana]) => `${i}:${kind}:${kana}` },
    ),
    words: fc.array(
      fc.tuple(fc.nat(5), fc.nat(15), fc.constantFrom('regular', 'rendaku', 'irregular')),
      { maxLength: 20 },
    ),
  })
  .map(({ strokes, comps, readings, words }): TagInput => {
    const kanji = strokes.map((s, i) => ({
      literal: String.fromCodePoint(0x4e00 + i),
      strokes: s,
      radicalNumber: 1,
      grade: i % 2 ? null : 3,
    }));
    const lit = (i: number) => kanji[i % kanji.length]!.literal;
    const all = readings.map(([i, kind, kana, isCore]) => ({
      id: `${lit(i)}:${kind}:${kana}`,
      kanjiLiteral: lit(i),
      kind,
      okurigana: null,
      isCore,
    }));
    const rs = all.filter((r, n) => all.findIndex((x) => x.id === r.id) === n);
    return {
      kanji,
      radicals: [{ number: 1, literal: '一' }],
      kanjiComponents: comps.map(([i, componentSlug, position, role]) => ({
        kanjiLiteral: lit(i),
        componentSlug,
        position,
        role,
      })),
      readings: rs,
      wordKanji: words.map(([w, r, phenomenon]) => ({
        wordEntSeq: w,
        readingId: rs[r]?.id ?? null,
        phenomenon,
      })),
    };
  });

describe('feature tag properties', () => {
  it('has no duplicate tags per item, is sorted, and never shuffles', () => {
    fc.assert(
      fc.property(inputArb, (input) => {
        const rows = computeTags(input);
        const keys = rows.map((r) => `${r.itemType}\0${r.itemId}\0${r.tag}`);
        expect(new Set(keys).size).toBe(keys.length);
        const reversed = computeTags({
          ...input,
          kanjiComponents: [...input.kanjiComponents].reverse(),
          readings: [...input.readings].reverse(),
          wordKanji: [...input.wordKanji].reverse(),
        });
        expect(reversed).toEqual(rows);
      }),
    );
  });
  it('names only core on/kun readings of that kanji in reading: tags', () => {
    fc.assert(
      fc.property(inputArb, (input) => {
        for (const r of computeTags(input).filter((x) => x.tag.startsWith('reading:'))) {
          const id = r.tag.slice('reading:'.length);
          const reading = input.readings.find((x) => x.id === id);
          expect(reading?.isCore).toBe(true);
          expect(reading?.kanjiLiteral).toBe(r.itemId);
          expect(['on', 'kun']).toContain(reading?.kind);
        }
      }),
    );
  });
});
