/**
 * W03-4 AC 1, 2, 3, 5: release validation rules (pipeline.md §3.3 "Validation rules, enforced in
 * CI"; content.md §3.1, §7.5). Pure: tables in, report out.
 *
 * Assumed API of `./index.ts` (implementer, match this):
 *   type Row = Readonly<Record<string, unknown>>;
 *   type Tables = Readonly<Record<string, readonly Row[]>>;   // release.tables, by table name
 *   const KANJI_RULES = ['keyword', 'core-reading', 'decomposition', 'stroke-svg'] as const;
 *   type KanjiRule = (typeof KANJI_RULES)[number];
 *   interface DroppedRow { table: string; key: string }   // rows removed by build.ts dropDangling (Q7)
 *   interface ValidateInput {
 *     tables: Tables; strokeSvgs: ReadonlySet<string>;   // KanjiVG bundle
 *     dropped?: readonly DroppedRow[];                   // default []
 *   }
 *   interface ValidationReport {
 *     kanjiFailures: { kanji: string; rules: KanjiRule[] }[];   // by code point; rules in KANJI_RULES order
 *     ruleCounts: Record<KanjiRule, number>;
 *     atomic: number;   // Q10: teachable kanji passing decomposition as atomic (SVG, no rows)
 *     keywords: { reviewed: number; draft: number; placeholder: number };   // Q1 b
 *     dangling: { table: string; key: string; field: string; missing: string }[];
 *     curriculumWords: { entSeq: number; headword: string; positions: number[] }[];   // Q2 a
 *     missingAlignedWord: { kanji: string; readingId: string }[];   // listed, not failed (Q8)
 *     dropped: DroppedRow[];   // Q7: listed, never fails CI; sorted by table, then key
 *   }
 *   function validateRelease(input: ValidateInput): ValidationReport;
 *   function summaryLines(report: ValidationReport): string[];   // <= 40 lines (AC 5)
 *   function ciVerdict(report, opts: { previous: Record<KanjiRule, number> | null; strict: boolean })
 *     : { ok: boolean; reasons: string[] };
 *   Q4 a + Q5: `previous` = the per-rule counts stored in the previous fingerprint; null = empty
 *   baseline (0.1.0), where only dangling references fail. Otherwise any single rule count that
 *   rises fails. Q6: `strict` fails on per-kanji failures and dangling references only;
 *   curriculum words, missing aligned words and dropped rows (Q7) never fail.
 * Row keys (`dangling[].key`) are the natural key fields joined by '|', as `rowKey` in
 * domain/diff: relation fromType|fromId|toType|toId|kind, word_kanji wordEntSeq|position,
 * sentence id, feature_tag itemType|itemId|tag.
 * Keyword status (Q1 b): source `kizuna-keywords` + sourceVersion `keywords-reviewed` = reviewed,
 * `keywords-draft` = draft; any other source (KANJIDIC2) = placeholder. All three pass.
 */
import { describe, expect, it } from 'vitest';
import { KANJI_RULES, ciVerdict, summaryLines, validateRelease } from './index.ts';
import type { ValidationReport } from './index.ts';

type Row = Readonly<Record<string, unknown>>;
type MutableTables = Record<string, Row[]>;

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
const empty = (): MutableTables => Object.fromEntries(TABLES.map((t) => [t, [] as Row[]]));

const KD = { source: 'kanjidic2', sourceVersion: '2026-331', license: 'CC BY-SA 4.0' };

const kanjiRow = (literal: string, isJoyo = true): Row => ({
  literal,
  codepoint: literal.codePointAt(0)!,
  isJoyo,
  meanings: [{ lang: 'en', text: literal }],
  ...KD,
});
const readingRow = (id: string, isCore: boolean, isPrimaryOfKind: boolean): Row => {
  const [kanjiLiteral, kind, kana] = id.split(':') as [string, string, string];
  return { id, kanjiLiteral, kind, kana, okurigana: null, isJoyo: true, isCore, isPrimaryOfKind };
};
const keywordRow = (itemId: string, status: 'draft' | 'reviewed' | 'placeholder'): Row =>
  status === 'placeholder'
    ? { itemType: 'kanji', itemId, keyword: `kw-${itemId}`, ...KD }
    : {
        itemType: 'kanji',
        itemId,
        keyword: `kw-${itemId}`,
        source: 'kizuna-keywords',
        sourceVersion: `keywords-${status}`,
        license: 'CC BY-SA 4.0',
      };
