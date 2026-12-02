import { traceStage, type FacetFamily, type Trace } from '@kizuna/memory';

// W04-3 stub planner (replaced by the W09 planner). Spec: drills §6.2 (due ordering, budget,
// backlog guard, catch-up), §6.5 (vocabulary unlock), §6.6 (relearn after about 5 items),
// memory §4.1 (facet set; `recognition` unlocks at meaning Young). Pure: time comes in as `now`.

export type ExerciseMode = 'typed' | 'mc';

/** Median latency per exercise type in ms (§6.2: the budget is converted with these). */
export interface MedianLatency {
  readonly typed: number;
  readonly mc: number;
}

/** What the planner needs to know about one trace. */
export interface PlannerTrace {
  readonly id: string;
  readonly state: 'learning' | 'graduated';
  /** The exercise type the trace would be shown as today. */
  readonly mode: ExerciseMode;
  /** Learning: rule-based `due_at`. Graduated: informational only (R decides). */
  readonly dueAt: Date;
  /** Graduated: the scheduler's R at `now`. Learning: null (no R yet). */
  readonly retrievability: number | null;
}

export interface PlanInput {
  readonly now: Date;
  readonly traces: readonly PlannerTrace[];
  /** Kanji not yet introduced, in curriculum order. */
  readonly curriculum: readonly string[];
  readonly goalMs: number;
  readonly medianMs: MedianLatency;
  /** Daily new limit (Q1). */
  readonly newLimit: number;
  /** Desired retention r: graduated traces with R ≤ r are due. */
  readonly retention: number;
}

export interface DayPlan {
  /** Q4a: items the goal buys at the median latency weighted by the due type mix. */
  readonly capacity: number;
  /** Backlog guard: due items exceed 2× capacity. */
  readonly catchUp: boolean;
  /** Due items in order, at most `capacity`. */
  readonly due: readonly PlannerTrace[];
  /**
   * New kanji offered, in curriculum order, at most the new limit; none on catch-up days. Q5a: the
   * day simulation stops lessons once the time budget is spent.
   */
  readonly newKanji: readonly string[];
}

/** AC2: the goal as item counts per exercise type, rounded down (never over budget). */
export function budgetToItems(goalMs: number, medianMs: MedianLatency): MedianLatency {
  return {
    typed: Math.floor(goalMs / medianMs.typed),
    mc: Math.floor(goalMs / medianMs.mc),
  };
}

/**
 * Q4a: daily capacity = goal ÷ the median latency weighted by the type mix of the due items,
 * rounded down. With nothing due, the typed median (the conservative case) is used.
 */
export function dailyCapacity(
  goalMs: number,
  medianMs: MedianLatency,
  mix: { readonly typed: number; readonly mc: number },
): number {
  const n = mix.typed + mix.mc;
  if (n === 0) return Math.floor(goalMs / medianMs.typed);
  // goal ÷ (Σ latency / n), written as one division to keep integer cases exact.
  return Math.floor((goalMs * n) / (mix.typed * medianMs.typed + mix.mc * medianMs.mc));
}

/** Catch-up: graduated traces with R ≥ 0.5 are still salvageable (§6.2). */
const SALVAGEABLE_R = 0.5;

const byDueAt = (a: PlannerTrace, b: PlannerTrace) => a.dueAt.getTime() - b.dueAt.getTime();
const byR = (a: PlannerTrace, b: PlannerTrace) => a.retrievability! - b.retrievability!;

/**
 * One study day of the stub planner (AC1). Due reviews claim the budget first, up to 100%:
 * Learning traces whose `due_at` has passed (oldest first), then graduated traces with R ≤ r
 * (lowest R first; in catch-up the salvageable ones, R ≥ 0.5, go before the rest). If due items
 * exceed 2× capacity the day is catch-up and new items drop to 0.
 */
export function planDay(input: PlanInput): DayPlan {
  const now = input.now.getTime();
  const learning: PlannerTrace[] = [];
  const graduated: PlannerTrace[] = [];
  const mix = { typed: 0, mc: 0 };
  for (const t of input.traces) {
    if (t.state === 'learning') {
      if (t.dueAt.getTime() > now) continue;
      learning.push(t);
    } else {
      if (t.retrievability === null || !(t.retrievability <= input.retention)) continue;
      graduated.push(t);
    }
    mix[t.mode]++;
  }
  const capacity = dailyCapacity(input.goalMs, input.medianMs, mix);
  const eligible = learning.length + graduated.length;
  const catchUp = eligible > 2 * capacity;

  learning.sort(byDueAt);
  graduated.sort(byR);
  const ordered = catchUp
    ? [
        ...learning,
        ...graduated.filter((t) => t.retrievability! >= SALVAGEABLE_R),
        ...graduated.filter((t) => t.retrievability! < SALVAGEABLE_R),
      ]
    : [...learning, ...graduated];

  return {
    capacity,
    catchUp,
    due: ordered.slice(0, Math.max(0, capacity)),
    newKanji: catchUp ? [] : input.curriculum.slice(0, Math.max(0, input.newLimit)),
  };
}

/** §6.6: a failed item is re-queued after the next 5 items (appended if fewer remain). */
export const RELEARN_GAP = 5;

export function requeueRelearn<T>(queue: readonly T[], item: T): T[] {
  const at = Math.min(RELEARN_GAP, queue.length);
  return [...queue.slice(0, at), item, ...queue.slice(at)];
}

// --- Curriculum (the W04-6 snapshot shape, `kizuna-sim-curriculum@1`) ---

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
  readonly hasCoreOn: boolean;
  readonly hasCoreKun: boolean;
  readonly coreReadings: readonly CurriculumReading[];
}

export interface CurriculumWord {
  readonly id: number;
  readonly kanji: readonly string[];
  readonly readings: readonly (string | null)[];
}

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
