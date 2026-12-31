// The rule for the words of a release (W10-2 AC1), worked out from the rows without the curriculum.
import type { ReleaseRows } from '@kizuna/content';

const PER_READING = 2;

/** Common words with only school kanji, up to two for each core reading, the most frequent first. */
export function wordsByRule(rows: ReleaseRows): { itemId: string; kanji: string[] }[] {
  const school = new Set(rows.kanji.filter((k) => k.isJoyo).map((k) => k.literal));
  const usesOf = new Map<number, ReleaseRows['wordKanji'][number][]>();
  for (const use of rows.wordKanji) {
    const uses = usesOf.get(use.wordEntSeq) ?? [];
    usesOf.set(use.wordEntSeq, [...uses, use]);
  }
  const candidates = rows.word
    .filter(({ entSeq, isCommon }) => {
      const uses = usesOf.get(entSeq) ?? [];
      return isCommon && uses.length > 0 && uses.every((u) => school.has(u.kanjiLiteral));
    })
    .sort((a, b) => {
      const [x, y] = [a.freqRank ?? Infinity, b.freqRank ?? Infinity];
      return x === y ? a.entSeq - b.entSeq : x - y;
    });
  const core = new Set(
    rows.reading
      .filter((r) => r.isCore && r.kind !== 'nanori' && school.has(r.kanjiLiteral))
      .map((r) => r.id),
  );
  // From the most frequent on: a word is in if one of its readings has had fewer than two so far.
  const shown = new Map<string, number>();
  return candidates.flatMap(({ entSeq }) => {
    const uses = usesOf.get(entSeq)!;
    const readings = new Set(
      uses.flatMap((u) => (core.has(u.readingId ?? '') ? [u.readingId!] : [])),
    );
    let isIn = false;
    for (const id of readings) {
      const count = shown.get(id) ?? 0;
      shown.set(id, count + 1);
      if (count < PER_READING) isIn = true;
    }
    return isIn
      ? [{ itemId: String(entSeq), kanji: [...new Set(uses.map((u) => u.kanjiLiteral))] }]
      : [];
  });
}
