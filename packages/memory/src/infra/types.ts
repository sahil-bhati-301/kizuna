import type { FacetFamily } from '../domain/params.js';

export type ItemType = 'kanji' | 'word';
export type Facet = FacetFamily;

/** The current user, taken from `app.user_id`; a missing setting matches and writes nothing. */
export const CURRENT_USER = `nullif(current_setting('app.user_id', true), '')::uuid`;

/** jsonb parameters are sent as text: pg would turn a top-level array into a Postgres array. */
export const json = (value: unknown): string | null =>
  value === null || value === undefined ? null : JSON.stringify(value);
