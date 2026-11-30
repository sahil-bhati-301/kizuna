/**
 * W02-3 AC 1-6: JmdictFurigana alignment -> word_kanji rows with phenomenon tags.
 * Owner answers (session 12): Q1 a, Q2 a, Q3 a, Q4 a, Q5 a. Expected values are hand-computed.
 *
 * Expected modules:
 *   apps/pipeline/src/domain/furigana/index.ts: parseFuriganaLine, alignWords
 *   apps/pipeline/src/import/alignment.ts:      importAlignment, serialiseAlignment
 *
 * Assumptions encoded here (see OPEN-Q notes in the handoff):
 * - A kun reading with okurigana matches when the kana after the kanji starts with the
 *   okurigana minus its last kana (D2, revised by the owner in session 17); a full okurigana
 *   match ranks first in Q5. A reading without okurigana matches on its stem alone.
 * - An exact (regular) match is preferred to a sound-changed one.
 * - `phenomena` counts rows; `tieBreaks` counts segments where more than one reading matched.
 *
 * Furigana lines are copied from content/sources/JmdictFurigana.txt (release 2026-11-25,
 * CC BY-SA, derived from JMdict, EDRDG) except those marked "synthetic". The readings are a
 * hand-picked KANJIDIC2 subset (CC BY-SA 4.0, EDRDG); `*` marks a non-Jōyō reading.
 * Regenerate the golden with UPDATE_GOLDEN=1 and review it against EXPECTED below.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { alignWords, parseFuriganaLine } from '../src/domain/furigana/index.ts';
import { importAlignment, serialiseAlignment } from '../src/import/alignment.ts';
import { stringify } from '../src/import/json.ts';

const at = (rel: string) => fileURLToPath(new URL(rel, import.meta.url));
const GOLDEN = at('./__golden__/alignment-import.json');

const PROVENANCE = {
  source: 'jmdict-furigana',
  sourceVersion: 'release 2026-11-25',
  license: 'CC BY-SA 4.0',
};
const VERSIONS = { furigana: 'JMdict 2026-11-24', ours: 'JMdict 2026-11-29' };
const KDIC = { source: 'kanjidic2', sourceVersion: 'test', license: 'CC BY-SA 4.0' };

type Kind = 'on' | 'kun' | 'nanori';
interface Reading {
  id: string;
  kanjiLiteral: string;
  kind: Kind;
  kana: string;
  okurigana: string | null;
  isJoyo: boolean;
  source: string;
  sourceVersion: string;
  license: string;
}

/** `生:kun:う.まれる*` -> reading row (stem う, okurigana まれる, not Jōyō). */
function reading(spec: string): Reading {
  const isJoyo = !spec.endsWith('*');
  const id = isJoyo ? spec : spec.slice(0, -1);
  const [kanjiLiteral, kind, marked] = id.split(':') as [string, Kind, string];
  const [stem, oku] = marked.replaceAll('-', '').split('.') as [string, string | undefined];
  return { id, kanjiLiteral, kind, kana: stem, okurigana: oku ?? null, isJoyo, ...KDIC };
}

