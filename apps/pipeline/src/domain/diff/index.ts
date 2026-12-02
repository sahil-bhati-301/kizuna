/** Public API of the release diff (W03-4 AC 4). */
export {
  DIFF_TABLES,
  DuplicateKeyError,
  EMPTY_FINGERPRINT,
  HASH_HEX_CHARS,
  KEY_FIELDS,
  compareKeys,
  coreGained,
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
