import type { ReleaseIndex, ReleaseRows, WordRow } from './types.js';

export const itemKey = (type: string, id: string | number): string => `${type}\u0000${id}`;

function group<T, K>(rows: readonly T[], key: (r: T) => K | undefined): Map<K, T[]> {
  const out = new Map<K, T[]>();
  for (const r of rows) {
    const k = key(r);
    if (k === undefined) continue;
    const list = out.get(k);
    if (list) list.push(r);
    else out.set(k, [r]);
  }
  return out;
}

function freezeGroups<K, V>(m: Map<K, V[]>): ReadonlyMap<K, readonly V[]> {
  for (const list of m.values()) Object.freeze(list);
  return m;
}

/**
 * Builds the lookup maps once. Pure: all input arrives as arguments. Every row and group array is
 * frozen (rows one level deep: jsonb fields such as `senses` are not); a `Map` cannot be frozen, so
 * the maps are read-only by type (`ReadonlyMap`) only.
 */
export function buildReleaseIndex(
  meta: { semver: string; contentSha256: string },
  rows: ReleaseRows,
): ReleaseIndex {
  for (const table of Object.values(rows)) for (const row of table) Object.freeze(row);
  const wordById = new Map<number, WordRow>(rows.word.map((w) => [w.entSeq, w]));

  // A word lists each kanji once per word, even if it appears twice in the headword.
  const wordsByKanji = new Map<string, WordRow[]>();
  const wordsByReading = new Map<string, WordRow[]>();
  const seenKanji = new Set<string>();
  const seenReading = new Set<string>();
  for (const wk of rows.wordKanji) {
    const w = wordById.get(wk.wordEntSeq);
    if (!w) continue;
    const kk = `${wk.kanjiLiteral}\u0000${wk.wordEntSeq}`;
    if (!seenKanji.has(kk)) {
      seenKanji.add(kk);
      const l = wordsByKanji.get(wk.kanjiLiteral);
      if (l) l.push(w);
      else wordsByKanji.set(wk.kanjiLiteral, [w]);
    }
    if (wk.readingId) {
      const rk = `${wk.readingId}\u0000${wk.wordEntSeq}`;
      if (!seenReading.has(rk)) {
        seenReading.add(rk);
        const l = wordsByReading.get(wk.readingId);
        if (l) l.push(w);
        else wordsByReading.set(wk.readingId, [w]);
      }
    }
  }

  const tags = new Map<string, string[]>();
  for (const t of rows.featureTag) {
    const k = itemKey(t.itemType, t.itemId);
    const l = tags.get(k);
    if (l) l.push(t.tag);
    else tags.set(k, [t.tag]);
  }

  // Relations are indexed from both ends; an undirected row is visible from either item.
  const rel = new Map<string, (typeof rows.relation)[number][]>();
  const push = (k: string, r: (typeof rows.relation)[number]) => {
    const l = rel.get(k);
    if (l) l.push(r);
    else rel.set(k, [r]);
  };
  for (const r of rows.relation) {
    push(itemKey(r.fromType, r.fromId), r);
    if (!r.directed) push(itemKey(r.toType, r.toId), r);
  }

  const index: ReleaseIndex = {
    semver: meta.semver,
    contentSha256: meta.contentSha256,
    counts: Object.freeze({
      radical: rows.radical.length,
      kanji: rows.kanji.length,
      component: rows.component.length,
      kanjiComponent: rows.kanjiComponent.length,
      reading: rows.reading.length,
      word: rows.word.length,
      wordKanji: rows.wordKanji.length,
      relation: rows.relation.length,
      featureTag: rows.featureTag.length,
      itemKeyword: rows.itemKeyword.length,
      idRedirect: rows.idRedirect.length,
    }),
    kanjiByLiteral: new Map(rows.kanji.map((k) => [k.literal, k])),
    wordById,
    readingById: new Map(rows.reading.map((r) => [r.id, r])),
    readingsByKanji: freezeGroups(group(rows.reading, (r) => r.kanjiLiteral)),
    componentsByKanji: freezeGroups(group(rows.kanjiComponent, (r) => r.kanjiLiteral)),
    componentBySlug: new Map(rows.component.map((c) => [c.slug, c])),
    radicalByNumber: new Map(rows.radical.map((r) => [r.number, r])),
    wordKanjiByWord: freezeGroups(group(rows.wordKanji, (r) => r.wordEntSeq)),
    wordsByKanji: freezeGroups(wordsByKanji),
    wordsByReading: freezeGroups(wordsByReading),
    relationsByItem: freezeGroups(rel),
    tagsByItem: freezeGroups(tags),
    keywordByItem: new Map(rows.itemKeyword.map((k) => [itemKey(k.itemType, k.itemId), k.keyword])),
    redirects: new Map(rows.idRedirect.map((r) => [r.oldId, r.newId])),
  };
  return Object.freeze(index);
}