const READINGS = [
  '人:on:じん',
  '人:on:にん',
  '人:kun:ひと',
  '学:on:がく',
  '学:kun:まな.ぶ',
  '校:on:こう',
  '出:on:しゅつ',
  '出:on:すい',
  '出:kun:で.る',
  '出:kun:だ.す',
  '発:on:はつ',
  '発:on:ほつ',
  '一:on:いち',
  '一:on:いつ',
  '一:kun:ひと',
  '一:kun:ひと.つ',
  '杯:on:はい',
  '杯:kun:さかずき',
  '大:on:だい',
  '大:on:たい',
  '大:kun:おお',
  '大:kun:おお.きい',
  '大:kun:おお.いに',
  '今:on:こん',
  '今:on:きん',
  '今:kun:いま',
  '日:on:にち',
  '日:on:じつ',
  '日:kun:ひ',
  '日:kun:か',
  '寿:on:じゅ',
  '寿:on:す*',
  '寿:on:しゅう*',
  '寿:kun:ことぶき',
  '寿:kun:ことぶ.く*',
  '司:on:し',
  '司:kun:つかさど.る*',
  '食:on:しょく',
  '食:on:じき',
  '食:kun:く.う',
  '食:kun:く.らう*',
  '食:kun:た.べる',
  '食:kun:は.む*',
  '生:on:せい',
  '生:on:しょう',
  '生:kun:い.きる',
  '生:kun:う.まれる',
  '生:kun:うま.れる*',
  '生:kun:う.む',
  '生:kun:なま',
  '生:kun:き',
  '手:on:しゅ',
  '手:kun:て',
  '紙:on:し',
  '紙:kun:かみ',
  '滅:on:めつ',
  '滅:kun:ほろ.びる',
  '滅:kun:ほろ.ぼす',
  '茶:on:ちゃ',
  '茶:on:さ',
  '寂:on:じゃく',
  '寂:on:せき',
  '寂:kun:さび',
  '寂:kun:さび.しい',
  '寂:kun:さび.れる',
  '新:on:しん',
  '新:kun:あたら.しい',
  '語:on:ご',
  '語:kun:かた.る',
  '山:on:さん',
  '山:kun:やま',
  '時:on:じ',
  '時:kun:とき',
  '石:on:せき',
  '石:on:しゃく',
  '石:kun:いし',
  '鹸:on:けん*',
  '角:on:かく',
  '角:kun:かど',
  '角:kun:つの',
  '三:on:さん',
  '三:kun:み',
  '北:on:ほく',
  '北:kun:きた',
  '極:on:きょく',
  '極:on:ごく',
  '甲:on:あ',
  '甲:kun:あ.い*', // Q5 step 1 (synthetic)
  '乙:on:あ*',
  '乙:kun:あ', // Q5 step 2 (synthetic)
  '丙:on:あ',
  '丙:kun:あ', // Q5 step 3 (synthetic)
  '火:kun:ひ',
  '火:kun:び', // regular before rendaku (synthetic)
  '丁:kun:あ.う*',
  '丁:kun:あ.い', // Q5 step 1, full before stem match (synthetic)
  '楽:on:がく',
  '楽:on:らく',
  '楽:kun:たの.しむ', // たの.しい left out: its stem matches too and Q5 step 4 would pick it
  '物:on:ぶつ',
  '物:on:もつ',
  '物:kun:もの',
].map(reading);

const literals = (rs: readonly Reading[]) => [...new Set(rs.map((r) => r.kanjiLiteral))];

interface Word {
  entSeq: number;
  headword: string;
  kana: string;
  headwordInfo: readonly string[];
}
const W = (entSeq: number, headword: string, kana: string, headwordInfo: string[] = []): Word => ({
  entSeq,
  headword,
  kana,
  headwordInfo,
});

interface Row {
  wordEntSeq: number;
  position: number;
  kanjiLiteral: string;
  readingId: string | null;
  surfaceKana: string | null;
  phenomenon: string;
}

function align(
  words: Word[],
  lines: string[],
  opts: { readings?: Reading[]; kanji?: string[] } = {},
) {
  const readings = opts.readings ?? READINGS;
  return alignWords({
    words,
    furigana: lines.map(parseFuriganaLine),
    kanji: (opts.kanji ?? literals(readings)).map((literal) => ({ literal })),
    readings,
    provenance: PROVENANCE,
    jmdictVersions: VERSIONS,
  });
}

type Short = [
  position: number,
  kanji: string,
  readingId: string | null,
  surface: string | null,
  phenomenon: string,
];
const rowsOf = (result: { rows: readonly Row[] }, entSeq: number): Short[] =>
  result.rows
    .filter((r) => r.wordEntSeq === entSeq)
    .sort((a, b) => a.position - b.position)
    .map((r) => [r.position, r.kanjiLiteral, r.readingId, r.surfaceKana, r.phenomenon]);

/** Align one word and return its rows. */
const one = (
  headword: string,
  kana: string,
  line: string | null,
  info: string[] = [],
  readings?: Reading[],
) => rowsOf(align([W(1, headword, kana, info)], line === null ? [] : [line], { readings }), 1);

