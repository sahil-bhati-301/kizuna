/**
 * Reading enrichment import (W02-6 AC 1-4): fills usage_weight, is_core and is_primary_of_kind
 * from the KANJIDIC2 readings, the W02-3 word_kanji rows and the W02-2 words' is_common.
 */
import { enrichReadings } from '../domain/enrich/index.ts';
import type { EnrichReport, Enrichment } from '../domain/enrich/index.ts';
import type { ReadingRow } from '../domain/kanjidic/index.ts';
import type { WordKanjiRow } from '../domain/furigana/index.ts';
import { stringify } from './json.ts';

export interface EnrichImportInput {
  readonly readings: readonly ReadingRow[];
  readonly rows: readonly WordKanjiRow[];
  readonly words: readonly { readonly entSeq: number; readonly isCommon: boolean }[];
}

export interface EnrichImportResult {
  readonly readings: readonly (ReadingRow & Enrichment)[];
  readonly report: EnrichReport;
}

export function importEnrichment(input: EnrichImportInput): EnrichImportResult {
  const commonWords = new Set(input.words.filter((w) => w.isCommon).map((w) => w.entSeq));
  return enrichReadings({ readings: input.readings, rows: input.rows, commonWords });
}

const READING_KEYS = [
  'id',
  'kanjiLiteral',
  'kind',
  'kana',
  'okurigana',
  'isJoyo',
  'isCore',
  'isPrimaryOfKind',
  'usageWeight',
  'source',
  'sourceVersion',
  'license',
] as const satisfies readonly (keyof (ReadingRow & Enrichment))[];

/** JSON with a fixed key order and a trailing newline: byte-stable for the same inputs. */
export function serialiseEnrichment(result: EnrichImportResult): string {
  const readings = result.readings.map((r) => {
    const out: Record<string, unknown> = {};
    for (const k of READING_KEYS) out[k] = r[k];
    return out;
  });
  return `${stringify({
    readings,
    report: {
      missingCore: result.report.missingCore.map((m) => ({ ...m })),
      tieBreaks: result.report.tieBreaks.map((t) => ({ ...t })),
    },
  })}\n`;
}
