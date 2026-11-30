/** Feature tag import (W03-2 AC 3-4): feature_tag rows and the per-family counts for the run summary. */
import { computeTags, countFamilies } from '../domain/tags/index.ts';
import type { FeatureTagRow, TagInput } from '../domain/tags/index.ts';
import { stringify } from './json.ts';

export interface TagsImportResult {
  readonly rows: readonly FeatureTagRow[];
  readonly families: readonly (readonly [string, number])[];
}

export function importTags(input: TagInput): TagsImportResult {
  const rows = computeTags(input);
  return { rows, families: countFamilies(rows) };
}

/** Run summary: one `family: count` line per tag family. */
export function tagSummaryLines(result: TagsImportResult): readonly string[] {
  return result.families.map(([family, n]) => `tags ${family}: ${n}`);
}

const ROW_KEYS = [
  'itemType',
  'itemId',
  'tag',
  'source',
  'sourceVersion',
  'license',
] as const satisfies readonly (keyof FeatureTagRow)[];

/** JSON with a fixed key order and a trailing newline: byte-stable for the same inputs. */
export function serialiseTags(result: TagsImportResult): string {
  const rows = result.rows.map((r) => {
    const out: Record<string, unknown> = {};
    for (const k of ROW_KEYS) out[k] = r[k];
    return out;
  });
  return `${stringify({ rows, families: Object.fromEntries(result.families) })}\n`;
}
