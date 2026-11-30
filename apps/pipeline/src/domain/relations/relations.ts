/**
 * Relations v1 (W03-1; content.md §3.2): `shares_component`, `visual_similar`, `phonetic_series`.
 * Pure: no I/O, clock or RNG; output never depends on input order. Undirected edges are stored
 * once, lower code point first, `directed: false`; rows are sorted by primary key
 * (fromType, fromId, toType, toId, kind).
 */
import { compareCodePoints } from '../enrich/index.ts';
import { phoneticSeries } from './phonetic.ts';
import { sharesComponent } from './shares-component.ts';
import { RELATION_KINDS } from './types.ts';
import type { RelationInput, RelationKind, RelationResult, RelationRow } from './types.ts';
import { visualSimilar } from './visual.ts';

function compareRows(a: RelationRow, b: RelationRow): number {
  return (
    compareCodePoints(a.fromType, b.fromType) ||
    compareCodePoints(a.fromId, b.fromId) ||
    compareCodePoints(a.toType, b.toType) ||
    compareCodePoints(a.toId, b.toId) ||
    compareCodePoints(a.kind, b.kind)
  );
}

/** Rows and the counts the run summary needs. Throws if a teach-set kanji has no `kanji` entry. */
export function buildRelations(input: RelationInput): RelationResult {
  const strokes = new Map<string, number>();
  for (const k of input.kanji) strokes.set(k.literal, k.strokes);
  const teach = [...new Set(input.teachSet)].sort(compareCodePoints);
  const missing = teach.filter((t) => !strokes.has(t));
  if (missing.length > 0)
    throw new Error(`teach-set kanji with no kanji row: ${missing.join(' ')}`);

  const shares = sharesComponent(teach, input.kanji, input.kanjiComponents);
  const visual = visualSimilar(teach, strokes, input.kanjiComponents, input.curatedVisual);
  const phonetic = phoneticSeries(
    new Set(teach),
    input.components,
    input.kanjiComponents,
    input.readings,
  );
  const rows = [...shares, ...visual.rows, ...phonetic.rows].sort(compareRows);
  const linked = new Map<RelationKind, Set<string>>(RELATION_KINDS.map((k) => [k, new Set()]));
  for (const r of rows) linked.get(r.kind)!.add(r.fromId).add(r.toId);
  const isolated = Object.fromEntries(
    RELATION_KINDS.map((k) => [k, teach.filter((t) => !linked.get(k)!.has(t)).length]),
  ) as Record<RelationKind, number>;
  return {
    rows,
    report: {
      curatedSkippedOutsideTeachSet: visual.curatedSkippedOutsideTeachSet,
      curatedSkippedSelf: visual.curatedSkippedSelf,
      phoneticHeads: phonetic.heads,
      phoneticExceptions: phonetic.exceptions,
      isolated,
    },
  };
}

export function computeRelations(input: RelationInput): readonly RelationRow[] {
  return buildRelations(input).rows;
}
