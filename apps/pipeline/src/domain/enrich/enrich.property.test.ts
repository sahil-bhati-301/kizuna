import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { enrichReadings } from './index.ts';

const kanjiArb = fc.constantFrom('生', '日', '人');
const kindArb = fc.constantFrom('on', 'kun', 'nanori');
const PHEN = ['regular', 'rendaku', 'sokuon', 'jukujikun', 'ateji', 'irregular'];

const inputArb = fc
  .tuple(
    fc.uniqueArray(
      fc.tuple(kanjiArb, kindArb, fc.constantFrom('あ', 'い', 'う', 'え'), fc.boolean()),
      {
        maxLength: 14,
        selector: ([k, kind, kana]) => `${k}:${kind}:${kana}`,
      },
    ),
    fc.array(fc.tuple(fc.nat(8), fc.nat(13), fc.constantFrom(...PHEN)), { maxLength: 40 }),
    fc.uniqueArray(fc.nat(8), { maxLength: 9 }),
  )
  .map(([rs, rowSpecs, common]) => {
    const readings = rs.map(([k, kind, kana, isJoyo]) => ({
      id: `${k}:${kind}:${kana}`,
      kanjiLiteral: k,
      kind,
      isJoyo,
    }));
    const rows = rowSpecs.map(([w, i, phenomenon]) => ({
      wordEntSeq: w,
      readingId: readings.length === 0 || i >= readings.length ? null : readings[i]!.id,
      phenomenon,
    }));
    return { readings, rows, commonWords: new Set(common) };
  });

describe('enrichment properties', () => {
  it('has at most one primary per kanji and kind, never nanori, always core', () => {
    fc.assert(
      fc.property(inputArb, (input) => {
        const seen = new Set<string>();
        for (const x of enrichReadings(input).readings) {
          if (!x.isPrimaryOfKind) continue;
          const key = `${x.kanjiLiteral}:${x.kind}`;
          expect(seen.has(key)).toBe(false);
          seen.add(key);
          expect(x.kind).not.toBe('nanori');
          expect(x.isCore).toBe(true);
        }
      }),
    );
  });
  it('is_core implies is_joyo', () => {
    fc.assert(
      fc.property(inputArb, (input) => {
        for (const x of enrichReadings(input).readings) if (x.isCore) expect(x.isJoyo).toBe(true);
      }),
    );
  });
  it('weights are in 0-1 and sum to 1 per kanji, or are all 0', () => {
    fc.assert(
      fc.property(inputArb, (input) => {
        const sums = new Map<string, number>();
        for (const x of enrichReadings(input).readings) {
          expect(x.usageWeight).toBeGreaterThanOrEqual(0);
          expect(x.usageWeight).toBeLessThanOrEqual(1);
          sums.set(x.kanjiLiteral, (sums.get(x.kanjiLiteral) ?? 0) + x.usageWeight);
        }
        for (const s of sums.values()) expect(s === 0 || Math.abs(s - 1) < 1e-9).toBe(true);
      }),
    );
  });
});
