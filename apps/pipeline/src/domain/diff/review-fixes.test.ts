/** W03-4 review fixes: Q12 removed core readings; `compareKeys` is a total order. */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { compareKeys, diffReleases, fingerprint } from './index.ts';

type Row = Readonly<Record<string, unknown>>;
const release = (semver: string, tables: Record<string, Row[]>) => ({
  manifest: { semver },
  tables,
});
const kanji = (literal: string): Row => ({ literal, codepoint: literal.codePointAt(0)! });
const reading = (id: string, isCore: boolean): Row => {
  const [kanjiLiteral, kind, kana] = id.split(':') as [string, string, string];
  return { id, kanjiLiteral, kind, kana, isCore, isPrimaryOfKind: false };
};

describe('core-lost (Q12)', () => {
  it('lists a core reading removed while its kanji stays', () => {
    const a = release('1', {
      kanji: [kanji('生')],
      reading: [reading('生:kun:なま', true), reading('生:on:せい', true)],
    });
    const b = release('2', { kanji: [kanji('生')], reading: [reading('生:on:せい', true)] });
    const d = diffReleases(fingerprint(a), fingerprint(b));
    expect(d.meaningChanges).toEqual([{ type: 'core-lost', readingId: '生:kun:なま' }]);
    expect(d.tables.find((t) => t.table === 'reading')).toMatchObject({ removed: 1 });
  });

  it('does not list a removed reading that was not core', () => {
    const a = release('1', { kanji: [kanji('生')], reading: [reading('生:kun:なま', false)] });
    const b = release('2', { kanji: [kanji('生')], reading: [] });
    expect(diffReleases(fingerprint(a), fingerprint(b)).meaningChanges).toEqual([]);
  });
});

describe('compareKeys', () => {
  it('orders integer parts before text parts (the reviewer case is consistent)', () => {
    expect(['1a', '10', '2'].sort(compareKeys)).toEqual(['2', '10', '1a']);
    expect(compareKeys('2', '1a')).toBeLessThan(0);
    expect(compareKeys('01', '1')).not.toBe(0);
  });

  it('is a total order: antisymmetric, transitive, zero only for equal keys', () => {
    const part = fc.oneof(
      fc.nat(30).map(String),
      fc.constantFrom('0', '01', '1a', 'a', '日', 'kvg:x'),
    );
    const key = fc.array(part, { minLength: 1, maxLength: 3 }).map((p) => p.join('|'));
    fc.assert(
      fc.property(key, key, key, (a, b, c) => {
        // Sum, not negation: -Math.sign(0) is -0, which Object.is treats as unequal to 0.
        expect(Math.sign(compareKeys(a, b)) + Math.sign(compareKeys(b, a))).toBe(0);
        expect(compareKeys(a, b) === 0).toBe(a === b);
        if (compareKeys(a, b) < 0 && compareKeys(b, c) < 0)
          expect(compareKeys(a, c)).toBeLessThan(0);
      }),
    );
  });
});
