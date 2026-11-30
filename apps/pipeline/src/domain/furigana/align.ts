/**
 * Headword alignment → word_kanji rows (W02-3 AC 1-6; pipeline.md §3.3 Alignment, content.md
 * §3.1 word_kanji). Pure: no I/O; output order never depends on input order.
 *
 * Owner answers (WP OPEN-Q, session 12) and derived decisions (session 17):
 * - Q1 a: h → p counts as `rendaku`; a kanji with both a voicing change and sokuon is `rendaku`.
 * - Q2 a: a span over several kanji gives each kanji a `jukujikun` row with no reading; the first
 *   row holds the span's kana, the others null.
 * - Q3 a / D5: in an ateji-tagged headword, kanji whose segment matches a reading keep their
 *   phenomenon, the rest are `ateji` with no reading; a multi-kanji span is `ateji` (Q2 shape).
 * - Q4 a: 々 takes the preceding kanji's literal and readings.
 * - Q5 a: among readings that match at the same level (exact before sound-changed), prefer the one
 *   whose okurigana matches the following text, then Jōyō, then on over kun, then the lowest ID.
 * - D2 (revised, session 17): a reading with okurigana matches when the text after the kanji
 *   starts with the okurigana minus its last kana (しむ → し, so 楽しみ, 生き物, 食べ物 match; a
 *   one-kana okurigana always matches). A full okurigana match ranks first in Q5.
 * - D3: a word whose text and reading pair is not in JmdictFurigana (version skew) keeps one
 *   `irregular` row per kanji, reading and surface kana null.
 * - D4: a kanji missing from the `kanji` rows still gets its row, `irregular`, reason
 *   `missing-kanji`.
 * Choices not fixed by the WP (reported for owner confirmation):
 * - Rendaku of ち/つ also accepts じ/ず, as modern kana spelling writes most of them
 *   (世界中 せかいじゅう, 稲妻 いなずま).
 * - Sokuon needs a reading of two kana or more.
 * - Reason `okurigana-mismatch` separates segments that match a reading's stem but not its
 *   okurigana stem (D2) from `no-matching-reading`.
 */
import type { NewWordKanji } from '@kizuna/content';
import { nfc, toHiragana } from '../normalise/index.ts';
import type { FuriganaEntry, FuriganaSegment } from './parse.ts';

export const PHENOMENA = [
  'regular',
  'rendaku',
  'sokuon',
  'jukujikun',
  'ateji',
  'irregular',
] as const;
export type Phenomenon = (typeof PHENOMENA)[number];

export type IrregularReason =
  'missing-kanji' | 'no-matching-reading' | 'no-segment' | 'okurigana-mismatch' | 'version-skew';

export interface Provenance {
  readonly source: string;
  readonly sourceVersion: string;
  readonly license: string;
}

export interface AlignWord {
  readonly entSeq: number;
  readonly headword: string;
  readonly kana: string;
  /** The headword's ke_inf codes (D1); `ateji` triggers Q3. */
  readonly headwordInfo: readonly string[];
}

export interface AlignReading {
  readonly id: string;
  readonly kanjiLiteral: string;
  readonly kind: string;
  /** Stem in hiragana, no markers. */
  readonly kana: string;
  readonly okurigana: string | null;
  readonly isJoyo: boolean;
}

export interface JmdictVersions {
  /** The JMdict that JmdictFurigana was built from. */
  readonly furigana: string;
  /** The JMdict our word rows come from. */
  readonly ours: string;
}

export interface AlignInput {
  readonly words: readonly AlignWord[];
  readonly furigana: readonly FuriganaEntry[];
  readonly kanji: readonly { readonly literal: string }[];
  readonly readings: readonly AlignReading[];
  readonly provenance: Provenance;
  readonly jmdictVersions: JmdictVersions;
}

export interface WordKanjiRow extends Provenance {
  readonly wordEntSeq: number;
  /** Code-point index in the headword. */
  readonly position: number;
  readonly kanjiLiteral: string;
  readonly readingId: string | null;
  /** Hiragana. */
  readonly surfaceKana: string | null;
  readonly phenomenon: Phenomenon;
}

