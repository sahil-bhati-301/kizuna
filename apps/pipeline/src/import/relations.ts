/**
 * Relations import (W03-1 AC 2, AC 5): curated seed list parsing, relation rows, run summary and
 * byte-stable serialisation. Reading files is the caller's job; DB load and CLI wiring are W03-5.
 */
import { parse } from 'yaml';
import { RELATION_KINDS, buildRelations } from '../domain/relations/index.ts';
import type { CuratedPair, RelationInput, RelationResult } from '../domain/relations/index.ts';
import { stringify } from './json.ts';

export type RelationsImportResult = RelationResult;

export function importRelations(input: RelationInput): RelationsImportResult {
  return buildRelations(input);
}

/**
 * Parses content/relations/visual-curated.yaml: `pairs:` of `{ a, b, reason, author }`, each a
 * single kanji (a ≠ b) with a non-empty reason and author. Throws on the first bad entry.
 */
export function parseVisualCurated(text: string): CuratedPair[] {
  const doc = parse(text) as unknown;
  const pairs = (doc as { pairs?: unknown } | null)?.pairs;
  if (!Array.isArray(pairs)) throw new Error('visual-curated.yaml: `pairs` must be a list');
  return pairs.map((p: unknown, i) => {
    const e = (p ?? {}) as Record<string, unknown>;
    const field = (name: string): string => {
      const v = e[name];
      if (typeof v !== 'string' || v.trim() === '')
        throw new Error(`visual-curated.yaml: pair ${i + 1} needs a non-empty \`${name}\``);
      return v;
    };
    const a = field('a');
    const b = field('b');
    for (const x of [a, b])
      if ([...x].length !== 1)
        throw new Error(`visual-curated.yaml: pair ${i + 1}: \`${x}\` is not one character`);
    if (a === b) throw new Error(`visual-curated.yaml: pair ${i + 1} names ${a} twice`);
    return { a, b, reason: field('reason'), author: field('author') };
  });
}

const BUCKETS = [0.25, 0.5, 0.75] as const;

const fmt = (x: number) => (Math.round(x * 1000) / 1000).toString();

/**
 * Run summary (AC 5, Q8): edges per kind with the isolated teach-set kanji (no edge of that kind)
 * and the weight distribution (min, median, max and counts in [0, 0.25), [0.25, 0.5), [0.5, 0.75),
 * [0.75, 1]), then the total, phonetic exceptions and skipped curated pairs (Q7).
 */
export function relationSummaryLines(result: RelationsImportResult): readonly string[] {
  const lines: string[] = [];
  for (const kind of RELATION_KINDS) {
    const rows = result.rows.filter((r) => r.kind === kind);
    const w = rows.map((r) => r.weight).sort((a, b) => a - b);
    const buckets = [0, 0, 0, 0];
    for (const x of w) buckets[BUCKETS.filter((b) => x >= b).length]! += 1;
    const curated = rows.filter((r) => r.origin === 'curated').length;
    const dist =
      w.length === 0
        ? `isolated kanji ${result.report.isolated[kind]}; no weights`
        : `isolated kanji ${result.report.isolated[kind]}; weight min ${fmt(w[0]!)} median ${fmt(w[Math.floor((w.length - 1) / 2)]!)} max ${fmt(w[w.length - 1]!)}; buckets <0.25: ${buckets[0]}, <0.5: ${buckets[1]}, <0.75: ${buckets[2]}, ≤1: ${buckets[3]}`;
    lines.push(
      `relations ${kind}: ${rows.length} edges${kind === 'visual_similar' ? ` (curated ${curated})` : ''}; ${dist}`,
    );
  }
  lines.push(`relations total: ${result.rows.length} edges`);
  const r = result.report;
  lines.push(
    `relations phonetic_series: ${r.phoneticHeads} series heads; flagged exceptions: ${r.phoneticExceptions} (series cover only kanji_component rows with role=phonetic, so they are incomplete)`,
  );
  lines.push(
    `relations curated visual pairs skipped, endpoint outside the teach set: ${r.curatedSkippedOutsideTeachSet}`,
  );
  if (r.curatedSkippedSelf > 0)
    lines.push(`relations curated visual pairs skipped, same kanji twice: ${r.curatedSkippedSelf}`);
  return lines;
}

const ROW_KEYS = [
  'fromType',
  'fromId',
  'toType',
  'toId',
  'kind',
  'weight',
  'directed',
  'origin',
  'evidence',
  'source',
  'sourceVersion',
  'license',
] as const;

/** JSON with a fixed key order and a trailing newline: byte-stable for the same inputs. */
export function serialiseRelations(result: RelationsImportResult): string {
  const rows = result.rows.map((r) => {
    const out: Record<string, unknown> = {};
    for (const k of ROW_KEYS) out[k] = r[k];
    return out;
  });
  return `${stringify({ rows, report: result.report })}\n`;
}