describe('AC 1: one row per kanji character', () => {
  it('kana-only words give no rows and are not reported', () => {
    const result = align([W(1, 'すし', 'すし')], []);
    expect(result.rows).toEqual([]);
    expect(result.report.versionSkew).toEqual([]);
    expect(result.report.irregular).toEqual([]);
  });

  it('positions are code-point indices in the headword', () => {
    expect(one('お茶', 'おちゃ', 'お茶|おちゃ|1:ちゃ')).toEqual([
      [1, '茶', '茶:on:ちゃ', 'ちゃ', 'regular'],
    ]);
  });

  it('rows carry the word and the jmdict-furigana provenance', () => {
    const [row] = align([W(1358280, '茶', 'ちゃ')], ['茶|ちゃ|0:ちゃ']).rows;
    expect(row).toEqual({
      wordEntSeq: 1358280,
      position: 0,
      kanjiLiteral: '茶',
      readingId: '茶:on:ちゃ',
      surfaceKana: 'ちゃ',
      phenomenon: 'regular',
      ...PROVENANCE,
    });
  });
});

describe('AC 2: regular and okurigana', () => {
  it('on reading', () => {
    expect(one('寿司', 'すし', '寿司|すし|0:す;1:し')).toEqual([
      [0, '寿', '寿:on:す', 'す', 'regular'],
      [1, '司', '司:on:し', 'し', 'regular'],
    ]);
  });

  it('kun reading by stem, okurigana matching the text after the kanji', () => {
    expect(one('食べる', 'たべる', '食べる|たべる|0:た')).toEqual([
      [0, '食', '食:kun:た.べる', 'た', 'regular'],
    ]);
  });

  it('okurigana picks between readings with the same stem', () => {
    expect(one('生まれる', 'うまれる', '生まれる|うまれる|0:う')).toEqual([
      [0, '生', '生:kun:う.まれる', 'う', 'regular'],
    ]);
    expect(one('生む', 'うむ', '生む|うむ|0:う')).toEqual([
      [0, '生', '生:kun:う.む', 'う', 'regular'],
    ]);
  });

  it('D2: okurigana matches on its stem, without the last kana', () => {
    expect(one('楽しみ', 'たのしみ', '楽しみ|たのしみ|0:たの')).toEqual([
      [0, '楽', '楽:kun:たの.しむ', 'たの', 'regular'],
    ]);
    expect(one('生き物', 'いきもの', '生き物|いきもの|0:い;2:もの')).toEqual([
      [0, '生', '生:kun:い.きる', 'い', 'regular'],
      [2, '物', '物:kun:もの', 'もの', 'regular'],
    ]);
    expect(one('食べ物', 'たべもの', '食べ物|たべもの|0:た;2:もの')).toEqual([
      [0, '食', '食:kun:た.べる', 'た', 'regular'],
      [2, '物', '物:kun:もの', 'もの', 'regular'],
    ]);
  });

  it('D2: a segment matching a stem but not the okurigana stem is okurigana-mismatch', () => {
    const result = align([W(8, '滅ぶ', 'ほろぶ')], ['滅ぶ|ほろぶ|0:ほろ']);
    expect(rowsOf(result, 8)).toEqual([[0, '滅', null, 'ほろ', 'irregular']]);
    expect(result.report.irregular).toEqual([
      { wordEntSeq: 8, headword: '滅ぶ', kana: 'ほろぶ', reason: 'okurigana-mismatch' },
    ]);
  });

  it('katakana furigana is compared in hiragana', () => {
    expect(one('茶', 'チャ', '茶|チャ|0:チャ')).toEqual([
      [0, '茶', '茶:on:ちゃ', 'ちゃ', 'regular'],
    ]);
  });

  it('an exact match wins over a sound-changed one (synthetic)', () => {
    expect(one('火', 'び', '火|び|0:び')).toEqual([[0, '火', '火:kun:び', 'び', 'regular']]);
  });
});

