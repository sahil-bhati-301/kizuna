/** Relations v1 (W03-1): input and row types, answered constants (WP OPEN-Q Q1–Q7, all option a). */

/** Engine provenance on every derived row (pipeline.md §8.6; Q4 a). */
export const RELATION_SOURCE = 'kizuna-pipeline';
export const RELATION_SOURCE_VERSION = 'relations@1';
export const RELATION_LICENSE = 'CC BY-SA 4.0';

/** Q1 a: keep edges with weight ≥ 0.15, at most the top 20 per kanji. */
export const SHARES_COMPONENT_THRESHOLD = 0.15;
export const SHARES_COMPONENT_TOP_K = 20;
/** Q2 a: keep scores strictly above 0.5, at most the top 10 per kanji (curated pairs aside). */
export const VISUAL_THRESHOLD = 0.5;
export const VISUAL_TOP_K = 10;
/** Q3 a: a series member whose on'yomi does not match the head's gets a flagged edge of this weight. */
export const PHONETIC_EXCEPTION_WEIGHT = 0.25;
/** Q6: curated visual pairs have a fixed weight; the computed score goes in evidence. */
export const CURATED_WEIGHT = 1;
/** Q5: a kanji with no depth-1 components counts as one component, itself, at this position. */
export const WHOLE_POSITION = 'whole';

export const RELATION_KINDS = ['shares_component', 'visual_similar', 'phonetic_series'] as const;
export type RelationKind = (typeof RELATION_KINDS)[number];

export interface RelKanji {
  readonly literal: string;
  readonly strokes: number;
  readonly isJoyo: boolean;
}
export interface RelComponent {
  readonly slug: string;
  /** The kanji this component is, if any (the phonetic series head, Q3 a). */
  readonly kanjiLiteral: string | null;
}
export interface RelKanjiComponent {
  readonly kanjiLiteral: string;
  readonly componentSlug: string;
  readonly position: string;
  readonly role: string;
  readonly depth: number;
  readonly ord: number;
}
export interface RelReading {
  readonly kanjiLiteral: string;
  readonly kind: string;
  readonly kana: string;
  readonly isJoyo: boolean;
}
/** One entry of content/relations/visual-curated.yaml. */
export interface CuratedPair {
  readonly a: string;
  readonly b: string;
  readonly reason: string;
  readonly author: string;
}

export interface RelationInput {
  /** Every kanji with a stroke count; the Jōyō ones define N and df for the IDF (Q1 a). */
  readonly kanji: readonly RelKanji[];
  /** Edges only join kanji in this set (AC 4). Each must be in `kanji`. */
  readonly teachSet: readonly string[];
  readonly components: readonly RelComponent[];
  readonly kanjiComponents: readonly RelKanjiComponent[];
  readonly readings: readonly RelReading[];
  readonly curatedVisual: readonly CuratedPair[];
}

export interface RelationRow {
  readonly fromType: 'kanji';
  readonly fromId: string;
  readonly toType: 'kanji';
  readonly toId: string;
  readonly kind: RelationKind;
  readonly weight: number;
  readonly directed: boolean;
  readonly origin: 'computed' | 'curated';
  readonly evidence: Readonly<Record<string, unknown>>;
  readonly source: string;
  readonly sourceVersion: string;
  readonly license: string;
}

export interface RelationReport {
  /** Distinct curated pairs dropped because an endpoint is outside the teach set (Q7). */
  readonly curatedSkippedOutsideTeachSet: number;
  /** Curated entries naming the same kanji twice (no self-edges, AC 4). */
  readonly curatedSkippedSelf: number;
  /** Phonetic series heads with at least one edge. */
  readonly phoneticHeads: number;
  /** `phonetic_series` edges flagged `exception: true` (Q3 a). */
  readonly phoneticExceptions: number;
  /** Teach-set kanji with no edge of each kind (Q8: mutual top-k can leave a kanji isolated). */
  readonly isolated: Readonly<Record<RelationKind, number>>;
}

export interface RelationResult {
  readonly rows: readonly RelationRow[];
  readonly report: RelationReport;
}

const PROVENANCE = {
  source: RELATION_SOURCE,
  sourceVersion: RELATION_SOURCE_VERSION,
  license: RELATION_LICENSE,
} as const;

export function relationRow(
  kind: RelationKind,
  fromId: string,
  toId: string,
  weight: number,
  directed: boolean,
  origin: 'computed' | 'curated',
  evidence: Readonly<Record<string, unknown>>,
): RelationRow {
  return {
    fromType: 'kanji',
    fromId,
    toType: 'kanji',
    toId,
    kind,
    weight,
    directed,
    origin,
    evidence,
    ...PROVENANCE,
  };
}