const word = (entSeq: number, headword: string, isCommon: boolean): Row => ({
  entSeq,
  headword,
  kana: 'かな',
  isCommon,
});
const wk = (
  wordEntSeq: number,
  position: number,
  kanjiLiteral: string,
  readingId: string | null,
  phenomenon = 'regular',
): Row => ({ wordEntSeq, position, kanjiLiteral, readingId, surfaceKana: null, phenomenon });

interface Omit {
  keyword?: boolean;
  coreReading?: boolean;
  decomposition?: boolean;
}

/** Adds a teachable kanji with every rule met unless omitted (stroke SVG: pass `strokeSvgs`). */
function addKanji(t: MutableTables, literal: string, omit: Omit = {}): void {
  t.kanji!.push(kanjiRow(literal));
  t.reading!.push(
    readingRow(`${literal}:on:あ`, omit.coreReading !== true, omit.coreReading !== true),
  );
  if (omit.keyword !== true) t.item_keyword!.push(keywordRow(literal, 'draft'));
  if (omit.decomposition !== true) {
    t.component!.push({ slug: literal, glyph: literal });
    t.kanji_component!.push({ kanjiLiteral: literal, componentSlug: literal, ord: 1, depth: 1 });
  }
}

/** A small consistent release: 日 本 今 (Jōyō), 鮨 (not Jōyō, has nothing). Everything passes. */
function base(): MutableTables {
  const t = empty();
  for (const k of ['日', '本', '今']) addKanji(t, k);
  t.kanji!.push(kanjiRow('鮨', false));
  t.reading!.push(readingRow('日:kun:ひ', true, true));
  t.word!.push(word(1, '日本', true), word(2, '日', true));
  t.word_kanji!.push(
    wk(1, 0, '日', '日:on:あ'),
    wk(1, 1, '本', '本:on:あ'),
    wk(2, 0, '日', '日:kun:ひ'),
  );
  t.reading!.push(readingRow('今:on:こん', false, false));
  t.sentence!.push({ id: '10', japanese: '日本', wordIds: [1, 2] });
  t.relation!.push({
    fromType: 'kanji',
    fromId: '日',
    toType: 'kanji',
    toId: '本',
    kind: 'visual',
  });
  t.feature_tag!.push(
    { itemType: 'kanji', itemId: '日', tag: 'strokes:4' },
    { itemType: 'word', itemId: '1', tag: 'phenomenon:regular' },
  );
  // 今 needs an aligned common word for its core primary reading 今:on:あ.
  t.word!.push(word(3, '今', true));
  t.word_kanji!.push(wk(3, 0, '今', '今:on:あ'));
  return t;
}
const SVGS = new Set(['日', '本', '今', '一', '二', '三']);
const run = (t: MutableTables, svgs: ReadonlySet<string> = SVGS): ValidationReport =>
  validateRelease({ tables: t, strokeSvgs: svgs });

describe('the passing fixture', () => {
  it('has no failure of any kind', () => {
    const r = run(base());
    expect(r.kanjiFailures).toEqual([]);
    expect(r.dangling).toEqual([]);
    expect(r.curriculumWords).toEqual([]);
    expect(r.missingAlignedWord).toEqual([]);
    expect(r.ruleCounts).toEqual({
      keyword: 0,
      'core-reading': 0,
      decomposition: 0,
      'stroke-svg': 0,
    });
  });

  it('names the four per-kanji rules in the documented order', () => {
    expect([...KANJI_RULES]).toEqual(['keyword', 'core-reading', 'decomposition', 'stroke-svg']);
  });
});