describe('AC 3: rendaku and sokuon link the underlying reading', () => {
  it('rendaku: first kana voiced', () => {
    expect(one('手紙', 'てがみ', '手紙|てがみ|0:て;1:がみ')).toEqual([
      [0, '手', '手:kun:て', 'て', 'regular'],
      [1, '紙', '紙:kun:かみ', 'がみ', 'rendaku'],
    ]);
  });

  it('sokuon: final つ, ち, く, き become っ', () => {
    expect(one('出発', 'しゅっぱつ', '出発|しゅっぱつ|0:しゅっ;1:ぱつ')[0]).toEqual([
      0,
      '出',
      '出:on:しゅつ',
      'しゅっ',
      'sokuon',
    ]);
    expect(one('一杯', 'いっぱい', '一杯|いっぱい|0:いっ;1:ぱい')[0]).toEqual([
      0,
      '一',
      '一:on:いち',
      'いっ',
      'sokuon',
    ]);
    expect(one('学校', 'がっこう', '学校|がっこう|0:がっ;1:こう')[0]).toEqual([
      0,
      '学',
      '学:on:がく',
      'がっ',
      'sokuon',
    ]);
    expect(one('石鹸', 'せっけん', '石鹸|せっけん|0:せっ;1:けん')[0]).toEqual([
      0,
      '石',
      '石:on:せき',
      'せっ',
      'sokuon',
    ]);
  });

  it('Q1 a: h -> p counts as rendaku', () => {
    expect(one('出発', 'しゅっぱつ', '出発|しゅっぱつ|0:しゅっ;1:ぱつ')[1]).toEqual([
      1,
      '発',
      '発:on:はつ',
      'ぱつ',
      'rendaku',
    ]);
    expect(one('一杯', 'いっぱい', '一杯|いっぱい|0:いっ;1:ぱい')[1]).toEqual([
      1,
      '杯',
      '杯:on:はい',
      'ぱい',
      'rendaku',
    ]);
  });

  it('Q1 a: voicing plus sokuon on one kanji is rendaku (synthetic)', () => {
    expect(one('三角', 'さんがっ', '三角|さんがっ|0:さん;1:がっ')[1]).toEqual([
      1,
      '角',
      '角:on:かく',
      'がっ',
      'rendaku',
    ]);
    expect(one('北極', 'ぽっきょく', '北極|ぽっきょく|0:ぽっ;1:きょく')).toEqual([
      [0, '北', null, 'ぽっ', 'irregular'],
      [1, '極', '極:on:きょく', 'きょく', 'regular'],
    ]);
  });

  it('rendaku needs a preceding element: a word-initial voiced segment is irregular (synthetic)', () => {
    const result = align([W(8, '紙', 'がみ')], ['紙|がみ|0:がみ']);
    expect(rowsOf(result, 8)).toEqual([[0, '紙', null, 'がみ', 'irregular']]);
    expect(result.report.irregular).toEqual([
      { wordEntSeq: 8, headword: '紙', kana: 'がみ', reason: 'no-matching-reading' },
    ]);
    expect(one('発', 'ぱつ', '発|ぱつ|0:ぱつ')).toEqual([[0, '発', null, 'ぱつ', 'irregular']]);
    expect(one('学', 'がっ', '学|がっ|0:がっ')).toEqual([
      [0, '学', '学:on:がく', 'がっ', 'sokuon'],
    ]);
  });
});

