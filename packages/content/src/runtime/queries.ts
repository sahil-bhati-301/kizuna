import { itemKey } from './build.js';
import type {
  ComponentRow,
  ItemType,
  KanjiComponentRow,
  KanjiRow,
  ReadingRow,
  RelationRow,
  ReleaseIndex,
  WordKanjiRow,
  WordRow,
} from './types.js';

const NONE: readonly never[] = Object.freeze([]);

/** A kanji's ID is its literal (the natural key, arch §3.1). */
export const kanjiById = (ix: ReleaseIndex, id: string): KanjiRow | undefined =>
  ix.kanjiByLiteral.get(id);

export const kanjiByLiteral = (ix: ReleaseIndex, literal: string): KanjiRow | undefined =>
  ix.kanjiByLiteral.get(literal);

export const readingsOfKanji = (ix: ReleaseIndex, literal: string): readonly ReadingRow[] =>
  ix.readingsByKanji.get(literal) ?? NONE;

export const componentsOfKanji = (
  ix: ReleaseIndex,
  literal: string,
): readonly KanjiComponentRow[] => ix.componentsByKanji.get(literal) ?? NONE;

export const componentBySlug = (ix: ReleaseIndex, slug: string): ComponentRow | undefined =>
  ix.componentBySlug.get(slug);

export const wordsOfKanji = (ix: ReleaseIndex, literal: string): readonly WordRow[] =>
  ix.wordsByKanji.get(literal) ?? NONE;

/** Words whose `word_kanji` rows use this reading ID. */
export const wordsOfReading = (ix: ReleaseIndex, readingId: string): readonly WordRow[] =>
  ix.wordsByReading.get(readingId) ?? NONE;

export const wordById = (ix: ReleaseIndex, entSeq: number): WordRow | undefined =>
  ix.wordById.get(entSeq);

export const wordKanjiOfWord = (ix: ReleaseIndex, entSeq: number): readonly WordKanjiRow[] =>
  ix.wordKanjiByWord.get(entSeq) ?? NONE;

/** Relations an item takes part in (undirected ones from either end), optionally of one kind. */
export const relationsOf = (
  ix: ReleaseIndex,
  type: ItemType,
  id: string,
  kind?: string,
): readonly RelationRow[] => {
  const all = ix.relationsByItem.get(itemKey(type, id)) ?? NONE;
  return kind === undefined ? all : all.filter((r) => r.kind === kind);
};

export const featureTagsOf = (ix: ReleaseIndex, type: ItemType, id: string): readonly string[] =>
  ix.tagsByItem.get(itemKey(type, id)) ?? NONE;

export const keywordOf = (ix: ReleaseIndex, type: ItemType, id: string): string | undefined =>
  ix.keywordByItem.get(itemKey(type, id));

/** Follows `id_redirect` to the current ID (bounded, so a cycle cannot hang). Unknown IDs resolve to themselves. */
export const resolveId = (ix: ReleaseIndex, _itemType: ItemType, id: string): string => {
  let cur = id;
  for (let i = 0; i < 32; i++) {
    const next = ix.redirects.get(cur);
    if (next === undefined || next === cur) return cur;
    cur = next;
  }
  return cur;
};