describe('per-kanji rules (AC 1): one fixture kanji per rule', () => {
  it('keyword: a teachable kanji with no item_keyword row fails', () => {
    const t = base();
    addKanji(t, '一', { keyword: true });
    expect(run(t).kanjiFailures).toEqual([{ kanji: '一', rules: ['keyword'] }]);
    expect(run(t).ruleCounts.keyword).toBe(1);
  });

  it('keyword (Q1 b): reviewed, draft and KANJIDIC2 placeholder all pass, and are counted', () => {
    const t = base();
    t.item_keyword = t.item_keyword!.filter((k) => k.itemId !== '本' && k.itemId !== '今');
    t.item_keyword.push(keywordRow('本', 'reviewed'), keywordRow('今', 'placeholder'));
    const r = run(t);
    expect(r.kanjiFailures).toEqual([]);
    expect(r.keywords).toEqual({ reviewed: 1, draft: 1, placeholder: 1 });
  });

  it('core-reading: a teachable kanji whose readings are all non-core fails', () => {
    const t = base();
    addKanji(t, '二', { coreReading: true });
    expect(run(t).kanjiFailures).toEqual([{ kanji: '二', rules: ['core-reading'] }]);
  });

  it('decomposition: a kanji with kanji_component rows passes and is not atomic', () => {
    const r = run(base());
    expect(r.kanjiFailures).toEqual([]);
    expect(r.atomic).toBe(0);
  });

  it('decomposition (Q10): a kanji with a stroke SVG and no sub-elements passes as atomic', () => {
    const t = base();
    addKanji(t, '三', { decomposition: true }); // 三 is in SVGS
    addKanji(t, '一', { decomposition: true }); // 一 is in SVGS
    const r = run(t);
    expect(r.kanjiFailures).toEqual([]);
    expect(r.ruleCounts.decomposition).toBe(0);
    expect(r.atomic).toBe(2);
  });

  it('decomposition (Q11): a kanji whose only rows were dropped is not atomic and fails', () => {
    const t = base();
    addKanji(t, '三', { decomposition: true }); // 三 is in SVGS; its KanjiVG rows were dropped
    const dropped = [
      { table: 'kanji_component', key: '三|2' },
      { table: 'kanji_component', key: '三|1' },
    ];
    const r = validateRelease({ tables: t, strokeSvgs: SVGS, dropped });
    expect(r.kanjiFailures).toEqual([{ kanji: '三', rules: ['decomposition'] }]);
    expect(r.ruleCounts.decomposition).toBe(1);
    expect(r.atomic).toBe(0);
    expect(r.dropped).toEqual([
      { table: 'kanji_component', key: '三|1' },
      { table: 'kanji_component', key: '三|2' },
    ]);
  });

  it('decomposition (Q10): a kanji with neither kanji_component rows nor a stroke SVG fails', () => {
    const t = base();
    addKanji(t, '六', { decomposition: true }); // 六 is not in SVGS
    const r = run(t);
    expect(r.kanjiFailures).toEqual([{ kanji: '六', rules: ['decomposition', 'stroke-svg'] }]);
    expect(r.ruleCounts.decomposition).toBe(1);
    expect(r.atomic).toBe(0);
  });

  it('stroke-svg: a teachable kanji missing from the KanjiVG bundle fails', () => {
    const t = base();
    addKanji(t, '四');
    expect(run(t).kanjiFailures).toEqual([{ kanji: '四', rules: ['stroke-svg'] }]);
  });

  it('lists every failed rule of one kanji, and sorts kanji by code point', () => {
    const t = base();
    addKanji(t, '五', { keyword: true, coreReading: true, decomposition: true });
    addKanji(t, '一', { keyword: true });
    const r = run(t);
    expect(r.kanjiFailures).toEqual([
      { kanji: '一', rules: ['keyword'] },
      { kanji: '五', rules: ['keyword', 'core-reading', 'decomposition', 'stroke-svg'] },
    ]);
    expect(r.ruleCounts).toEqual({
      keyword: 2,
      'core-reading': 1,
      decomposition: 1,
      'stroke-svg': 1,
    });
  });

  it('checks only teachable (Jōyō) kanji', () => {
    const r = run(base());
    expect(r.kanjiFailures.map((f) => f.kanji)).not.toContain('鮨');
  });
});