describe('AC 4: jukujikun, ateji, irregular, 々', () => {
  it('Q2 a: every kanji in the span is jukujikun; the first row holds the span kana', () => {
    expect(one('大人', 'おとな', '大人|おとな|0-1:おとな')).toEqual([
      [0, '大', null, 'おとな', 'jukujikun'],
      [1, '人', null, null, 'jukujikun'],
    ]);
    expect(one('今日', 'きょう', '今日|きょう|0-1:きょう')).toEqual([
      [0, '今', null, 'きょう', 'jukujikun'],
      [1, '日', null, null, 'jukujikun'],
    ]);
  });

  it('Q2 a: a span followed by okurigana', () => {
    expect(one('大人しい', 'おとなしい', '大人しい|おとなしい|0-1:おとな')).toEqual([
      [0, '大', null, 'おとな', 'jukujikun'],
      [1, '人', null, null, 'jukujikun'],
    ]);
  });

  it('Q3 a: in an ateji form, matching kanji stay regular, the rest are ateji', () => {
    expect(one('寿司', 'すし', '寿司|すし|0:す;1:し', ['ateji'])).toEqual([
      [0, '寿', '寿:on:す', 'す', 'regular'],
      [1, '司', '司:on:し', 'し', 'regular'],
    ]);
    expect(one('滅茶', 'めちゃ', '滅茶|めちゃ|0:め;1:ちゃ', ['ateji'])).toEqual([
      [0, '滅', null, 'め', 'ateji'],
      [1, '茶', '茶:on:ちゃ', 'ちゃ', 'regular'],
    ]);
  });

  it('Q3 a: sound changes still apply in an ateji form', () => {
    expect(one('滅茶', 'めっちゃ', '滅茶|めっちゃ|0:めっ;1:ちゃ', ['ateji'])[0]).toEqual([
      0,
      '滅',
      '滅:on:めつ',
      'めっ',
      'sokuon',
    ]);
  });

  it('a segment matching no reading after sound changes is irregular, with a reason', () => {
    const result = align([W(7, '寂しい', 'さみしい')], ['寂しい|さみしい|0:さみ']);
    expect(rowsOf(result, 7)).toEqual([[0, '寂', null, 'さみ', 'irregular']]);
    expect(result.report.irregular).toEqual([
      { wordEntSeq: 7, headword: '寂しい', kana: 'さみしい', reason: 'no-matching-reading' },
    ]);
  });

  it('Q4 a: 々 takes the preceding kanji and its readings', () => {
    expect(one('人々', 'ひとびと', '人々|ひとびと|0:ひと;1:びと')).toEqual([
      [0, '人', '人:kun:ひと', 'ひと', 'regular'],
      [1, '人', '人:kun:ひと', 'びと', 'rendaku'],
    ]);
    expect(one('山々', 'やまやま', '山々|やまやま|0:やま;1:やま')).toEqual([
      [0, '山', '山:kun:やま', 'やま', 'regular'],
      [1, '山', '山:kun:やま', 'やま', 'regular'],
    ]);
    expect(one('時々', 'ときどき', '時々|ときどき|0:とき;1:どき')[1]).toEqual([
      1,
      '時',
      '時:kun:とき',
      'どき',
      'rendaku',
    ]);
  });
});

describe('AC 2 / Q5 a: multi-match tie-break, never input order', () => {
  const both = (headword: string, kana: string, line: string) => {
    const forward = align([W(1, headword, kana)], [line]);
    const backward = align([W(1, headword, kana)], [line], { readings: [...READINGS].reverse() });
    expect(rowsOf(backward, 1)).toEqual(rowsOf(forward, 1));
    expect(backward.report.tieBreaks).toBe(forward.report.tieBreaks);
    return forward;
  };

  it('1. the reading whose okurigana matches the following text (beats Jōyō and on)', () => {
    const r = both('甲い', 'あい', '甲い|あい|0:あ');
    expect(rowsOf(r, 1)).toEqual([[0, '甲', '甲:kun:あ.い', 'あ', 'regular']]);
    expect(r.report.tieBreaks).toBe(1);
  });

  it('1. a full okurigana match beats a stem match (beats Jōyō and lowest ID; synthetic)', () => {
    const r = both('丁う', 'あう', '丁う|あう|0:あ');
    expect(rowsOf(r, 1)).toEqual([[0, '丁', '丁:kun:あ.う', 'あ', 'regular']]);
    expect(r.report.tieBreaks).toBe(1);
  });

  it('2. then Jōyō over non-Jōyō (beats on over kun)', () => {
    const r = both('乙', 'あ', '乙|あ|0:あ');
    expect(rowsOf(r, 1)).toEqual([[0, '乙', '乙:kun:あ', 'あ', 'regular']]);
    expect(r.report.tieBreaks).toBe(1);
  });

  it('3. then on over kun (beats lowest ID)', () => {
    const r = both('丙', 'あ', '丙|あ|0:あ');
    expect(rowsOf(r, 1)).toEqual([[0, '丙', '丙:on:あ', 'あ', 'regular']]);
    expect(r.report.tieBreaks).toBe(1);
  });

  it('4. then the lowest reading ID (一 いち and いつ both give いっ)', () => {
    const r = both('一杯', 'いっぱい', '一杯|いっぱい|0:いっ;1:ぱい');
    expect(rowsOf(r, 1)[0]).toEqual([0, '一', '一:on:いち', 'いっ', 'sokuon']);
    expect(r.report.tieBreaks).toBe(1);
  });

  it('a single match is not a tie-break', () => {
    expect(
      align([W(1, '学校', 'がっこう')], ['学校|がっこう|0:がっ;1:こう']).report.tieBreaks,
    ).toBe(0);
  });
});

