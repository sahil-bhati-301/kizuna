/**
 * W02-3 test plan, property: positions are unique per word and point at a kanji character of the
 * headword; every non-null reading ID exists and belongs to its row's kanji; replacing each kanji
 * of the headword by its surface kana gives the word's reading wherever no jukujikun span is
 * involved; the result never depends on input order (Q5 a).
 *
 * Expected module: apps/pipeline/src/domain/furigana/index.ts (parseFuriganaLine, alignWords).
 * Inputs are synthetic: random kanji readings, words built from kanji, 々 and kana, segments that
 * either use a reading of their kanji or random kana, optional two-kanji spans, and some words
 * left out of the furigana list (version skew).
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { alignWords, parseFuriganaLine } from '../src/domain/furigana/index.ts';

const PROVENANCE = { source: 'jmdict-furigana', sourceVersion: 'test', license: 'CC BY-SA 4.0' };
const VERSIONS = { furigana: 'a', ours: 'b' };
const KANJI = Array.from('一二三四五六七八');
const SYL = Array.from(
  'あいうえおかきくけこさしすせそたちつてとなにぬねのまみむめもやゆよらりるれろわ',
);
const HAN = /^\p{Script=Han}$/u;

const kana = (min: number, max: number) =>
  fc.array(fc.constantFrom(...SYL), { minLength: min, maxLength: max }).map((a) => a.join(''));

const readingsArb = fc
  .tuple(
    ...KANJI.map((k) =>
      fc
        .uniqueArray(
          fc.record({ kind: fc.constantFrom('on', 'kun'), kana: kana(1, 3), isJoyo: fc.boolean() }),
          {
            minLength: 1,
            maxLength: 3,
            selector: (r) => `${r.kind}:${r.kana}`,
          },
        )
        .map((rs) =>
          rs.map((r) => ({
            id: `${k}:${r.kind}:${r.kana}`,
            kanjiLiteral: k,
            kind: r.kind,
            kana: r.kana,
            okurigana: null,
            isJoyo: r.isJoyo,
            source: 'kanjidic2',
            sourceVersion: 'test',
            license: 'CC BY-SA 4.0',
          })),
        ),
    ),
  )
  .map((groups) => groups.flat());

type Token =
  | { t: 'kanji'; k: string; useReading: number | null; noise: string }
  | { t: 'iter'; useReading: number | null; noise: string }
  | { t: 'kana'; s: string };

const tokenArb: fc.Arbitrary<Token> = fc.oneof(
  fc.record({
    t: fc.constant('kanji' as const),
    k: fc.constantFrom(...KANJI),
    useReading: fc.option(fc.nat(5), { nil: null }),
    noise: kana(1, 3),
  }),
  fc.record({
    t: fc.constant('iter' as const),
    useReading: fc.option(fc.nat(5), { nil: null }),
    noise: kana(1, 3),
  }),
  fc.record({ t: fc.constant('kana' as const), s: kana(1, 2) }),
);

const wordSpecArb = fc.record({
  tokens: fc.array(tokenArb, { minLength: 1, maxLength: 5 }),
  span: fc.boolean(),
  inFurigana: fc.oneof(
    { weight: 4, arbitrary: fc.constant(true) },
    { weight: 1, arbitrary: fc.constant(false) },
  ),
});

interface Built {
  entSeq: number;
  headword: string;
  kana: string;
  line: string | null;
  jukujikun: boolean;
}

function build(
  spec: { tokens: Token[]; span: boolean; inFurigana: boolean },
  entSeq: number,
  readings: readonly { kanjiLiteral: string; kana: string }[],
): Built {
  let headword = '';
  let reading = '';
  let prev: string | null = null;
  const segs: { start: number; end: number; kana: string }[] = [];
  let pos = 0;
  for (const tok of spec.tokens) {
    if (tok.t === 'kana') {
      headword += tok.s;
      reading += tok.s;
      pos += Array.from(tok.s).length;
      prev = null;
      continue;
    }
    if (tok.t === 'iter' && prev === null) continue; // 々 only after a kanji
    const lit: string = tok.t === 'kanji' ? tok.k : (prev as string);
    const own = readings.filter((r) => r.kanjiLiteral === lit);
    const seg =
      tok.useReading === null || own.length === 0
        ? tok.noise
        : own[tok.useReading % own.length]!.kana;
    headword += tok.t === 'kanji' ? tok.k : '々';
    reading += seg;
    segs.push({ start: pos, end: pos, kana: seg });
    pos += 1;
    prev = lit;
  }
  let jukujikun = false;
  if (spec.span) {
    const i = segs.findIndex((s, j) => j + 1 < segs.length && segs[j + 1]!.start === s.end + 1);
    if (i >= 0) {
      const a = segs[i]!;
      const b = segs[i + 1]!;
      segs.splice(i, 2, { start: a.start, end: b.end, kana: a.kana + b.kana });
      jukujikun = true;
    }
  }
  const fmt = (s: { start: number; end: number; kana: string }) =>
    `${s.start === s.end ? s.start : `${s.start}-${s.end}`}:${s.kana}`;
  const line =
    segs.length > 0 && spec.inFurigana ? `${headword}|${reading}|${segs.map(fmt).join(';')}` : null;
  return { entSeq, headword, kana: reading, line, jukujikun };
}

const caseArb = readingsArb.chain((readings) =>
  fc.uniqueArray(wordSpecArb, { minLength: 1, maxLength: 8 }).map((specs) => ({
    readings,
    words: specs
      .map((s, i) => build(s, 1000 + i, readings))
      .filter(
        (w, i, all) => all.findIndex((x) => x.headword === w.headword && x.kana === w.kana) === i,
      ),
  })),
);

type Case = { readings: { id: string; kanjiLiteral: string }[]; words: Built[] };

function run(c: Case, reverse = false) {
  const { readings, words } = c;
  const ws = words.map((w) => ({
    entSeq: w.entSeq,
    headword: w.headword,
    kana: w.kana,
    headwordInfo: [],
  }));
  const lines = words.flatMap((w) => (w.line === null ? [] : [w.line])).map(parseFuriganaLine);
  const rev = <T>(a: readonly T[]) => (reverse ? [...a].reverse() : a);
  return alignWords({
    words: rev(ws),
    furigana: rev(lines),
    kanji: rev(KANJI.map((literal) => ({ literal }))),
    readings: rev(readings),
    provenance: PROVENANCE,
    jmdictVersions: VERSIONS,
  });
}

interface Row {
  wordEntSeq: number;
  position: number;
}
const byKey = (rows: readonly Row[]) =>
  [...rows].sort((a, b) => a.wordEntSeq - b.wordEntSeq || a.position - b.position);

describe('alignment invariants (property)', () => {
  it('one row per kanji character; positions unique and pointing at a kanji', () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        const result = run(c);
        for (const w of c.words) {
          const chars = Array.from(w.headword);
          const rows = result.rows.filter((r: Row) => r.wordEntSeq === w.entSeq);
          const positions = rows.map((r: Row) => r.position);
          expect(new Set(positions).size).toBe(positions.length);
          for (const p of positions) expect(chars[p]).toMatch(HAN);
          expect(rows).toHaveLength(chars.filter((ch) => HAN.test(ch)).length);
        }
      }),
    );
  });

  it('every non-null reading ID exists and belongs to its row kanji', () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        const ids = new Map(c.readings.map((r) => [r.id, r.kanjiLiteral]));
        for (const row of run(c).rows) {
          if (row.readingId === null) continue;
          expect(ids.has(row.readingId)).toBe(true);
          expect(ids.get(row.readingId)).toBe(row.kanjiLiteral);
        }
      }),
    );
  });

  it('surface kana in place of each kanji rebuilds the reading (no jukujikun, not skewed)', () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        const result = run(c);
        for (const w of c.words) {
          if (w.line === null || w.jukujikun) continue;
          const chars = Array.from(w.headword);
          for (const row of result.rows.filter((r: Row) => r.wordEntSeq === w.entSeq))
            chars[row.position] = row.surfaceKana ?? '';
          expect(chars.join('')).toBe(w.kana);
        }
      }),
    );
  });

  it('kanji rows never mention 々; it maps onto the preceding kanji (Q4 a)', () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        for (const row of run(c).rows) expect(KANJI).toContain(row.kanjiLiteral);
      }),
    );
  });

  it('words absent from the furigana list are reported as skew, never dropped', () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        const result = run(c);
        const skewed = c.words
          .filter((w) => w.line === null && Array.from(w.headword).some((ch) => HAN.test(ch)))
          .map((w) => w.entSeq)
          .sort((a, b) => a - b);
        expect(result.report.versionSkew.map((s: { wordEntSeq: number }) => s.wordEntSeq)).toEqual(
          skewed,
        );
      }),
    );
  });

  it('input order never changes the rows or the report (Q5 a)', () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        const a = run(c);
        const b = run(c, true);
        expect(byKey(b.rows)).toEqual(byKey(a.rows));
        expect(b.report).toEqual(a.report);
      }),
    );
  });
});