describe('dangling references (AC 2)', () => {
  it('lists a relation edge that points at a missing kanji, with its row key', () => {
    const t = base();
    t.relation!.push({
      fromType: 'kanji',
      fromId: '日',
      toType: 'kanji',
      toId: '丸',
      kind: 'visual',
    });
    t.relation!.push({
      fromType: 'kanji',
      fromId: '丸',
      toType: 'kanji',
      toId: '本',
      kind: 'visual',
    });
    const r = run(t);
    expect(r.dangling).toHaveLength(2);
    expect(r.dangling).toEqual(
      expect.arrayContaining([
        { table: 'relation', key: 'kanji|日|kanji|丸|visual', field: 'toId', missing: '丸' },
        { table: 'relation', key: 'kanji|丸|kanji|本|visual', field: 'fromId', missing: '丸' },
      ]),
    );
  });

  it('lists word_kanji rows whose word, kanji or reading is missing', () => {
    const t = base();
    t.word_kanji!.push(
      wk(99, 0, '日', '日:on:あ'),
      wk(2, 1, '丸', null, 'irregular'),
      wk(1, 2, '日', '日:on:じつ'),
    );
    const r = run(t);
    expect(r.dangling).toEqual(
      expect.arrayContaining([
        { table: 'word_kanji', key: '99|0', field: 'wordEntSeq', missing: '99' },
        { table: 'word_kanji', key: '2|1', field: 'kanjiLiteral', missing: '丸' },
        { table: 'word_kanji', key: '1|2', field: 'readingId', missing: '日:on:じつ' },
      ]),
    );
  });

  it('does not count a null readingId as dangling', () => {
    const t = base();
    t.word_kanji!.push(wk(1, 2, '日', null, 'irregular'));
    expect(run(t).dangling).toEqual([]);
  });

  it('lists a sentence word link to a missing word', () => {
    const t = base();
    t.sentence!.push({ id: '11', japanese: '日', wordIds: [1, 77] });
    expect(run(t).dangling).toEqual([
      { table: 'sentence', key: '11', field: 'wordIds', missing: '77' },
    ]);
  });

  it('lists a feature tag on a missing kanji or word', () => {
    const t = base();
    t.feature_tag!.push(
      { itemType: 'kanji', itemId: '丸', tag: 'strokes:3' },
      { itemType: 'word', itemId: '55', tag: 'phenomenon:regular' },
    );
    const r = run(t);
    expect(r.dangling).toHaveLength(2);
    expect(r.dangling).toEqual(
      expect.arrayContaining([
        { table: 'feature_tag', key: 'kanji|丸|strokes:3', field: 'itemId', missing: '丸' },
        { table: 'feature_tag', key: 'word|55|phenomenon:regular', field: 'itemId', missing: '55' },
      ]),
    );
  });
});

describe('curriculum words (AC 3, Q2 a)', () => {
  it('lists an is_common word with a Jōyō kanji and an irregular position', () => {
    const t = base();
    t.word!.push(word(4, '本日', true));
    t.word_kanji!.push(wk(4, 0, '本', null, 'irregular'), wk(4, 1, '日', '日:on:あ'));
    expect(run(t).curriculumWords).toEqual([{ entSeq: 4, headword: '本日', positions: [0] }]);
  });

  it('passes jukujikun and ateji positions without a reading', () => {
    const t = base();
    t.word!.push(word(5, '今日', true), word(6, '日本', true));
    t.word_kanji!.push(
      wk(5, 0, '今', null, 'jukujikun'),
      wk(5, 1, '日', null, 'jukujikun'),
      wk(6, 0, '日', null, 'ateji'),
      wk(6, 1, '本', '本:on:あ'),
    );
    expect(run(t).curriculumWords).toEqual([]);
  });

  it('ignores words that are not is_common', () => {
    const t = base();
    t.word!.push(word(7, '本日', false));
    t.word_kanji!.push(wk(7, 0, '本', null, 'irregular'), wk(7, 1, '日', null, 'irregular'));
    expect(run(t).curriculumWords).toEqual([]);
  });

  it('ignores common words with no Jōyō kanji', () => {
    const t = base();
    t.word!.push(word(8, '鮨', true));
    t.word_kanji!.push(wk(8, 0, '鮨', null, 'irregular'));
    expect(run(t).curriculumWords).toEqual([]);
  });

  it('is reported, not a per-kanji failure', () => {
    const t = base();
    t.word!.push(word(4, '本日', true));
    t.word_kanji!.push(wk(4, 0, '本', null, 'irregular'), wk(4, 1, '日', '日:on:あ'));
    expect(run(t).kanjiFailures).toEqual([]);
  });
});

