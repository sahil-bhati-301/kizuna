/** Public API of the release diff (W03-4 AC 4). */
export {
  DIFF_TABLES,
  DuplicateKeyError,
  EMPTY_FINGERPRINT,
  KEY_FIELDS,
  compareKeys,
  diffReleases,
  fingerprint,
  rowKey,
} from './diff.ts';
export type {
  AlignmentMeaning,
  Fingerprint,
  FingerprintInput,
  MeaningChange,
  ReadingMeaning,
  ReleaseDiff,
  Row,
  TableDiff,
} from './diff.ts';
