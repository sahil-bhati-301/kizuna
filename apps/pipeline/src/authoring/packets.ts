/**
 * Keyword input packets (W03-6 AC 1): 120 Jōyō kanji per packet in kanji frequency order, each with
 * KANJIDIC2 English meanings, components (with keywords where known) and up to three common example
 * words. Pure: the caller reads the sources. Same inputs give byte-identical YAML.
 */
import { parse, stringify } from 'yaml';

export const PACKET_SIZE = 120;
export const MAX_WORDS = 3;

export interface KanjiInput {
  readonly literal: string;
  /** KANJIDIC2 newspaper frequency rank; null sorts last. */
  readonly freqRank: number | null;
  readonly isJoyo: boolean;
  /** English meanings, in KANJIDIC2 order. */
  readonly meanings: readonly string[];
}

export interface WordInput {
  readonly entSeq: number;
  readonly headword: string;
  readonly reading: string;
  readonly gloss: string;
  readonly isCommon: boolean;
  /** JMdict dense rank; null sorts last. */
  readonly freqRank: number | null;
}

export interface PacketInputs {
  readonly kanji: readonly KanjiInput[];
  /** Components per kanji (KRADFILE), in file order. */
  readonly components: ReadonlyMap<string, readonly string[]>;
  /** Keywords already drafted, by kanji; used for component keywords. */
  readonly keywords: ReadonlyMap<string, string>;
  readonly words: readonly WordInput[];
}

export interface PacketComponent {
  readonly char: string;
  readonly keyword?: string;
}

export interface PacketWord {
  readonly word: string;
  readonly reading: string;
  readonly gloss: string;
}

export interface PacketKanji {
  readonly literal: string;
  readonly meanings: readonly string[];
  readonly components: readonly PacketComponent[];
  readonly words: readonly PacketWord[];
}

export interface Packet {
  /** Three digits, `001`. */
  readonly id: string;
  readonly kanji: readonly PacketKanji[];
}

const cp = (s: string): number => s.codePointAt(0) ?? 0;
const rank = (n: number | null): number => n ?? Number.POSITIVE_INFINITY;
const isHan = (ch: string): boolean => /\p{Script=Han}/u.test(ch);

/** Common words by Han character they contain, best first, at most three per kanji. */
function wordsByKanji(words: readonly WordInput[]): Map<string, PacketWord[]> {
  const sorted = words
    .filter((w) => w.isCommon)
    .sort((a, b) => rank(a.freqRank) - rank(b.freqRank) || a.entSeq - b.entSeq);
  const out = new Map<string, PacketWord[]>();
  for (const w of sorted) {
    for (const ch of new Set(Array.from(w.headword).filter(isHan))) {
      const list = out.get(ch) ?? [];
      if (list.length >= MAX_WORDS || list.some((x) => x.word === w.headword)) continue;
      list.push({ word: w.headword, reading: w.reading, gloss: w.gloss });
      out.set(ch, list);
    }
  }
  return out;
}

export function buildPackets(input: PacketInputs, size: number = PACKET_SIZE): Packet[] {
  const words = wordsByKanji(input.words);
  const ordered = input.kanji
    .filter((k) => k.isJoyo)
    .sort((a, b) => rank(a.freqRank) - rank(b.freqRank) || cp(a.literal) - cp(b.literal));
  const rows: PacketKanji[] = ordered.map((k) => ({
    literal: k.literal,
    meanings: k.meanings,
    components: (input.components.get(k.literal) ?? [])
      .filter((c) => c !== k.literal)
      .map((char) => {
        const keyword = input.keywords.get(char);
        return keyword === undefined ? { char } : { char, keyword };
      }),
    words: words.get(k.literal) ?? [],
  }));
  const packets: Packet[] = [];
  for (let i = 0; i < rows.length; i += size)
    packets.push({
      id: String(packets.length + 1).padStart(3, '0'),
      kanji: rows.slice(i, i + size),
    });
  return packets;
}

/** The packet file: fixed key order, trailing newline. */
export function renderPacket(p: Packet): string {
  return stringify(
    {
      packet: p.id,
      count: p.kanji.length,
      kanji: p.kanji.map((k) => ({
        literal: k.literal,
        meanings: k.meanings,
        components: k.components.map((c) =>
          c.keyword === undefined ? { char: c.char } : { char: c.char, keyword: c.keyword },
        ),
        words: k.words.map((w) => ({ word: w.word, reading: w.reading, gloss: w.gloss })),
      })),
    },
    { lineWidth: 0 },
  );
}

/** Reads a packet file back (used by the check and the sheet). */
export function parsePacket(text: string): Packet {
  const doc = parse(text) as { packet: unknown; kanji: PacketKanji[] };
  return { id: String(doc.packet), kanji: doc.kanji };
}
