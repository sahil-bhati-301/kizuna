import { traceStage, type FacetFamily, type Trace } from '@kizuna/memory';

// What a learner can learn, and when it unlocks: the curriculum snapshot, words (drills §6.5) and the
// facet set (memory §4.1). Words keep this rule until W10-2; the app's planner chooses the rest.

export interface CurriculumReading {
  readonly id: string;
  readonly kind: 'on' | 'kun';
  readonly kana: string;
  readonly isPrimaryOfKind: boolean;
  /** Common words for this core reading, frequency-ranked (§6.5). */
  readonly words: readonly number[];
}

export interface CurriculumKanji {
  readonly literal: string;
  readonly order: number;
  /** The kanji it is easily confused with; absent when there are none. */
  readonly lookAlikes?: readonly string[];
  readonly hasCoreOn: boolean;
  readonly hasCoreKun: boolean;
  readonly coreReadings: readonly CurriculumReading[];
}

export interface CurriculumWord {
  readonly id: number;
  readonly kanji: readonly string[];
  readonly readings: readonly (string | null)[];
}

/** The W04-6 snapshot shape. The kanji are in the order of the app's track (W10-1). */
export interface SimCurriculum {
  readonly format: 'kizuna-sim-curriculum@1';
  readonly release: { readonly semver: string; readonly fingerprintSha256: string };
  readonly kanji: readonly CurriculumKanji[];
  readonly words: readonly CurriculumWord[];
}

/** §6.5, memory §4.1: a word unlocks once every one of its kanji has `meaning` at S ≥ 3 days. */
export const WORD_UNLOCK_STABILITY = 3;

/** Words listed under some core reading of the curriculum: the only ones that ever unlock. */
export function listedWords(curriculum: {
  readonly kanji: readonly Pick<CurriculumKanji, 'coreReadings'>[];
}): ReadonlySet<number> {
  const out = new Set<number>();
  for (const k of curriculum.kanji)
    for (const r of k.coreReadings) for (const w of r.words) out.add(w);
  return out;
}

/**
 * The words among `candidates` that unlock now: listed, not yet unlocked, and every kanji has
 * meaning S ≥ 3 days (`meaningStability`: kanji literal → S; absent means not learned).
 */
export function unlockWordsAmong(
  candidates: Iterable<Pick<CurriculumWord, 'id' | 'kanji'>>,
  listed: ReadonlySet<number>,
  meaningStability: ReadonlyMap<string, number>,
  unlocked: ReadonlySet<number>,
): number[] {
  const out: number[] = [];
  for (const w of candidates) {
    if (unlocked.has(w.id) || !listed.has(w.id) || w.kanji.length === 0) continue;
    if (w.kanji.every((k) => (meaningStability.get(k) ?? 0) >= WORD_UNLOCK_STABILITY)) {
      out.push(w.id);
    }
  }
  return out;
}

/** All words that unlock now, in curriculum word order. */
export function unlockWords(
  curriculum: {
    readonly kanji: readonly Pick<CurriculumKanji, 'coreReadings'>[];
    readonly words: readonly Pick<CurriculumWord, 'id' | 'kanji'>[];
  },
  meaningStability: ReadonlyMap<string, number>,
  unlocked: ReadonlySet<number>,
): number[] {
  return unlockWordsAmong(curriculum.words, listedWords(curriculum), meaningStability, unlocked);
}

// --- Facet set (AC3) ---

/**
 * Traces a kanji lesson creates: `meaning`, plus `reading_on` / `reading_kun` when switched on and
 * the kanji has that core reading. `recognition` is never created at the lesson (it unlocks at
 * meaning Young).
 */
export function kanjiFacetsAtLesson(
  facets: readonly FacetFamily[],
  kanji: Pick<CurriculumKanji, 'hasCoreOn' | 'hasCoreKun'>,
): FacetFamily[] {
  const out: FacetFamily[] = [];
  if (facets.includes('meaning')) out.push('meaning');
  if (facets.includes('reading_on') && kanji.hasCoreOn) out.push('reading_on');
  if (facets.includes('reading_kun') && kanji.hasCoreKun) out.push('reading_kun');
  return out;
}

/** Traces an unlocked word creates: `context` and `word_meaning` when switched on. */
export function wordFacets(facets: readonly FacetFamily[]): FacetFamily[] {
  return (['context', 'word_meaning'] as const).filter((f) => facets.includes(f));
}

/** memory §4.1: `recognition` unlocks once the kanji's `meaning` trace is Young or better. */
export function recognitionUnlocked(meaning: Trace | null): boolean {
  const stage = traceStage(meaning);
  return stage !== 'new' && stage !== 'learning';
}
