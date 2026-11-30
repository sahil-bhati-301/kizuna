/** Per-kanji top-k selection shared by `shares_component` and `visual_similar`. */

/** A candidate undirected edge between teach-set indices `i < j` (indices follow code point order). */
export interface Candidate {
  readonly i: number;
  readonly j: number;
  readonly weight: number;
}

/**
 * Keeps an edge only when it is in the top `k` of both endpoints, so no kanji has more than `k`
 * edges. Each kanji ranks its candidates by weight (highest first), ties by the partner's code
 * point (lowest first). Output keeps the input order.
 */
export function mutualTopK<T extends Candidate>(cands: readonly T[], n: number, k: number): T[] {
  const byNode: number[][] = Array.from({ length: n }, () => []);
  cands.forEach((c, x) => {
    byNode[c.i]!.push(x);
    byNode[c.j]!.push(x);
  });
  const votes = new Uint8Array(cands.length);
  for (let node = 0; node < n; node++) {
    const list = byNode[node]!;
    if (list.length === 0) continue;
    const partner = (x: number) => (cands[x]!.i === node ? cands[x]!.j : cands[x]!.i);
    list.sort((x, y) => cands[y]!.weight - cands[x]!.weight || partner(x) - partner(y));
    for (let r = 0; r < Math.min(k, list.length); r++) votes[list[r]!]! += 1;
  }
  return cands.filter((_, x) => votes[x] === 2);
}
