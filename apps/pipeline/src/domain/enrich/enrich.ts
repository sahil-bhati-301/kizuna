/**
 * Reading enrichment (W02-6; content.md §3.1 "Readings carry teaching metadata", pipeline.md §3.3
 * stage 4). Pure: no I/O; output order never depends on input order.
 *
 * Owner answers (WP OPEN-Q, session 12):
 * - Q1 a: `usage_weight` is the reading's share of its kanji's counted word_kanji rows, over all
 *   loaded words, unweighted. It sums to 1 per kanji, or every reading of the kanji is 0.
 * - Q2 a: the primary reading of a kind is the core reading with the highest weight, ties by
 *   lowest reading ID (code point order); none when the kind has no core reading.
 *
 * Decisions: D1 a row counts when it names a reading and its phenomenon is neither `irregular` nor
 * `jukujikun`; D2 `is_core` = Jōyō and at least one counted row from a common word; D3 nanori are
 * never primary; D4 the missing-core report covers on and kun only.
 */

export interface EnrichReading {
  readonly id: string;
  readonly kanjiLiteral: string;
  readonly kind: string;
  readonly isJoyo: boolean;
}

export interface EnrichRow {
  readonly wordEntSeq: number;
  readonly readingId: string | null;
  readonly phenomenon: string;
}

export interface EnrichInput<R extends EnrichReading> {
  readonly readings: readonly R[];
  readonly rows: readonly EnrichRow[];
  /** ent_seq of every word with is_common. */
  readonly commonWords: ReadonlySet<number>;
}

export interface Enrichment {
  readonly isCore: boolean;
  readonly isPrimaryOfKind: boolean;
  readonly usageWeight: number;
}

export interface MissingCore {
  readonly kanjiLiteral: string;
  readonly kind: string;
}

export interface TieBreak {
  readonly kanjiLiteral: string;
  readonly kind: string;
  readonly chosen: string;
  /** Every reading with the top weight, sorted. */
  readonly candidates: readonly string[];
}

export interface EnrichReport {
  readonly missingCore: readonly MissingCore[];
  readonly tieBreaks: readonly TieBreak[];
}

export interface EnrichResult<R extends EnrichReading> {
  /** Sorted by kanji code point, kind (on, kun, nanori), then ID. */
  readonly readings: readonly (R & Enrichment)[];
  readonly report: EnrichReport;
}

const KIND_ORDER: Readonly<Record<string, number>> = { on: 0, kun: 1, nanori: 2 };
const UNCOUNTED = new Set(['irregular', 'jukujikun']);

export function compareCodePoints(a: string, b: string): number {
  const x = [...a];
  const y = [...b];
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = x[i]!.codePointAt(0)! - y[i]!.codePointAt(0)!;
    if (d !== 0) return d;
  }
  return x.length - y.length;
}

function compareReadings(a: EnrichReading, b: EnrichReading): number {
  return (
    compareCodePoints(a.kanjiLiteral, b.kanjiLiteral) ||
    (KIND_ORDER[a.kind] ?? 3) - (KIND_ORDER[b.kind] ?? 3) ||
    compareCodePoints(a.id, b.id)
  );
}

export function enrichReadings<R extends EnrichReading>(input: EnrichInput<R>): EnrichResult<R> {
  const readings = [...input.readings].sort(compareReadings);
  const count = new Map<string, number>();
  const common = new Set<string>();
  for (const row of input.rows) {
    if (row.readingId === null || UNCOUNTED.has(row.phenomenon)) continue;
    count.set(row.readingId, (count.get(row.readingId) ?? 0) + 1);
    if (input.commonWords.has(row.wordEntSeq)) common.add(row.readingId);
  }

  const total = new Map<string, number>();
  for (const r of readings)
    total.set(r.kanjiLiteral, (total.get(r.kanjiLiteral) ?? 0) + (count.get(r.id) ?? 0));

  const weight = (r: R) => {
    const t = total.get(r.kanjiLiteral) ?? 0;
    return t === 0 ? 0 : (count.get(r.id) ?? 0) / t;
  };
  const isCore = (r: R) => r.isJoyo && common.has(r.id);

  // Group by kanji and kind (readings are sorted, so groups are contiguous).
  const groups = new Map<string, R[]>();
  for (const r of readings) {
    const key = `${r.kanjiLiteral}\u0000${r.kind}`;
    const g = groups.get(key);
    if (g) g.push(r);
    else groups.set(key, [r]);
  }

  const primary = new Set<string>();
  const missingCore: MissingCore[] = [];
  const tieBreaks: TieBreak[] = [];
  for (const g of groups.values()) {
    const { kanjiLiteral, kind } = g[0]!;
    if (kind === 'nanori') continue;
    const core = g.filter(isCore);
    if (core.length === 0) {
      if (g.some((r) => r.isJoyo)) missingCore.push({ kanjiLiteral, kind });
      continue;
    }
    const top = Math.max(...core.map(weight));
    const tied = core.filter((r) => weight(r) === top);
    primary.add(tied[0]!.id); // group is sorted by ID
    if (tied.length > 1)
      tieBreaks.push({
        kanjiLiteral,
        kind,
        chosen: tied[0]!.id,
        candidates: tied.map((r) => r.id),
      });
  }

  return {
    readings: readings.map((r) => ({
      ...r,
      isCore: isCore(r),
      isPrimaryOfKind: primary.has(r.id),
      usageWeight: weight(r),
    })),
    report: { missingCore, tieBreaks },
  };
}