// Compile-time check: the rows fit the content insert type.
type Assignable<T, U extends T> = U;
export type WordKanjiRowFitsSchema = Assignable<NewWordKanji, WordKanjiRow>;

export interface WordRef {
  readonly wordEntSeq: number;
  readonly headword: string;
  readonly kana: string;
}

export interface IrregularWord extends WordRef {
  readonly reason: IrregularReason;
}

export interface AlignmentReport {
  readonly jmdictVersions: JmdictVersions;
  /** Rows per phenomenon, zeros included. */
  readonly phenomena: Readonly<Record<Phenomenon, number>>;
  /** One entry per word and reason, by ent_seq then reason. */
  readonly irregular: readonly IrregularWord[];
  /** Kanji absent from the `kanji` rows, once each, by code point. */
  readonly missingKanji: readonly string[];
  /** Segments where Q5 had to choose between several matching readings. */
  readonly tieBreaks: number;
  /** Words whose text and reading pair JmdictFurigana lacks, by ent_seq. */
  readonly versionSkew: readonly WordRef[];
}

export interface AlignResult {
  /** Sorted by word, then position. */
  readonly rows: readonly WordKanjiRow[];
  readonly report: AlignmentReport;
}

const HAN = /^\p{Script=Han}$/u;
const ITERATION = '々';

/** Voiced forms of a first kana (Q1 a: h also gives p; ち/つ also give じ/ず). */
const VOICED: Readonly<Record<string, readonly string[]>> = {
  か: ['が'], き: ['ぎ'], く: ['ぐ'], け: ['げ'], こ: ['ご'],
  さ: ['ざ'], し: ['じ'], す: ['ず'], せ: ['ぜ'], そ: ['ぞ'],
  た: ['だ'], ち: ['ぢ', 'じ'], つ: ['づ', 'ず'], て: ['で'], と: ['ど'],
  は: ['ば', 'ぱ'], ひ: ['び', 'ぴ'], ふ: ['ぶ', 'ぷ'], へ: ['べ', 'ぺ'], ほ: ['ぼ', 'ぽ'],
}; // prettier-ignore
const SOKUON_FINAL: ReadonlySet<string> = new Set(['つ', 'ち', 'く', 'き']);

interface Variant {
  readonly kana: string;
  /** 0 exact, 1 one sound change, 2 voicing plus sokuon. */
  readonly level: number;
  readonly phenomenon: Phenomenon;
}

/**
 * The surface forms a reading stem can take, with their phenomenon. Rendaku needs a preceding
 * element, so a word-initial segment (`initial`) gets no voiced variants; sokuon still applies.
 */
function variants(stem: string, initial: boolean): Variant[] {
  const out: Variant[] = [{ kana: stem, level: 0, phenomenon: 'regular' }];
  const chars = Array.from(stem);
  const first = chars[0];
  const voiced = initial || first === undefined ? [] : (VOICED[first] ?? []);
  const rest = chars.slice(1).join('');
  for (const v of voiced) out.push({ kana: v + rest, level: 1, phenomenon: 'rendaku' });
  if (chars.length >= 2 && SOKUON_FINAL.has(chars.at(-1) as string)) {
    const cut = chars.slice(0, -1);
    out.push({ kana: `${cut.join('')}っ`, level: 1, phenomenon: 'sokuon' });
    for (const v of voiced) {
      out.push({ kana: `${v}${cut.slice(1).join('')}っ`, level: 2, phenomenon: 'rendaku' });
    }
  }
  return out;
}

function compareCodePoints(a: string, b: string): number {
  const x = Array.from(a);
  const y = Array.from(b);
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = (x[i] as string).codePointAt(0)! - (y[i] as string).codePointAt(0)!;
    if (d !== 0) return d;
  }
  return x.length - y.length;
}

const KIND_ORDER: Readonly<Record<string, number>> = { on: 0, kun: 1, nanori: 2 };

interface Candidate {
  readonly reading: AlignReading;
  readonly level: number;
  readonly phenomenon: Phenomenon;
  /** The whole okurigana follows the kanji (Q5 step 1); a D2 stem-only match is false. */
  readonly okuriganaMatched: boolean;
}

