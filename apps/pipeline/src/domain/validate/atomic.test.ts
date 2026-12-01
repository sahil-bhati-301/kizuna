/** W03-4 review fix (Q10, Q11): atomic means KanjiVG has no sub-elements, as the build reports. */
import { describe, expect, it } from 'vitest';
import { validateRelease } from './index.ts';

type Row = Readonly<Record<string, unknown>>;

/** Teachable 一 and 三 with a keyword, a core reading and a stroke SVG, but no component rows. */
function tables(): Record<string, Row[]> {
  const lit = ['一', '三'];
  return {
    kanji: lit.map((literal) => ({ literal, codepoint: literal.codePointAt(0)!, isJoyo: true })),
    reading: lit.map((k) => ({ id: `${k}:on:a`, kanjiLiteral: k, kind: 'on', isCore: true })),
    item_keyword: lit.map((k) => ({ itemType: 'kanji', itemId: k, keyword: k, source: 'x' })),
    kanji_component: [],
    component: [],
  };
}
const SVGS = new Set(['一', '三']);

describe('atomic kanji from the KanjiVG sub-element set', () => {
  it('fails a kanji that KanjiVG decomposes but whose rows are missing and were not dropped', () => {
    const r = validateRelease({
      tables: tables(),
      strokeSvgs: SVGS,
      kanjivgDecomposed: new Set(['三']),
    });
    expect(r.kanjiFailures).toEqual([{ kanji: '三', rules: ['decomposition'] }]);
    expect(r.atomic).toBe(1);
  });

  it('passes a kanji with no KanjiVG sub-elements as atomic', () => {
    const r = validateRelease({ tables: tables(), strokeSvgs: SVGS, kanjivgDecomposed: new Set() });
    expect(r.kanjiFailures).toEqual([]);
    expect(r.atomic).toBe(2);
  });

  it('is not atomic without a stroke SVG', () => {
    const r = validateRelease({
      tables: tables(),
      strokeSvgs: new Set(['一']),
      kanjivgDecomposed: new Set(),
    });
    expect(r.kanjiFailures).toEqual([{ kanji: '三', rules: ['decomposition', 'stroke-svg'] }]);
    expect(r.atomic).toBe(1);
  });
});
