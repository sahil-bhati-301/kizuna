/**
 * Machine checks on the draft keywords (W03-6 AC 3). A failing draft is flagged, never dropped.
 * Flag codes: W_WORDS, W_DUPLICATE, M_COMPONENT_LEAK, W_PROVENANCE, W_COPIED_MEANING.
 */
import { DRAFTED_BY } from './drafts.ts';
import type { DraftEntry } from './drafts.ts';

export type FlagCode =
  'W_WORDS' | 'W_DUPLICATE' | 'M_COMPONENT_LEAK' | 'W_PROVENANCE' | 'W_COPIED_MEANING';

export interface KanjiContext {
  readonly meanings: readonly string[];
  /** Component characters of the kanji. */
  readonly components: readonly string[];
}

export interface CheckResult {
  readonly kanji: string;
  readonly flags: readonly FlagCode[];
}

const WORD = /^[A-Za-z]+(?:['-][A-Za-z]+)*$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PACKET = /^\d{3}$/;
const norm = (s: string): string => s.trim().toLowerCase();

function provenanceOk(e: DraftEntry): boolean {
  return (
    e.drafted_by === DRAFTED_BY &&
    !!e.model?.trim() &&
    PACKET.test(e.packet ?? '') &&
    !!e.prompt_version?.trim() &&
    DATE.test(e.date ?? '') &&
    (e.status === 'draft' || e.status === 'reviewed')
  );
}

export function checkDrafts(
  entries: readonly DraftEntry[],
  context: ReadonlyMap<string, KanjiContext>,
): CheckResult[] {
  const keywordOf = new Map(entries.map((e) => [e.kanji, norm(e.keyword)]));
  const owners = new Map<string, number>();
  for (const e of entries) owners.set(norm(e.keyword), (owners.get(norm(e.keyword)) ?? 0) + 1);

  return entries.map((e) => {
    const flags: FlagCode[] = [];
    const words = e.keyword.trim().split(/\s+/);
    if (words.length < 1 || words.length > 3 || !words.every((w) => WORD.test(w)))
      flags.push('W_WORDS');
    if ((owners.get(norm(e.keyword)) ?? 0) > 1) flags.push('W_DUPLICATE');
    const ctx = context.get(e.kanji);
    if (ctx?.components.some((c) => c !== e.kanji && keywordOf.get(c) === norm(e.keyword)))
      flags.push('M_COMPONENT_LEAK');
    if (!provenanceOk(e)) flags.push('W_PROVENANCE');
    if (ctx?.meanings.some((m) => norm(m) === norm(e.keyword)) && !e.reason?.trim())
      flags.push('W_COPIED_MEANING');
    return { kanji: e.kanji, flags };
  });
}