/** D2: the okurigana minus its last kana, the part a conjugated or nominalised form keeps. */
function okuriganaStem(okurigana: string): string {
  return Array.from(okurigana).slice(0, -1).join('');
}

/** Q5 a: full okurigana match, Jōyō, on before kun, lowest ID (after the match level). */
function compareCandidates(a: Candidate, b: Candidate): number {
  return (
    a.level - b.level ||
    Number(b.okuriganaMatched) - Number(a.okuriganaMatched) ||
    Number(b.reading.isJoyo) - Number(a.reading.isJoyo) ||
    (KIND_ORDER[a.reading.kind] ?? 3) - (KIND_ORDER[b.reading.kind] ?? 3) ||
    compareCodePoints(a.reading.id, b.reading.id)
  );
}

type Match =
  | { readonly kind: 'match'; readonly best: Candidate; readonly tieBreak: boolean }
  | { readonly kind: 'none'; readonly reason: 'no-matching-reading' | 'okurigana-mismatch' };

/**
 * Matches one kanji's segment kana against its readings (AC 2, AC 3, D2, Q5). `initial`: the
 * segment starts the headword, so rendaku does not apply.
 */
function matchSegment(
  kana: string,
  following: string,
  initial: boolean,
  readings: readonly AlignReading[],
): Match {
  const candidates: Candidate[] = [];
  let stemOnly = false;
  for (const reading of readings) {
    const oku = reading.okurigana === null ? null : toHiragana(reading.okurigana);
    const hasOku = oku !== null && oku !== '';
    const okOk = !hasOku || following.startsWith(okuriganaStem(oku));
    for (const v of variants(toHiragana(reading.kana), initial)) {
      if (v.kana !== kana) continue;
      if (!okOk) {
        stemOnly = true;
        continue;
      }
      candidates.push({
        reading,
        level: v.level,
        phenomenon: v.phenomenon,
        okuriganaMatched: hasOku && following.startsWith(oku),
      });
      break; // a reading's variants are distinct; keep its first (lowest-level) one
    }
  }
  if (candidates.length === 0) {
    return { kind: 'none', reason: stemOnly ? 'okurigana-mismatch' : 'no-matching-reading' };
  }
  candidates.sort(compareCandidates);
  const best = candidates[0] as Candidate;
  const sameLevel = candidates.filter((c) => c.level === best.level).length;
  return { kind: 'match', best, tieBreak: sameLevel > 1 };
}

const keyOf = (text: string, reading: string) => `${nfc(text)}|${nfc(reading)}`;
const segmentsKey = (e: FuriganaEntry) =>
  e.segments.map((s) => `${s.start}-${s.end}:${s.kana}`).join(';');

/** Text/reading pair → entry; duplicates resolve to the lowest segment list, not file order. */
function indexFurigana(entries: readonly FuriganaEntry[]): Map<string, FuriganaEntry> {
  const index = new Map<string, FuriganaEntry>();
  for (const e of entries) {
    const key = keyOf(e.text, e.reading);
    const prev = index.get(key);
    if (prev === undefined || compareCodePoints(segmentsKey(e), segmentsKey(prev)) < 0) {
      index.set(key, e);
    }
  }
  return index;
}

/** Each character's kanji literal: a Han character itself, 々 the preceding one's (Q4 a). */
function literalsOf(chars: readonly string[]): (string | null)[] {
  const out: (string | null)[] = [];
  for (const [i, ch] of chars.entries()) {
    if (!HAN.test(ch)) out.push(null);
    else if (ch === ITERATION && i > 0 && out[i - 1] !== null) out.push(out[i - 1] as string);
    else out.push(ch);
  }
  return out;
}

