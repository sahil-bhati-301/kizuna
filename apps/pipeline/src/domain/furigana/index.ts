/** Public API of the JmdictFurigana parser and headword aligner (W02-3). */
export { FuriganaDataError, parseFuriganaLine, parseJmdictFurigana } from './parse.ts';
export type { FuriganaEntry, FuriganaSegment } from './parse.ts';
export { alignWords, PHENOMENA } from './align.ts';
export type {
  AlignInput,
  AlignReading,
  AlignResult,
  AlignWord,
  AlignmentReport,
  IrregularReason,
  IrregularWord,
  JmdictVersions,
  Phenomenon,
  Provenance,
  WordKanjiRow,
  WordRef,
} from './align.ts';
