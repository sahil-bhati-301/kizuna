/**
 * Content chunks (W03-7 AC 1, Q1 a): one JSON per kanji, words in chunks of 1,000 by `ent_seq`,
 * sentences in chunks of 1,000 by source ID, and one shared chunk for the rest. Every release row
 * lands in exactly one chunk. File names carry a hash of the bytes so a CDN can cache them forever.
 */
import { createHash } from 'node:crypto';
import type { Row } from '../release/tables.ts';

export const CHUNK_SIZE = 1000;
export const EXAMPLE_WORDS = 5;

export interface OutFile {
  readonly path: string;
  readonly bytes: Buffer;
}

type Tables = Readonly<Record<string, readonly Row[]>>;

export const sha256Hex = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex');

/** Canonical JSON text: fixed key order comes from the rows, which the release already fixed. */
export const jsonBytes = (value: unknown): Buffer => Buffer.from(`${JSON.stringify(value)}\n`);

/** `<dir>/<stem>.<first 16 hex of the sha256>.json` */
export function hashedFile(dir: string, stem: string, value: unknown): OutFile {
  const bytes = jsonBytes(value);
  return { path: `${dir}/${stem}.${sha256Hex(bytes).slice(0, 16)}.json`, bytes };
}

export interface ExampleWord {
  readonly entSeq: number;
  readonly headword: string;
  readonly kana: string;
  readonly gloss: string | null;
}

export interface ChunkIndex {
  readonly kanji: Readonly<Record<string, string>>;
  readonly words: readonly { first: number; last: number; path: string }[];
  readonly sentences: readonly { first: string; last: string; path: string }[];
  readonly shared: string;
}

export interface ChunkResult {
  readonly files: readonly OutFile[];
  readonly index: ChunkIndex;
}

const rows = (t: Tables, name: string): readonly Row[] => t[name] ?? [];
const num = (v: unknown): number => Number(v);
const hex = (literal: string): string => literal.codePointAt(0)!.toString(16).padStart(4, '0');

function groupBy(list: readonly Row[], key: (r: Row) => string): Map<string, Row[]> {
  const m = new Map<string, Row[]>();
  for (const r of list) {
    const k = key(r);
    const g = m.get(k);
    if (g) g.push(r);
    else m.set(k, [r]);
  }
  return m;
}

function firstGloss(word: Row): string | null {
  const senses = word.senses as { glosses?: { lang?: string; text?: string }[] }[] | null;
  for (const s of senses ?? [])
    for (const g of s.glosses ?? []) if (g.lang === 'eng' || g.lang === 'en') return g.text ?? null;
  return null;
}

/** Common words first, then by frequency rank (missing last), then `ent_seq`. */
function exampleOrder(a: Row, b: Row): number {
  const common = Number(b.isCommon === true) - Number(a.isCommon === true);
  const rank = (r: Row) => (r.freqRank === null ? Infinity : num(r.freqRank));
  const ra = rank(a);
  const rb = rank(b);
  return common || (ra === rb ? 0 : ra < rb ? -1 : 1) || num(a.entSeq) - num(b.entSeq);
}

/**
 * Builds every chunk. `strokeSvgPath(literal)` gives the published SVG path of a kanji or null.
 * Rows that belong to an item with no chunk (an orphan) go to the shared chunk under `unowned`.
 */