/** Aligns each word's headword to its reading (one row per kanji character). */
export function alignWords(input: AlignInput): AlignResult {
  const furigana = indexFurigana(input.furigana);
  const known = new Set(input.kanji.map((k) => k.literal));
  const byKanji = new Map<string, AlignReading[]>();
  for (const r of input.readings) {
    const list = byKanji.get(r.kanjiLiteral);
    if (list) list.push(r);
    else byKanji.set(r.kanjiLiteral, [r]);
  }
  const { source, sourceVersion, license } = input.provenance;

  const rows: WordKanjiRow[] = [];
  const irregular: IrregularWord[] = [];
  const versionSkew: WordRef[] = [];
  const missing = new Set<string>();
  let tieBreaks = 0;

  for (const word of input.words) {
    const chars = Array.from(word.headword);
    const literals = literalsOf(chars);
    if (literals.every((l) => l === null)) continue; // kana-only: no rows (AC 1)
    const ref: WordRef = { wordEntSeq: word.entSeq, headword: word.headword, kana: word.kana };
    const reasons = new Set<IrregularReason>();
    const isAteji = word.headwordInfo.includes('ateji');
    const row = (
      position: number,
      kanjiLiteral: string,
      readingId: string | null,
      surfaceKana: string | null,
      phenomenon: Phenomenon,
    ): void => {
      rows.push({
        wordEntSeq: word.entSeq,
        position,
        kanjiLiteral,
        readingId,
        surfaceKana,
        phenomenon,
        source,
        sourceVersion,
        license,
      });
    };

    const entry = furigana.get(keyOf(word.headword, word.kana));
    if (entry === undefined) {
      versionSkew.push(ref);
      reasons.add('version-skew');
    }
    const segAt = new Map<number, FuriganaSegment>();
    for (const s of entry?.segments ?? []) for (let p = s.start; p <= s.end; p++) segAt.set(p, s);

    for (const [position, literal] of literals.entries()) {
      if (literal === null) continue;
      const isMissing = !known.has(literal);
      if (isMissing) {
        missing.add(literal);
        reasons.add('missing-kanji');
      }
      if (entry === undefined) {
        row(position, literal, null, null, 'irregular'); // D3
        continue;
      }
      const seg = segAt.get(position);
      if (seg === undefined) {
        reasons.add('no-segment');
        row(position, literal, null, null, 'irregular');
        continue;
      }
      const kana = toHiragana(seg.kana);
      const spanHan = literals.slice(seg.start, seg.end + 1).filter((l) => l !== null).length;
      if (spanHan >= 2) {
        // Q2 a / D5: the first kanji of the span holds its kana.
        const firstHan = literals.findIndex((l, i) => i >= seg.start && l !== null);
        const surface = position === firstHan ? kana : null;
        row(
          position,
          literal,
          null,
          surface,
          isMissing ? 'irregular' : isAteji ? 'ateji' : 'jukujikun',
        );
        continue;
      }
      if (isMissing) {
        row(position, literal, null, kana, 'irregular'); // D4
        continue;
      }
      const following = toHiragana(chars.slice(seg.end + 1).join(''));
      const m = matchSegment(kana, following, seg.start === 0, byKanji.get(literal) ?? []);
      if (m.kind === 'match') {
        if (m.tieBreak) tieBreaks++;
        row(position, literal, m.best.reading.id, kana, m.best.phenomenon);
      } else if (isAteji) {
        row(position, literal, null, kana, 'ateji'); // Q3 a
      } else {
        reasons.add(m.reason);
        row(position, literal, null, kana, 'irregular');
      }
    }
    for (const reason of reasons) irregular.push({ ...ref, reason });
  }

  rows.sort((a, b) => a.wordEntSeq - b.wordEntSeq || a.position - b.position);
  irregular.sort((a, b) => a.wordEntSeq - b.wordEntSeq || compareCodePoints(a.reason, b.reason));
  versionSkew.sort((a, b) => a.wordEntSeq - b.wordEntSeq);
  const phenomena = Object.fromEntries(PHENOMENA.map((p) => [p, 0])) as Record<Phenomenon, number>;
  for (const r of rows) phenomena[r.phenomenon]++;
  return {
    rows,
    report: {
      jmdictVersions: { furigana: input.jmdictVersions.furigana, ours: input.jmdictVersions.ours },
      phenomena,
      irregular,
      missingKanji: [...missing].sort(compareCodePoints),
      tieBreaks,
      versionSkew,
    },
  };
}
