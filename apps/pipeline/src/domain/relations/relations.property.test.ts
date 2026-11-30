/** W03-1 property tests (test plan): weights in [0, 1], symmetry, caps, teach-set endpoints, IDF monotonicity. */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { computeRelations } from './index.ts';
import type { RelationInput, RelationRow, RelKanjiComponent } from './index.ts';

const k = (i: number) => String.fromCodePoint(0x4e00 + i);
const POS = ['hen', 'tsukuri', 'kanmuri', 'ashi', 'none'];
const SLUGS = ['口', '木', '日', '寺', '青', '土', '扌', '氵'];
const ON = ['せい', 'ぜい', 'じ', 'し', 'とく', 'たい'];

const inputArb: fc.Arbitrary<RelationInput> = fc
  .record({
    strokes: fc.array(fc.integer({ min: 1, max: 30 }), { minLength: 2, maxLength: 14 }),
    teachMask: fc.array(fc.boolean(), { minLength: 14, maxLength: 14 }),
    comps: fc.array(
      fc.tuple(
        fc.nat(13),
        fc.constantFrom(...SLUGS),
        fc.constantFrom(...POS),
        fc.constantFrom('semantic', 'phonetic', 'unknown'),
        fc.integer({ min: 1, max: 3 }),
      ),
      { maxLength: 40 },
    ),
    readings: fc.array(fc.tuple(fc.nat(13), fc.constantFrom(...ON), fc.boolean()), {
      maxLength: 20,
    }),
    curated: fc.array(fc.tuple(fc.nat(15), fc.nat(15)), { maxLength: 4 }),
  })
  .map(({ strokes, teachMask, comps, readings, curated }) => {
    const kanji = strokes.map((s, i) => ({ literal: k(i), strokes: s, isJoyo: true }));
    const lit = (i: number) => kanji[i % kanji.length]!.literal;
    const kanjiComponents: RelKanjiComponent[] = comps.map(
      ([i, slug, position, role, depth], n) => ({
        kanjiLiteral: lit(i),
        componentSlug: slug,
        position,
        role,
        depth,
        ord: n + 1,
      }),
    );
    const teachSet = kanji.filter((_, i) => teachMask[i]).map((x) => x.literal);
    return {
      kanji,
      teachSet,
      // The first slugs link to input kanji (series heads); the rest have no kanji.
      components: SLUGS.map((slug, i) => ({
        slug,
        kanjiLiteral: i < kanji.length ? lit(i) : null,
      })),
      kanjiComponents,
      readings: readings.map(([i, kana, isJoyo]) => ({
        kanjiLiteral: lit(i),
        kind: 'on',
        kana,
        isJoyo,
      })),
      // Indices beyond the input name kanji outside the teach set.
      curatedVisual: curated.map(([a, b]) => ({ a: k(a), b: k(b), reason: 'r', author: 't' })),
    };
  });

const partners = (rows: readonly RelationRow[], kind: string, x: string, origin?: string) =>
  new Set(
    rows
      .filter((r) => r.kind === kind && (origin === undefined || r.origin === origin))
      .filter((r) => r.fromId === x || r.toId === x)
      .map((r) => (r.fromId === x ? r.toId : r.fromId)),
  );

