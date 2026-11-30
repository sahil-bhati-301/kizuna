/**
 * `visual_similar` v1 (AC 2, Q2 a, Q5, Q6, Q7): score = 0.5·J + 0.3·layout + 0.2·closeness, where
 * J is the Jaccard over depth-1 (component, position) pairs, layout is 1 when the depth-1 position
 * sequences (by `ord`) are equal, and closeness = 1 − |Δstrokes| ÷ max(strokes). Computed edges keep
 * scores strictly above 0.5, at most the top 10 per kanji; curated pairs are then added with weight
 * 1.0 and replace a computed edge for the same pair.
 */
import { compareCodePoints } from '../enrich/index.ts';
import { mutualTopK } from './rank.ts';
import type { Candidate } from './rank.ts';
import {
  CURATED_WEIGHT,
  VISUAL_THRESHOLD,
  VISUAL_TOP_K,
  WHOLE_POSITION,
  relationRow,
} from './types.ts';
import type { CuratedPair, RelKanjiComponent, RelationRow } from './types.ts';

export interface VisualTerms {
  readonly jaccard: number;
  readonly sameLayout: number;
  readonly strokeCloseness: number;
}

interface Shape {
  /** Distinct `component position` keys, sorted by code point. */
  readonly parts: readonly string[];
  /** Depth-1 positions in `ord` order. */
  readonly layout: string;
}

const partKey = (c: RelKanjiComponent) => `${c.componentSlug} ${c.position}`;

function shapeOf(comps: readonly RelKanjiComponent[]): Shape {
  const d1 = comps
    .filter((c) => c.depth === 1)
    .sort((a, b) => a.ord - b.ord || compareCodePoints(partKey(a), partKey(b)));
  return {
    parts: [...new Set(d1.map(partKey))].sort(compareCodePoints),
    layout: d1.map((c) => c.position).join(' '),
  };
}

/** Q5: a kanji with no depth-1 components is one component, itself, at position `whole`. */
function shapeOfKanji(literal: string, comps: readonly RelKanjiComponent[]): Shape {
  const s = shapeOf(comps);
  if (s.parts.length > 0) return s;
  return { parts: [`${literal} ${WHOLE_POSITION}`], layout: WHOLE_POSITION };
}

function jaccardOf(a: Shape, b: Shape): number {
  const bs = new Set(b.parts);
  let shared = 0;
  for (const p of a.parts) if (bs.has(p)) shared++;
  const union = a.parts.length + b.parts.length - shared;
  return union === 0 ? 0 : shared / union;
}

/** Jaccard over the depth-1 (component, position) pairs of two kanji. */
export function positionJaccard(
  a: readonly RelKanjiComponent[],
  b: readonly RelKanjiComponent[],
): number {
  return jaccardOf(shapeOf(a), shapeOf(b));
}

/** 1 when the depth-1 position sequences (by `ord`) are equal, else 0. */
export function sameLayout(
  a: readonly RelKanjiComponent[],
  b: readonly RelKanjiComponent[],
): number {
  return shapeOf(a).layout === shapeOf(b).layout ? 1 : 0;
}

/** 1 − |Δstrokes| ÷ max(strokes); 1 when both are 0. */
export function strokeCloseness(a: number, b: number): number {
  const max = Math.max(a, b);
  return max === 0 ? 1 : 1 - Math.abs(a - b) / max;
}

export function visualScore(t: VisualTerms): number {
  return Math.min(1, Math.max(0, 0.5 * t.jaccard + 0.3 * t.sameLayout + 0.2 * t.strokeCloseness));
}

export interface VisualResult {
  readonly rows: RelationRow[];
  readonly curatedSkippedOutsideTeachSet: number;
  readonly curatedSkippedSelf: number;
}