describe('AC 5: report', () => {
  it('lists kanji missing from the kanji rows, once each, by code point', () => {
    const result = align(
      [W(1, '鬱', 'うつ'), W(2, '鬱病', 'うつびょう'), W(3, '茶', 'ちゃ')],
      ['鬱|うつ|0:うつ', '鬱病|うつびょう|0:うつ;1:びょう', '茶|ちゃ|0:ちゃ'],
    );
    expect(result.report.missingKanji).toEqual(['病', '鬱']);
  });

  it('records both JMdict versions', () => {
    expect(align([], []).report.jmdictVersions).toEqual(VERSIONS);
  });

  it('counts every phenomenon, zeros included', () => {
    expect(align([], []).report.phenomena).toEqual({
      regular: 0,
      rendaku: 0,
      sokuon: 0,
      jukujikun: 0,
      ateji: 0,
      irregular: 0,
    });
  });
});

describe('AC 6: version skew is reported, not dropped', () => {
  it('a word whose text and reading pair is absent stays, irregular, and is listed', () => {
    const result = align(
      [W(20, '新語', 'しんご'), W(21, '今日', 'けふ'), W(22, '茶', 'ちゃ')],
      ['今日|きょう|0-1:きょう', '今日|こんにち|0:こん;1:にち', '茶|ちゃ|0:ちゃ'],
    );
    expect(result.report.versionSkew).toEqual([
      { wordEntSeq: 20, headword: '新語', kana: 'しんご' },
      { wordEntSeq: 21, headword: '今日', kana: 'けふ' },
    ]);
    expect(result.report.irregular).toEqual([
      { wordEntSeq: 20, headword: '新語', kana: 'しんご', reason: 'version-skew' },
      { wordEntSeq: 21, headword: '今日', kana: 'けふ', reason: 'version-skew' },
    ]);
    for (const seq of [20, 21]) {
      const rows = rowsOf(result, seq);
      expect(rows.map(([p]) => p)).toEqual([0, 1]);
      for (const [, , id, , phenomenon] of rows) {
        expect(id).toBeNull();
        expect(phenomenon).toBe('irregular');
      }
    }
  });
});

// ---- Golden: the seven golden pairs plus okurigana, rendaku, ateji and irregular cases ----

const BOM = String.fromCharCode(0xfeff);
const FURIGANA_TEXT = `${BOM}${[
  '人々|ひとびと|0:ひと;1:びと',
  '人々|にんにん|0:にん;1:にん',
  '学校|がっこう|0:がっ;1:こう',
  '出発|しゅっぱつ|0:しゅっ;1:ぱつ',
  '一杯|いっぱい|0:いっ;1:ぱい',
  '大人|おとな|0-1:おとな',
  '大人|たいじん|0:たい;1:じん',
  '今日|きょう|0-1:きょう',
  '今日|こんにち|0:こん;1:にち',
  '寿司|すし|0:す;1:し',
  '食べる|たべる|0:た',
  '生まれる|うまれる|0:う',
  '手紙|てがみ|0:て;1:がみ',
  '滅茶|めちゃ|0:め;1:ちゃ',
  '寂しい|さびしい|0:さび',
  '寂しい|さみしい|0:さみ',
].join('\n')}\n`;

// Deliberately not in ent_seq order.
const GOLDEN_WORDS: Word[] = [
  W(1000130, 'すし', 'すし'),
  W(1000060, '今日', 'きょう'),
  W(1000010, '人々', 'ひとびと'),
  W(1000110, '滅茶', 'めちゃ', ['ateji']),
  W(1000020, '学校', 'がっこう'),
  W(1000030, '出発', 'しゅっぱつ'),
  W(1000040, '一杯', 'いっぱい'),
  W(1000050, '大人', 'おとな'),
  W(1000070, '寿司', 'すし', ['ateji']),
  W(1000080, '食べる', 'たべる'),
  W(1000090, '生まれる', 'うまれる'),
  W(1000100, '手紙', 'てがみ'),
  W(1000120, '寂しい', 'さみしい'),
];

