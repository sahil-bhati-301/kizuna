/** The tables an override may touch (W03-3 AC 1): natural key and the fields each row may carry. */
export type FieldType = 'string' | 'integer' | 'boolean' | 'list';

export interface FieldSpec {
  readonly type: FieldType;
  readonly nullable?: boolean;
  /** Settable with `set`, but an `add` row may leave it out (enrichment fills it). */
  readonly optional?: boolean;
}

export interface TableSpec {
  /** Natural key fields, in order. */
  readonly key: readonly string[];
  readonly fields: Readonly<Record<string, FieldSpec>>;
}

/** Provenance columns (W03-3 AC 4). Overrides never set them: an overridden row keeps upstream provenance (Q1 a). */
export const PROVENANCE_FIELDS = ['source', 'sourceVersion', 'license'] as const;

const str: FieldSpec = { type: 'string' };
const int: FieldSpec = { type: 'integer' };
const nullableInt: FieldSpec = { type: 'integer', nullable: true };
const bool: FieldSpec = { type: 'boolean' };
const optionalBool: FieldSpec = { type: 'boolean', optional: true };
const list: FieldSpec = { type: 'list' };
const provenance = { source: str, sourceVersion: str, license: str };

export const TABLES: Readonly<Record<string, TableSpec>> = {
  kanji: {
    key: ['literal'],
    fields: {
      literal: str,
      codepoint: int,
      strokes: int,
      radicalNumber: int,
      grade: nullableInt,
      freqRank: nullableInt,
      isJoyo: bool,
      meanings: list,
      ...provenance,
    },
  },
  readings: {
    key: ['id'],
    fields: {
      id: str,
      kanjiLiteral: str,
      kind: str,
      kana: str,
      okurigana: { type: 'string', nullable: true },
      isJoyo: bool,
      // W04-5 Q1 a: owner choices that close core-reading failures (set only).
      isCore: optionalBool,
      isPrimaryOfKind: optionalBool,
      ...provenance,
    },
  },
  kradfile: {
    key: ['literal'],
    fields: { literal: str, codepoint: int, components: list, ...provenance },
  },
};
