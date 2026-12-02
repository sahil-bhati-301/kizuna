/** Public API of release validation (W03-4 AC 1, 2, 3, 5). */
export {
  ALIGNED_WITHOUT_READING,
  KANJI_RULES,
  ciVerdict,
  summaryLines,
  validateRelease,
} from './validate.ts';
export type {
  CiVerdict,
  CurriculumWordFailure,
  DanglingRef,
  DroppedRow,
  KanjiFailure,
  KanjiRule,
  MissingAlignedWord,
  RuleCounts,
  Tables,
  ValidateInput,
  ValidationReport,
} from './validate.ts';
