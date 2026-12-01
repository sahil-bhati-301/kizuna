/**
 * W03-4 test plan, property: a release diffed with itself has zero changes; added + kept = new
 * row count per table (and removed + kept = old row count).
 *
 * Assumed API of `./index.ts`: `fingerprint(release)`, `diffReleases(prev, next)`,
 * `EMPTY_FINGERPRINT` (see diff.test.ts for the shapes).
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { EMPTY_FINGERPRINT, diffReleases, fingerprint } from './index.ts';

type Row = Readonly<Record<string, unknown>>;

const TABLES = [
  'radical',
  'kanji',
  'component',
  'kanji_component',
  'reading',
  'word',
  'word_kanji',
  'sentence',
  'relation',
  'feature_tag',
  'item_keyword',
];
const KANJI = ['日', '本', '生', '人'];

const releaseArb = (semver: string) =>
  fc
    .record({
      kanji: fc.uniqueArray(fc.tuple(fc.constantFrom(...KANJI), fc.integer({ min: 1, max: 3 })), {
        maxLength: 4,
        selector: ([k]) => k,
      }),
      readings: fc.uniqueArray(
        fc.tuple(
          fc.constantFrom(...KANJI),
          fc.constantFrom('on', 'kun'),
          fc.constantFrom('あ', 'い', 'う'),
          fc.boolean(),
          fc.boolean(),
          fc.constantFrom(0, 0.5, 1),
        ),
        { maxLength: 12, selector: ([k, kind, kana]) => `${k}:${kind}:${kana}` },
      ),
      words: fc.uniqueArray(fc.integer({ min: 1, max: 6 }), { maxLength: 6 }),
      wk: fc.uniqueArray(
        fc.tuple(
          fc.integer({ min: 1, max: 6 }),
          fc.nat(2),
          fc.constantFrom(...KANJI),
          fc.constantFrom(null, '日:on:あ', '本:kun:い'),
          fc.constantFrom('regular', 'rendaku', 'irregular'),
        ),
        { maxLength: 12, selector: ([e, p]) => `${e}|${p}` },
      ),
      tags: fc.uniqueArray(fc.tuple(fc.constantFrom(...KANJI), fc.constantFrom('a', 'b')), {
        maxLength: 6,
        selector: ([k, t]) => `${k}${t}`,
      }),
    })
    .map((g) => {
      const tables: Record<string, Row[]> = Object.fromEntries(TABLES.map((t) => [t, []]));
      tables.kanji = g.kanji.map(([literal, grade]) => ({
        literal,
        codepoint: literal.codePointAt(0)!,
        grade,
      }));
      tables.reading = g.readings.map(([k, kind, kana, isCore, isPrimaryOfKind, usageWeight]) => ({
        id: `${k}:${kind}:${kana}`,
        kanjiLiteral: k,
        kind,
        kana,
        isCore,
        isPrimaryOfKind,
        usageWeight,
      }));
      tables.word = g.words.map((entSeq) => ({ entSeq, headword: `w${entSeq}` }));
      tables.word_kanji = g.wk.map(
        ([wordEntSeq, position, kanjiLiteral, readingId, phenomenon]) => ({
          wordEntSeq,
          position,
          kanjiLiteral,
          readingId,
          phenomenon,
        }),
      );
      tables.feature_tag = g.tags.map(([itemId, tag]) => ({ itemType: 'kanji', itemId, tag }));
      return { manifest: { semver }, tables };
    });

describe('release diff properties', () => {
  it('a release diffed with itself has zero changes', () => {
    fc.assert(
      fc.property(releaseArb('1.0.0'), (r) => {
        const d = diffReleases(fingerprint(r), fingerprint(r));
        for (const t of d.tables) {
          expect(t.added).toBe(0);
          expect(t.removed).toBe(0);
          expect(t.changed).toBe(0);
          expect(t.kept).toBe(r.tables[t.table]!.length);
        }
        expect(d.meaningChanges).toEqual([]);
      }),
    );
  });

  it('added + kept = new row count, removed + kept = old row count, changed <= kept', () => {
    fc.assert(
      fc.property(releaseArb('1.0.0'), releaseArb('1.1.0'), (prev, next) => {
        const d = diffReleases(fingerprint(prev), fingerprint(next));
        expect(d.tables.map((t) => t.table)).toEqual(TABLES);
        for (const t of d.tables) {
          expect(t.added + t.kept).toBe(next.tables[t.table]!.length);
          expect(t.removed + t.kept).toBe(prev.tables[t.table]!.length);
          expect(t.changed).toBeLessThanOrEqual(t.kept);
        }
      }),
    );
  });

  it('against the empty baseline every row is added', () => {
    fc.assert(
      fc.property(releaseArb('0.1.0'), (r) => {
        const d = diffReleases(EMPTY_FINGERPRINT, fingerprint(r));
        for (const t of d.tables) expect(t.added).toBe(r.tables[t.table]!.length);
        expect(d.meaningChanges).toEqual([]);
      }),
    );
  });
});