export function buildChunks(
  tables: Tables,
  strokeSvgPath: (literal: string) => string | null,
): ChunkResult {
  const files: OutFile[] = [];
  const kanjiRows = rows(tables, 'kanji');
  const wordRows = [...rows(tables, 'word')].sort((a, b) => num(a.entSeq) - num(b.entSeq));
  const kanjiSet = new Set(kanjiRows.map((k) => String(k.literal)));
  const wordSet = new Set(wordRows.map((w) => num(w.entSeq)));
  const unowned: Record<string, Row[]> = {};
  const orphan = (table: string, row: Row) => (unowned[table] ??= []).push(row);

  const byLiteral = (name: string, field: string) =>
    groupBy(rows(tables, name), (r) => String(r[field]));
  const readings = byLiteral('reading', 'kanjiLiteral');
  const components = byLiteral('kanji_component', 'kanjiLiteral');
  const wordKanji = rows(tables, 'word_kanji');
  const wordKanjiByKanji = byLiteral('word_kanji', 'kanjiLiteral');
  const wordKanjiByWord = groupBy(wordKanji, (r) => String(r.wordEntSeq));
  const wordsBySeq = new Map(wordRows.map((w) => [num(w.entSeq), w]));

  // Relations, tags and keywords belong to the item they start from.
  const owned = (name: string, typeField: string, idField: string) => {
    const kanji = new Map<string, Row[]>();
    const word = new Map<string, Row[]>();
    for (const r of rows(tables, name)) {
      const type = String(r[typeField]);
      const id = String(r[idField]);
      const target = type === 'kanji' ? kanji : type === 'word' ? word : null;
      const known = type === 'kanji' ? kanjiSet.has(id) : type === 'word' && wordSet.has(num(id));
      if (!target || !known) orphan(name, r);
      else if (target.has(id)) target.get(id)!.push(r);
      else target.set(id, [r]);
    }
    return { kanji, word };
  };
  const relations = owned('relation', 'fromType', 'fromId');
  const tags = owned('feature_tag', 'itemType', 'itemId');
  const keywords = owned('item_keyword', 'itemType', 'itemId');

  const kanjiIndex: Record<string, string> = {};
  for (const k of kanjiRows) {
    const literal = String(k.literal);
    const examples = (wordKanjiByKanji.get(literal) ?? [])
      .map((wk) => wordsBySeq.get(num(wk.wordEntSeq)))
      .filter((w): w is Row => w !== undefined);
    const seen = new Set<number>();
    const exampleWords: ExampleWord[] = examples
      .sort(exampleOrder)
      .filter((w) => !seen.has(num(w.entSeq)) && seen.add(num(w.entSeq)))
      .slice(0, EXAMPLE_WORDS)
      .map((w) => ({
        entSeq: num(w.entSeq),
        headword: String(w.headword),
        kana: String(w.kana),
        gloss: firstGloss(w),
      }));
    const file = hashedFile('kanji', hex(literal), {
      kanji: k,
      strokeSvg: strokeSvgPath(literal),
      readings: readings.get(literal) ?? [],
      components: components.get(literal) ?? [],
      relations: relations.kanji.get(literal) ?? [],
      tags: tags.kanji.get(literal) ?? [],
      keywords: keywords.kanji.get(literal) ?? [],
      exampleWords,
    });
    files.push(file);
    kanjiIndex[literal] = file.path;
  }
  // Readings, components and word_kanji of a kanji we do not have.
  for (const [lit, list] of readings)
    if (!kanjiSet.has(lit)) list.forEach((r) => orphan('reading', r));
  for (const [lit, list] of components)
    if (!kanjiSet.has(lit)) list.forEach((r) => orphan('kanji_component', r));

  const wordIndex: { first: number; last: number; path: string }[] = [];
  for (let i = 0; i < wordRows.length; i += CHUNK_SIZE) {
    const slice = wordRows.slice(i, i + CHUNK_SIZE);
    const ids = slice.map((w) => num(w.entSeq));
    const first = ids[0]!;
    const last = ids[ids.length - 1]!;
    const file = hashedFile('words', String(first).padStart(8, '0'), {
      first,
      last,
      words: slice,
      wordKanji: slice.flatMap((w) => wordKanjiByWord.get(String(w.entSeq)) ?? []),
      relations: slice.flatMap((w) => relations.word.get(String(w.entSeq)) ?? []),
      tags: slice.flatMap((w) => tags.word.get(String(w.entSeq)) ?? []),
      keywords: slice.flatMap((w) => keywords.word.get(String(w.entSeq)) ?? []),
    });
    files.push(file);
    wordIndex.push({ first, last, path: file.path });
  }
  for (const r of wordKanji) if (!wordSet.has(num(r.wordEntSeq))) orphan('word_kanji', r);

  const sentenceRows = [...rows(tables, 'sentence')].sort((a, b) => num(a.id) - num(b.id));
  const sentenceIndex: { first: string; last: string; path: string }[] = [];
  for (let i = 0; i < sentenceRows.length; i += CHUNK_SIZE) {
    const slice = sentenceRows.slice(i, i + CHUNK_SIZE);
    const first = String(slice[0]!.id);
    const last = String(slice[slice.length - 1]!.id);
    const file = hashedFile('sentences', first.padStart(10, '0'), {
      first,
      last,
      // Each sentence keeps attributionUrl (its Tatoeba page, which names the author) and licence.
      sentences: slice,
    });
    files.push(file);
    sentenceIndex.push({ first, last, path: file.path });
  }

  const shared = hashedFile('shared', 'shared', {
    radicals: rows(tables, 'radical'),
    components: rows(tables, 'component'),
    unowned,
  });
  files.push(shared);
  return {
    files,
    index: { kanji: kanjiIndex, words: wordIndex, sentences: sentenceIndex, shared: shared.path },
  };
}