const R = (
  wordEntSeq: number,
  position: number,
  kanjiLiteral: string,
  readingId: string | null,
  surfaceKana: string | null,
  phenomenon: string,
) => ({ wordEntSeq, position, kanjiLiteral, readingId, surfaceKana, phenomenon, ...PROVENANCE });

const EXPECTED = {
  rows: [
    R(1000010, 0, '人', '人:kun:ひと', 'ひと', 'regular'),
    R(1000010, 1, '人', '人:kun:ひと', 'びと', 'rendaku'),
    R(1000020, 0, '学', '学:on:がく', 'がっ', 'sokuon'),
    R(1000020, 1, '校', '校:on:こう', 'こう', 'regular'),
    R(1000030, 0, '出', '出:on:しゅつ', 'しゅっ', 'sokuon'),
    R(1000030, 1, '発', '発:on:はつ', 'ぱつ', 'rendaku'),
    R(1000040, 0, '一', '一:on:いち', 'いっ', 'sokuon'),
    R(1000040, 1, '杯', '杯:on:はい', 'ぱい', 'rendaku'),
    R(1000050, 0, '大', null, 'おとな', 'jukujikun'),
    R(1000050, 1, '人', null, null, 'jukujikun'),
    R(1000060, 0, '今', null, 'きょう', 'jukujikun'),
    R(1000060, 1, '日', null, null, 'jukujikun'),
    R(1000070, 0, '寿', '寿:on:す', 'す', 'regular'),
    R(1000070, 1, '司', '司:on:し', 'し', 'regular'),
    R(1000080, 0, '食', '食:kun:た.べる', 'た', 'regular'),
    R(1000090, 0, '生', '生:kun:う.まれる', 'う', 'regular'),
    R(1000100, 0, '手', '手:kun:て', 'て', 'regular'),
    R(1000100, 1, '紙', '紙:kun:かみ', 'がみ', 'rendaku'),
    R(1000110, 0, '滅', null, 'め', 'ateji'),
    R(1000110, 1, '茶', '茶:on:ちゃ', 'ちゃ', 'regular'),
    R(1000120, 0, '寂', null, 'さみ', 'irregular'),
  ],
  report: {
    jmdictVersions: VERSIONS,
    phenomena: { regular: 8, rendaku: 4, sokuon: 3, jukujikun: 4, ateji: 1, irregular: 1 },
    irregular: [
      { wordEntSeq: 1000120, headword: '寂しい', kana: 'さみしい', reason: 'no-matching-reading' },
    ],
    missingKanji: [],
    tieBreaks: 2,
    versionSkew: [],
  },
};

const runImport = async (readings: Reading[] = READINGS, words: Word[] = GOLDEN_WORDS) =>
  importAlignment({
    words,
    furigana: FURIGANA_TEXT,
    kanji: literals(readings).map((literal) => ({ literal })),
    readings,
    provenance: PROVENANCE,
    jmdictVersions: VERSIONS,
  });

describe('golden (AC 3, 5)', () => {
  it('rows are sorted by word then position and match the hand-computed table', async () => {
    const result = await runImport();
    expect(result.rows).toEqual(EXPECTED.rows);
    expect(result.report).toEqual(EXPECTED.report);
  });

  it('serialises byte-identically to the golden file', async () => {
    const out = serialiseAlignment(await runImport());
    if (process.env.UPDATE_GOLDEN) writeFileSync(GOLDEN, out);
    const golden = readFileSync(GOLDEN, 'utf8');
    expect(out).toBe(golden);
    // Guard against a careless regeneration: the golden is the hand-computed table.
    expect(golden).toBe(`${stringify(EXPECTED)}\n`);
  });

  it('same inputs in another order give byte-identical output', async () => {
    const a = serialiseAlignment(await runImport());
    const b = serialiseAlignment(
      await runImport([...READINGS].reverse(), [...GOLDEN_WORDS].reverse()),
    );
    expect(b).toBe(a);
  });
});
