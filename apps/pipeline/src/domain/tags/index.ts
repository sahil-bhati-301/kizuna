/** Public API of feature tags (W03-2). */
export {
  TAG_LICENSE,
  TAG_SOURCE,
  TAG_SOURCE_VERSION,
  computeTags,
  countFamilies,
  strokeBucket,
} from './tags.ts';
export type {
  FeatureTagRow,
  TagInput,
  TagKanji,
  TagKanjiComponent,
  TagRadical,
  TagReading,
  TagWordKanji,
} from './tags.ts';