/** `teach` is the teach set sorted by code point; `strokes` covers every teach-set kanji. */
export function visualSimilar(
  teach: readonly string[],
  strokes: ReadonlyMap<string, number>,
  kanjiComponents: readonly RelKanjiComponent[],
  curated: readonly CuratedPair[],
): VisualResult {
  const teachIndex = new Map(teach.map((t, i) => [t, i]));
  const byKanji = new Map<string, RelKanjiComponent[]>();
  for (const kc of kanjiComponents) {
    if (!teachIndex.has(kc.kanjiLiteral)) continue;
    let list = byKanji.get(kc.kanjiLiteral);
    if (!list) byKanji.set(kc.kanjiLiteral, (list = []));
    list.push(kc);
  }
  const shapes = teach.map((t) => shapeOfKanji(t, byKanji.get(t) ?? []));
  const terms = (i: number, j: number): VisualTerms & { score: number } => {
    const t = {
      jaccard: jaccardOf(shapes[i]!, shapes[j]!),
      sameLayout: shapes[i]!.layout === shapes[j]!.layout ? 1 : 0,
      strokeCloseness: strokeCloseness(strokes.get(teach[i]!)!, strokes.get(teach[j]!)!),
    };
    return { score: visualScore(t), ...t };
  };
  const evidence = (i: number, j: number) => {
    const { score, jaccard, sameLayout, strokeCloseness } = terms(i, j);
    const other = new Set(shapes[j]!.parts);
    return {
      score,
      jaccard,
      sameLayout,
      strokeCloseness,
      shared: shapes[i]!.parts.filter((p) => other.has(p)),
    };
  };

  // A score above 0.5 needs J > 0 (0.3 + 0.2 = 0.5), so only pairs sharing a part are candidates.
  const postings = new Map<string, number[]>();
  shapes.forEach((s, i) => {
    for (const p of s.parts) {
      let list = postings.get(p);
      if (!list) postings.set(p, (list = []));
      list.push(i);
    }
  });
  const cands: Candidate[] = [];
  for (let i = 0; i < teach.length; i++) {
    const partners = new Set<number>();
    for (const p of shapes[i]!.parts) for (const j of postings.get(p)!) if (j > i) partners.add(j);
    for (const j of [...partners].sort((a, b) => a - b)) {
      const { score } = terms(i, j);
      if (score > VISUAL_THRESHOLD) cands.push({ i, j, weight: score });
    }
  }
  const byPair = new Map<string, RelationRow>();
  for (const c of mutualTopK(cands, teach.length, VISUAL_TOP_K))
    byPair.set(
      `${c.i} ${c.j}`,
      relationRow(
        'visual_similar',
        teach[c.i]!,
        teach[c.j]!,
        c.weight,
        false,
        'computed',
        evidence(c.i, c.j),
      ),
    );

  // Curated pairs (Q6, Q7): one row per unordered pair, every listing kept in evidence.
  const listings = new Map<string, { i: number; j: number; entries: Map<string, CuratedPair> }>();
  const outside = new Set<string>();
  const self = new Set<string>();
  for (const p of curated) {
    if (p.a === p.b) {
      self.add(p.a);
      continue;
    }
    const [lo, hi] = compareCodePoints(p.a, p.b) < 0 ? [p.a, p.b] : [p.b, p.a];
    const i = teachIndex.get(lo);
    const j = teachIndex.get(hi);
    if (i === undefined || j === undefined) {
      outside.add(`${lo} ${hi}`);
      continue;
    }
    const key = `${i} ${j}`;
    let l = listings.get(key);
    if (!l) listings.set(key, (l = { i, j, entries: new Map() }));
    l.entries.set(`${p.author}\n${p.reason}`, p);
  }
  for (const [key, { i, j, entries }] of listings) {
    const curatedBy = [...entries.keys()]
      .sort(compareCodePoints)
      .map((k) => ({ author: entries.get(k)!.author, reason: entries.get(k)!.reason }));
    byPair.set(
      key,
      relationRow('visual_similar', teach[i]!, teach[j]!, CURATED_WEIGHT, false, 'curated', {
        ...evidence(i, j),
        curated: curatedBy,
      }),
    );
  }
  return {
    rows: [...byPair.values()],
    curatedSkippedOutsideTeachSet: outside.size,
    curatedSkippedSelf: self.size,
  };
}