describe('core primary reading has an aligned curriculum word (AC 3)', () => {
  it('lists a kanji whose core primary reading has no aligned curriculum word, without failing it', () => {
    const t = base();
    // 日:on:あ and 本:on:あ are core and primary; their only word (日本) is no longer common.
    t.word = t.word!.map((w) => (w.entSeq === 1 ? { ...w, isCommon: false } : w));
    const r = run(t);
    expect(r.missingAlignedWord).toEqual([
      { kanji: '日', readingId: '日:on:あ' },
      { kanji: '本', readingId: '本:on:あ' },
    ]);
    expect(r.kanjiFailures).toEqual([]);
  });

  it('Q8: a common word that fails the curriculum-word rule does not satisfy it', () => {
    const t = base();
    // Word 1 (日本) gains an irregular position, so it fails Q2 a; it was the only word on
    // 日:on:あ and 本:on:あ.
    t.word_kanji!.push(wk(1, 2, '今', null, 'irregular'));
    const r = run(t);
    expect(r.curriculumWords).toEqual([{ entSeq: 1, headword: '日本', positions: [2] }]);
    expect(r.missingAlignedWord).toEqual([
      { kanji: '日', readingId: '日:on:あ' },
      { kanji: '本', readingId: '本:on:あ' },
    ]);
  });

  it('Q8: a passing curriculum word with a row on the reading satisfies it, jukujikun elsewhere allowed', () => {
    const t = base();
    t.word_kanji!.push(wk(1, 2, '今', null, 'irregular'));
    t.word!.push(word(6, '今本', true));
    t.word_kanji!.push(wk(6, 0, '今', null, 'jukujikun'), wk(6, 1, '本', '本:on:あ'));
    expect(run(t).missingAlignedWord).toEqual([{ kanji: '日', readingId: '日:on:あ' }]);
  });

  it('Q8: a passing curriculum word without a row on that reading does not satisfy it', () => {
    const t = base();
    t.word_kanji!.push(wk(1, 2, '今', null, 'irregular'));
    t.word!.push(word(6, '本', true));
    t.word_kanji!.push(wk(6, 0, '本', null, 'ateji'));
    expect(run(t).missingAlignedWord).toContainEqual({ kanji: '本', readingId: '本:on:あ' });
  });

  it('does not ask for a word for a non-core or non-primary reading', () => {
    const t = base();
    t.reading!.push(readingRow('日:on:じつ', true, false), readingRow('本:kun:もと', false, false));
    expect(run(t).missingAlignedWord).toEqual([]);
  });
});

describe('rows dropped by the build (Q7)', () => {
  it('lists the dropped row keys, sorted, and does not count them as dangling', () => {
    const dropped = [
      { table: 'word_kanji', key: '9|0' },
      { table: 'kanji_component', key: '日|3' },
      { table: 'kanji_component', key: '日|2' },
    ];
    const r = validateRelease({ tables: base(), strokeSvgs: SVGS, dropped });
    expect(r.dropped).toEqual([
      { table: 'kanji_component', key: '日|2' },
      { table: 'kanji_component', key: '日|3' },
      { table: 'word_kanji', key: '9|0' },
    ]);
    expect(r.dangling).toEqual([]);
  });

  it('defaults to an empty list', () => {
    expect(run(base()).dropped).toEqual([]);
  });
});

describe('summary (AC 5)', () => {
  it('has at most 40 lines: counts per rule and at most 20 failing kanji', () => {
    const t = base();
    const failing = Array.from({ length: 30 }, (_, i) => String.fromCodePoint(0x4e00 + 0x100 + i));
    for (const k of failing) addKanji(t, k, { keyword: true });
    const svgs = new Set([...SVGS, ...failing]);
    const lines = summaryLines(run(t, svgs));
    expect(lines.length).toBeLessThanOrEqual(40);
    expect(lines.some((l) => /keyword\D+30\b/.test(l))).toBe(true);
    for (const rule of ['core-reading', 'decomposition', 'stroke-svg'])
      expect(lines.some((l) => l.includes(rule))).toBe(true);
    const named = failing.filter((k) => lines.some((l) => l.includes(k)));
    expect(named.length).toBe(20);
  });
});

