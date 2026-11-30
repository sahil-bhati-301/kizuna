/**
 * Feature tags (W03-2; content.md §3.2 "Feature tags"). Pure: no I/O; output order never depends on
 * input order.
 *
 * Decisions: D1 `position:` uses the W02-1 schema vocabulary (hen, tsukuri, kanmuri, ashi, nyō,
 * tare, kamae, none) and skips `unknown`; D2 `field:`, `visual_cluster:` and `jlpt:` are deferred
 * (backlog); D3 `okurigana:yes` when any of the word's rows names a reading with okurigana;
 * D4 only core on/kun readings are tagged (nanori are never core); D5 a word with no word_kanji
 * rows gets no tags; D6 a kanji whose radical number has no radical row throws.
 */
import { compareCodePoints } from '../enrich/index.ts';

export const TAG_SOURCE = 'kizuna-pipeline';
export const TAG_SOURCE_VERSION = 'tags@1';
export const TAG_LICENSE = 'CC BY-SA 4.0';

export interface TagKanji {
  readonly literal: string;
  readonly strokes: number;
  readonly radicalNumber: number;
  readonly grade: number | null;
}
export interface TagRadical {
  readonly number: number;
  readonly literal: string;
}
export interface TagKanjiComponent {
  readonly kanjiLiteral: string;
  readonly componentSlug: string;
  readonly position: string;
  readonly role: string;
}
export interface TagReading {
  readonly id: string;
  readonly kanjiLiteral: string;
  readonly kind: string;
  readonly okurigana: string | null;
  readonly isCore: boolean;
}
export interface TagWordKanji {
  readonly wordEntSeq: number;
  readonly readingId: string | null;
  readonly phenomenon: string;
}
export interface TagInput {
  readonly kanji: readonly TagKanji[];
  readonly radicals: readonly TagRadical[];
  readonly kanjiComponents: readonly TagKanjiComponent[];
  readonly readings: readonly TagReading[];
  readonly wordKanji: readonly TagWordKanji[];
}

export interface FeatureTagRow {
  readonly itemType: 'kanji' | 'word';
  readonly itemId: string;
  readonly tag: string;
  readonly source: string;
  readonly sourceVersion: string;
  readonly license: string;
}

export function strokeBucket(strokes: number): string {
  if (strokes <= 5) return '1-5';
  if (strokes <= 10) return '6-10';
  if (strokes <= 15) return '11-15';
  if (strokes <= 20) return '16-20';
  return '21+';
}

export function computeTags(input: TagInput): readonly FeatureTagRow[] {
  const radicalLiteral = new Map(input.radicals.map((r) => [r.number, r.literal]));
  const items = new Map<
    string,
    { itemType: 'kanji' | 'word'; itemId: string; tags: Set<string> }
  >();
  const tagsOf = (itemType: 'kanji' | 'word', itemId: string): Set<string> => {
    const key = `${itemType}\0${itemId}`;
    let item = items.get(key);
    if (!item) items.set(key, (item = { itemType, itemId, tags: new Set() }));
    return item.tags;
  };

  for (const k of input.kanji) {
    const tags = tagsOf('kanji', k.literal);
    const radical = radicalLiteral.get(k.radicalNumber);
    if (radical === undefined)
      throw new Error(`${k.literal}: radical ${k.radicalNumber} has no radical row`);
    tags.add(`radical:${radical}`);
    if (k.grade !== null) tags.add(`grade:${k.grade}`);
    tags.add(`strokes:${strokeBucket(k.strokes)}`);
  }
  const kanjiSet = new Set(input.kanji.map((k) => k.literal));
  for (const c of input.kanjiComponents) {
    if (!kanjiSet.has(c.kanjiLiteral)) continue;
    const tags = tagsOf('kanji', c.kanjiLiteral);
    tags.add(`component:${c.componentSlug}`);
    if (c.position !== 'unknown') tags.add(`position:${c.position}`);
    if (c.role === 'phonetic') tags.add(`phonetic:${c.componentSlug}`);
  }
  const readingById = new Map(input.readings.map((r) => [r.id, r]));
  for (const r of input.readings) {
    if (!r.isCore || (r.kind !== 'on' && r.kind !== 'kun') || !kanjiSet.has(r.kanjiLiteral))
      continue;
    const tags = tagsOf('kanji', r.kanjiLiteral);
    tags.add(`reading_kind:${r.kind}`);
    tags.add(`reading:${r.id}`);
  }
  const hasOkurigana = new Map<number, boolean>();
  for (const w of input.wordKanji) {
    const tags = tagsOf('word', String(w.wordEntSeq));
    tags.add(`phenomenon:${w.phenomenon}`);
    const reading = w.readingId === null ? undefined : readingById.get(w.readingId);
    hasOkurigana.set(
      w.wordEntSeq,
      (hasOkurigana.get(w.wordEntSeq) ?? false) || (reading?.okurigana ?? null) !== null,
    );
  }
  for (const [seq, yes] of hasOkurigana)
    tagsOf('word', String(seq)).add(`okurigana:${yes ? 'yes' : 'no'}`);

  const rows: FeatureTagRow[] = [];
  for (const { itemType, itemId, tags } of items.values())
    for (const tag of tags)
      rows.push({
        itemType,
        itemId,
        tag,
        source: TAG_SOURCE,
        sourceVersion: TAG_SOURCE_VERSION,
        license: TAG_LICENSE,
      });
  return rows.sort(
    (a, b) =>
      compareCodePoints(a.itemType, b.itemType) ||
      compareCodePoints(a.itemId, b.itemId) ||
      compareCodePoints(a.tag, b.tag),
  );
}

/** Rows per tag family (the text before the first colon), sorted by family. */
export function countFamilies(
  rows: readonly FeatureTagRow[],
): readonly (readonly [string, number])[] {
  const counts = new Map<string, number>();
  for (const r of rows) {
    const family = r.tag.slice(0, r.tag.indexOf(':'));
    counts.set(family, (counts.get(family) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => compareCodePoints(a[0], b[0]));
}
