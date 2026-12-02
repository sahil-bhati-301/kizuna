/** Public API of the overrides layer (W03-3). */
export {
  OverrideConflictError,
  OverrideError,
  ProvenanceError,
  StaleOverrideError,
  applyOverrides,
  assertProvenance,
  findProvenanceGaps,
  overrideCountLine,
  overrideSummaryLines,
  validateOverrideDocument,
  validateOverrideFiles,
} from './overrides.ts';
export type {
  AppliedOverride,
  ApplyResult,
  Change,
  Override,
  ProvenanceGap,
  Row,
  SetMode,
  Tables,
} from './overrides.ts';
export { overridesFromDecisions } from './from-decisions.ts';
export type { DecisionOverride, FromDecisions } from './from-decisions.ts';
export { PROVENANCE_FIELDS, TABLES } from './tables.ts';
