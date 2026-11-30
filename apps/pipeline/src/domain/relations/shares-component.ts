/**
 * `shares_component` (AC 1, Q1 a): components at every depth, counted once per kanji;
 * idf(c) = ln(N ÷ df(c)) over the Jōyō kanji of the input; weight = Σ idf(shared) ÷ Σ idf(union);
 * keep weight ≥ 0.15, at most the top 20 per kanji.
 */
import { compareCodePoints } from '../enrich/index.ts';
import { mutualTopK } from './rank.ts';
import type { Candidate } from './rank.ts';
import { SHARES_COMPONENT_THRESHOLD, SHARES_COMPONENT_TOP_K, relationRow } from './types.ts';
import type { RelKanji, RelKanjiComponent, RelationRow } from './types.ts';

/** idf(c) = ln(N ÷ df(c)). */
export function componentIdf(n: number, df: number): number {
  return Math.log(n / df);
}

/**
 * `teach` is the teach set sorted by code point. A component that no Jōyō kanji holds counts as
 * df 1, and an idf below 0 (only possible when N is 0) counts as 0, so weights stay in [0, 1].
 */
export function sharesComponent(
  teach: readonly string[],
  kanji: readonly RelKanji[],
  kanjiComponents: readonly RelKanjiComponent[],
): RelationRow[] {
  const joyo = new Set(kanji.filter((k) => k.isJoyo).map((k) => k.literal));
  const teachIndex = new Map(teach.map((t, i) => [t, i]));
  const sets = new Map<string, Set<string>>();
  for (const kc of kanjiComponents) {
    if (!joyo.has(kc.kanjiLiteral) && !teachIndex.has(kc.kanjiLiteral)) continue;
    let s = sets.get(kc.kanjiLiteral);
    if (!s) sets.set(kc.kanjiLiteral, (s = new Set()));
    s.add(kc.componentSlug);
  }
  const df = new Map<string, number>();
  for (const [literal, s] of sets)
    if (joyo.has(literal)) for (const c of s) df.set(c, (df.get(c) ?? 0) + 1);
  const idfCache = new Map<string, number>();
  const idf = (c: string): number => {
    let v = idfCache.get(c);
    if (v === undefined)
      idfCache.set(c, (v = Math.max(0, componentIdf(joyo.size, Math.max(1, df.get(c) ?? 0)))));
    return v;
  };

  const comps = teach.map((t) => [...(sets.get(t) ?? [])].sort(compareCodePoints));
  const totals = comps.map((cs) => cs.reduce((sum, c) => sum + idf(c), 0));
  const postings = new Map<string, number[]>();
  comps.forEach((cs, i) => {
    for (const c of cs) {
      let p = postings.get(c);
      if (!p) postings.set(c, (p = []));
      p.push(i);
    }
  });

  const n = teach.length;
  const acc = new Float64Array(n);
  const seen = new Uint8Array(n);
  const cands: (Candidate & { shared: number; union: number })[] = [];
  for (let i = 0; i < n; i++) {
    const touched: number[] = [];
    for (const c of comps[i]!) {
      const w = idf(c);
      for (const j of postings.get(c)!) {
        if (j <= i) continue;
        if (!seen[j]) {
          seen[j] = 1;
          touched.push(j);
        }
        acc[j]! += w;
      }
    }
    touched.sort((a, b) => a - b);
    for (const j of touched) {
      const shared = acc[j]!;
      const union = totals[i]! + totals[j]! - shared;
      const weight = union > 0 ? Math.min(1, Math.max(0, shared / union)) : 0;
      if (weight >= SHARES_COMPONENT_THRESHOLD) cands.push({ i, j, weight, shared, union });
      acc[j] = 0;
      seen[j] = 0;
    }
  }

  return mutualTopK(cands, n, SHARES_COMPONENT_TOP_K).map((c) => {
    const other = new Set(comps[c.j]);
    return relationRow('shares_component', teach[c.i]!, teach[c.j]!, c.weight, false, 'computed', {
      shared: comps[c.i]!.filter((x) => other.has(x)),
      sharedIdf: c.shared,
      unionIdf: c.union,
    });
  });
}
