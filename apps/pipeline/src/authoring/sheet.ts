/** Review sheet (W03-6 AC 4): unreviewed drafts as CSV, 120 per batch, with an empty decision column. */
import { checkDrafts } from './check.ts';
import type { KanjiContext } from './check.ts';
import { isReviewed } from './drafts.ts';
import type { DraftEntry } from './drafts.ts';
import { PACKET_SIZE } from './packets.ts';
import type { PacketKanji } from './packets.ts';

export const SHEET_HEADER = [
  'kanji',
  'meanings',
  'components',
  'example words',
  'draft',
  'flags',
  'decision',
];

const field = (s: string): string => (/[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);

export function unreviewedBatch(
  entries: readonly DraftEntry[],
  batch: number,
  size: number = PACKET_SIZE,
): DraftEntry[] {
  const open = entries
    .filter((e) => !isReviewed(e))
    .sort((a, b) => (a.kanji.codePointAt(0) ?? 0) - (b.kanji.codePointAt(0) ?? 0));
  return open.slice((batch - 1) * size, batch * size);
}

export function renderSheet(
  entries: readonly DraftEntry[],
  kanji: ReadonlyMap<string, PacketKanji>,
  batch = 1,
): string {
  const context = new Map<string, KanjiContext>();
  for (const [literal, k] of kanji)
    context.set(literal, { meanings: k.meanings, components: k.components.map((c) => c.char) });
  const flagsOf = new Map(checkDrafts(entries, context).map((r) => [r.kanji, r.flags]));
  const rows = unreviewedBatch(entries, batch).map((e) => {
    const k = kanji.get(e.kanji);
    return [
      e.kanji,
      (k?.meanings ?? []).join('; '),
      (k?.components ?? []).map((c) => (c.keyword ? `${c.char}=${c.keyword}` : c.char)).join('; '),
      (k?.words ?? []).map((w) => `${w.word} (${w.reading}): ${w.gloss}`).join('; '),
      e.keyword,
      (flagsOf.get(e.kanji) ?? []).join(' '),
      '',
    ];
  });
  return [SHEET_HEADER, ...rows].map((r) => r.map(field).join(',')).join('\n') + '\n';
}