describe('CI verdict (Q4 a)', () => {
  const zero = { keyword: 0, 'core-reading': 0, decomposition: 0, 'stroke-svg': 0 };

  it('fails on any dangling reference, even without --strict', () => {
    const t = base();
    t.sentence!.push({ id: '11', japanese: '日', wordIds: [77] });
    expect(ciVerdict(run(t), { previous: zero, strict: false }).ok).toBe(false);
  });

  it('passes when per-kanji failure counts do not rise against the previous release', () => {
    const t = base();
    addKanji(t, '一', { keyword: true });
    const report = run(t);
    expect(ciVerdict(report, { previous: { ...zero, keyword: 1 }, strict: false }).ok).toBe(true);
    expect(ciVerdict(report, { previous: { ...zero, keyword: 5 }, strict: false }).ok).toBe(true);
  });

  it('fails when a per-kanji failure count rises, and names the rule', () => {
    const t = base();
    addKanji(t, '一', { keyword: true });
    const v = ciVerdict(run(t), { previous: zero, strict: false });
    expect(v.ok).toBe(false);
    expect(v.reasons.join('\n')).toContain('keyword');
  });

  it('--strict fails on any per-kanji failure', () => {
    const t = base();
    addKanji(t, '一', { keyword: true });
    expect(ciVerdict(run(t), { previous: { ...zero, keyword: 9 }, strict: true }).ok).toBe(false);
  });

  it('Q5: against the empty baseline (previous null) per-kanji failures do not fail', () => {
    const t = base();
    addKanji(t, '一', { keyword: true });
    addKanji(t, '四');
    expect(ciVerdict(run(t), { previous: null, strict: false }).ok).toBe(true);
  });

  it('Q5: against the empty baseline a dangling reference still fails', () => {
    const t = base();
    t.sentence!.push({ id: '11', japanese: '日', wordIds: [77] });
    const v = ciVerdict(run(t), { previous: null, strict: false });
    expect(v.ok).toBe(false);
  });

  it('Q5: fails when any one rule count rises, even if the others fall', () => {
    const t = base();
    addKanji(t, '一', { keyword: true });
    addKanji(t, '二', { keyword: true });
    const v = ciVerdict(run(t), {
      previous: { keyword: 1, 'core-reading': 0, decomposition: 5, 'stroke-svg': 5 },
      strict: false,
    });
    expect(v.ok).toBe(false);
    expect(v.reasons.join('\n')).toContain('keyword');
  });

  it('Q6: --strict does not fail on curriculum-word failures', () => {
    const t = base();
    t.word!.push(word(4, '本日', true));
    t.word_kanji!.push(wk(4, 0, '本', null, 'irregular'), wk(4, 1, '日', '日:on:あ'));
    const report = run(t);
    expect(report.curriculumWords).not.toEqual([]);
    expect(ciVerdict(report, { previous: zero, strict: true }).ok).toBe(true);
    expect(ciVerdict(report, { previous: null, strict: true }).ok).toBe(true);
  });

  it('Q6: --strict fails on a dangling reference', () => {
    const t = base();
    t.sentence!.push({ id: '11', japanese: '日', wordIds: [77] });
    expect(ciVerdict(run(t), { previous: null, strict: true }).ok).toBe(false);
  });

  it('Q7: dropped rows never fail CI, with or without --strict', () => {
    const report = validateRelease({
      tables: base(),
      strokeSvgs: SVGS,
      dropped: [{ table: 'kanji_component', key: '日|2' }],
    });
    expect(ciVerdict(report, { previous: null, strict: false }).ok).toBe(true);
    expect(ciVerdict(report, { previous: zero, strict: true }).ok).toBe(true);
  });

  it('--strict passes a clean release, and kanji listed for a missing aligned word do not fail it', () => {
    expect(ciVerdict(run(base()), { previous: zero, strict: true }).ok).toBe(true);
    const t = base();
    t.word = t.word!.map((w) => (w.entSeq === 1 ? { ...w, isCommon: false } : w));
    const report = run(t);
    expect(report.missingAlignedWord).not.toEqual([]);
    expect(ciVerdict(report, { previous: zero, strict: true }).ok).toBe(true);
  });
});
