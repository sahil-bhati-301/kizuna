/** Public API of relations v1 (W03-1). */
export { buildRelations, computeRelations } from './relations.ts';
export { componentIdf } from './shares-component.ts';
export { positionJaccard, sameLayout, strokeCloseness, visualScore } from './visual.ts';
export type { VisualTerms } from './visual.ts';
export { unvoiced } from './phonetic.ts';
export {
  CURATED_WEIGHT,
  PHONETIC_EXCEPTION_WEIGHT,
  RELATION_KINDS,
  RELATION_LICENSE,
  RELATION_SOURCE,
  RELATION_SOURCE_VERSION,
  SHARES_COMPONENT_THRESHOLD,
  SHARES_COMPONENT_TOP_K,
  VISUAL_THRESHOLD,
  VISUAL_TOP_K,
  WHOLE_POSITION,
} from './types.ts';
export type {
  CuratedPair,
  RelComponent,
  RelKanji,
  RelKanjiComponent,
  RelReading,
  RelationInput,
  RelationKind,
  RelationReport,
  RelationResult,
  RelationRow,
} from './types.ts';