describe('relations properties (W03-1)', () => {
  it('weights lie in [0, 1]', () => {
    fc.assert(
      fc.property(inputArb, (input) => {
        for (const r of computeRelations(input)) {
          expect(Number.isFinite(r.weight)).toBe(true);
          expect(r.weight).toBeGreaterThanOrEqual(0);
          expect(r.weight).toBeLessThanOrEqual(1);
        }
      }),
    );
  });

  it('every endpoint is in the teach set and there are no self-edges', () => {
    fc.assert(
      fc.property(inputArb, (input) => {
        const teach = new Set(input.teachSet);
        for (const r of computeRelations(input)) {
          expect(teach.has(r.fromId)).toBe(true);
          expect(teach.has(r.toId)).toBe(true);
          expect(r.fromId).not.toBe(r.toId);
        }
      }),
    );
  });

  it('shares_component is symmetric: undirected, one row per pair, order-independent', () => {
    fc.assert(
      fc.property(inputArb, (input) => {
        const a = computeRelations(input).filter((r) => r.kind === 'shares_component');
        const reversed = computeRelations({
          ...input,
          kanji: [...input.kanji].reverse(),
          kanjiComponents: [...input.kanjiComponents].reverse(),
          teachSet: [...input.teachSet].reverse(),
        }).filter((r) => r.kind === 'shares_component');
        const key = (r: RelationRow) => [r.fromId, r.toId].sort().join('|');
        const keys = a.map(key);
        expect(new Set(keys).size).toBe(keys.length);
        for (const r of a) expect(r.directed).toBe(false);
        expect(new Map(reversed.map((r) => [key(r), r.weight]))).toEqual(
          new Map(a.map((r) => [key(r), r.weight])),
        );
      }),
    );
  });

  it('shares_component keeps weight ≥ 0.15 and at most 20 edges per kanji', () => {
    fc.assert(
      fc.property(inputArb, (input) => {
        const rows = computeRelations(input);
        for (const r of rows.filter((r) => r.kind === 'shares_component'))
          expect(r.weight).toBeGreaterThanOrEqual(0.15);
        for (const x of input.teachSet)
          expect(partners(rows, 'shares_component', x).size).toBeLessThanOrEqual(20);
      }),
    );
  });

  it('at most 10 computed visual_similar edges per kanji (curated pairs aside)', () => {
    fc.assert(
      fc.property(inputArb, (input) => {
        const rows = computeRelations(input);
        for (const x of input.teachSet)
          expect(partners(rows, 'visual_similar', x, 'computed').size).toBeLessThanOrEqual(10);
      }),
    );
  });

  it('every curated pair inside the teach set survives as origin curated', () => {
    fc.assert(
      fc.property(inputArb, (input) => {
        const rows = computeRelations(input);
        const teach = new Set(input.teachSet);
        for (const { a, b } of input.curatedVisual) {
          if (a === b || !teach.has(a) || !teach.has(b)) continue;
          const e = rows.filter(
            (r) =>
              r.kind === 'visual_similar' &&
              ((r.fromId === a && r.toId === b) || (r.fromId === b && r.toId === a)),
          );
          expect(e).toHaveLength(1);
          expect(e[0]!.origin).toBe('curated');
        }
      }),
    );
  });

  it('output does not depend on input order', () => {
    // A random permutation of every input list (fast-check shuffles, not just reversal).
    const perm = <T>(xs: readonly T[]) =>
      fc.shuffledSubarray([...xs], { minLength: xs.length, maxLength: xs.length });
    const pairArb = inputArb.chain((input) =>
      fc
        .record({
          kanji: perm(input.kanji),
          teachSet: perm(input.teachSet),
          kanjiComponents: perm(input.kanjiComponents),
          readings: perm(input.readings),
          components: perm(input.components),
          curatedVisual: perm(input.curatedVisual),
        })
        .map((shuffled): [RelationInput, RelationInput] => [input, { ...input, ...shuffled }]),
    );
    fc.assert(
      fc.property(pairArb, ([input, shuffled]) => {
        expect(JSON.stringify(computeRelations(shuffled))).toBe(
          JSON.stringify(computeRelations(input)),
        );
      }),
    );
  });

  it('a rarer shared component gives a higher shares_component weight (AC 1)', () => {
    // Pairs (A, B) and (C, D) each share one component, c1 in df1 kanji and c2 in df2 kanji;
    // each of A–D also has one unique component. Weight = idf(c) ÷ (idf(c) + 2 ln N).
    fc.assert(
      fc.property(fc.integer({ min: 2, max: 15 }), fc.integer({ min: 2, max: 15 }), (df1, df2) => {
        const N = 300;
        const kanji = Array.from({ length: N }, (_, i) => ({
          literal: k(i),
          strokes: 5,
          isJoyo: true,
        }));
        const kc: RelKanjiComponent[] = [];
        const put = (i: number, slug: string) =>
          kc.push({
            kanjiLiteral: k(i),
            componentSlug: slug,
            position: 'none',
            role: 'unknown',
            depth: 1,
            ord: kc.length + 1,
          });
        // A = 0, B = 1 share c1; C = 2, D = 3 share c2; fillers from 10 and 30.
        for (const [i, slug] of [
          [0, 'c1'],
          [1, 'c1'],
          [2, 'c2'],
          [3, 'c2'],
        ] as const)
          put(i, slug);
        for (let j = 0; j < df1 - 2; j++) put(10 + j, 'c1');
        for (let j = 0; j < df2 - 2; j++) put(30 + j, 'c2');
        for (const i of [0, 1, 2, 3]) put(i, `u${i}`);
        const rows = computeRelations({
          kanji,
          teachSet: kanji.map((x) => x.literal),
          components: [],
          kanjiComponents: kc,
          readings: [],
          curatedVisual: [],
        });
        const w = (a: string, b: string) =>
          rows.find(
            (r) =>
              r.kind === 'shares_component' &&
              ((r.fromId === a && r.toId === b) || (r.fromId === b && r.toId === a)),
          )?.weight;
        const wAB = w(k(0), k(1));
        const wCD = w(k(2), k(3));
        const expected = (df: number) => Math.log(N / df) / (Math.log(N / df) + 2 * Math.log(N));
        expect(wAB).toBeCloseTo(expected(df1), 9);
        expect(wCD).toBeCloseTo(expected(df2), 9);
        if (df1 < df2) expect(wAB!).toBeGreaterThan(wCD!);
        if (df1 === df2) expect(wAB).toBe(wCD);
      }),
      { numRuns: 30 },
    );
  });
});
