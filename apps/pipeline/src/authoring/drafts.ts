/**
 * The draft keyword file (W03-6 AC 2, 3): entries, provenance, merge. Pure.
 * `status: reviewed` entries belong to the owner; a merge never overwrites them.
 */
import { parse, stringify } from 'yaml';

export const DRAFTED_BY = 'claude-code';

export interface DraftEntry {
  readonly kanji: string;
  readonly keyword: string;
  /** Why a keyword equal to a KANJIDIC2 meaning is kept. */
  readonly reason?: string;
  readonly drafted_by?: string;
  readonly model?: string;
  readonly packet?: string;
  readonly prompt_version?: string;
  readonly date?: string;
  readonly status?: string;
}

const KEYS = [
  'kanji',
  'keyword',
  'reason',
  'drafted_by',
  'model',
  'packet',
  'prompt_version',
  'date',
  'status',
] as const satisfies readonly (keyof DraftEntry)[];

export class DraftFileError extends Error {}

const asText = (v: unknown): string | undefined =>
  v === undefined || v === null ? undefined : String(v);

export function parseDrafts(text: string): DraftEntry[] {
  const doc = parse(text) as { entries?: unknown } | null;
  const list = doc?.entries ?? [];
  if (!Array.isArray(list))
    throw new DraftFileError('keywords.draft.yaml: "entries" must be a list');
  return list.map((raw: Record<string, unknown>, i) => {
    const kanji = asText(raw?.kanji);
    const keyword = asText(raw?.keyword);
    if (!kanji || keyword === undefined)
      throw new DraftFileError(`keywords.draft.yaml: entry #${i + 1} needs "kanji" and "keyword"`);
    const entry: Record<string, string> = {};
    for (const k of KEYS) {
      const v = asText(raw[k]);
      if (v !== undefined) entry[k] = v;
    }
    return entry as unknown as DraftEntry;
  });
}

export function serialiseDrafts(entries: readonly DraftEntry[]): string {
  const sorted = [...entries].sort(
    (a, b) => (a.kanji.codePointAt(0) ?? 0) - (b.kanji.codePointAt(0) ?? 0),
  );
  const rows = sorted.map((e) => {
    const out: Record<string, string> = {};
    for (const k of KEYS) if (e[k] !== undefined) out[k] = e[k] as string;
    return out;
  });
  return stringify({ entries: rows }, { lineWidth: 0 });
}

export const isReviewed = (e: DraftEntry): boolean => e.status === 'reviewed';

/** New drafts replace old drafts; a reviewed entry is kept and the new one for it is dropped. */
export function mergeDrafts(
  existing: readonly DraftEntry[],
  incoming: readonly DraftEntry[],
): { entries: DraftEntry[]; skippedReviewed: string[] } {
  const byKanji = new Map(existing.map((e) => [e.kanji, e]));
  const skippedReviewed: string[] = [];
  for (const e of incoming) {
    const old = byKanji.get(e.kanji);
    if (old && isReviewed(old)) skippedReviewed.push(e.kanji);
    else byKanji.set(e.kanji, e);
  }
  return { entries: [...byKanji.values()], skippedReviewed };
}
