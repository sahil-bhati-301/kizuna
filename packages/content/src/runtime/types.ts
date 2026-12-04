import type {
  Component,
  FeatureTag,
  IdRedirect,
  ItemKeyword,
  Kanji,
  KanjiComponent,
  Radical,
  Reading,
  Relation,
  Word,
  WordKanji,
} from '../types/index.js';

type Bare<T> = Omit<T, 'source' | 'sourceVersion' | 'license'>;

// Provenance columns stay in the database; the index drops them to keep the heap small.
export type KanjiRow = Bare<Kanji>;
export type RadicalRow = Bare<Radical>;
export type ComponentRow = Bare<Component>;
export type KanjiComponentRow = Bare<KanjiComponent>;
export type ReadingRow = Bare<Reading>;
export type WordRow = Bare<Word>;
export type WordKanjiRow = Bare<WordKanji>;
export type RelationRow = Bare<Relation>;
export type FeatureTagRow = Bare<FeatureTag>;
export type ItemKeywordRow = Bare<ItemKeyword>;
export type IdRedirectRow = Bare<IdRedirect>;

/** Item types that carry IDs in relations, tags, keywords and redirects. Word IDs are `ent_seq` as text. */
export type ItemType = 'kanji' | 'word' | 'radical' | 'component';

/** Rows of the indexed tables (Q1 a: everything except `sentence` and `mnemonic`). */
export interface ReleaseRows {
  readonly radical: readonly RadicalRow[];
  readonly kanji: readonly KanjiRow[];
  readonly component: readonly ComponentRow[];
  readonly kanjiComponent: readonly KanjiComponentRow[];
  readonly reading: readonly ReadingRow[];
  readonly word: readonly WordRow[];
  readonly wordKanji: readonly WordKanjiRow[];
  readonly relation: readonly RelationRow[];
  readonly featureTag: readonly FeatureTagRow[];
  readonly itemKeyword: readonly ItemKeywordRow[];
  readonly idRedirect: readonly IdRedirectRow[];
}

export type IndexedTable = keyof ReleaseRows;

export interface ReleaseIndex {
  readonly semver: string;
  readonly contentSha256: string;
  /** Row count per indexed table. */
  readonly counts: Readonly<Record<IndexedTable, number>>;
  readonly kanjiByLiteral: ReadonlyMap<string, KanjiRow>;
  readonly wordById: ReadonlyMap<number, WordRow>;
  readonly readingById: ReadonlyMap<string, ReadingRow>;
  readonly readingsByKanji: ReadonlyMap<string, readonly ReadingRow[]>;
  readonly componentsByKanji: ReadonlyMap<string, readonly KanjiComponentRow[]>;
  readonly componentBySlug: ReadonlyMap<string, ComponentRow>;
  readonly radicalByNumber: ReadonlyMap<number, RadicalRow>;
  readonly wordKanjiByWord: ReadonlyMap<number, readonly WordKanjiRow[]>;
  readonly wordsByKanji: ReadonlyMap<string, readonly WordRow[]>;
  readonly wordsByReading: ReadonlyMap<string, readonly WordRow[]>;
  readonly relationsByItem: ReadonlyMap<string, readonly RelationRow[]>;
  readonly tagsByItem: ReadonlyMap<string, readonly string[]>;
  readonly keywordByItem: ReadonlyMap<string, string>;
  readonly redirects: ReadonlyMap<string, string>;
}
