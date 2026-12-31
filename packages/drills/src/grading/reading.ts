import { toHiragana } from 'wanakana';
import { findExact, MAX_COMPARED_LENGTH, nfkc } from './normalise.js';

/** NFKC, no whitespace, and katakana and romaji as hiragana. ー stays ー: it is not a vowel. */
export function normaliseReading(text: string): string {
  // The second NFKC joins a voicing mark that a space had kept apart from its kana.
  // Phones type a curly apostrophe in kin’en; WanaKana knows only the straight one.
  const compact = nfkc(nfkc(text).replace(/\s+/g, '')).replace(/[’‘ʼ`]/g, "'");
  if (compact.length > MAX_COMPARED_LENGTH) return compact;
  return toHiragana(compact, { convertLongVowelMark: false });
}

/** Exact match only: long vowels, small kana, voicing and okurigana are never forgiven. */
export function matchReading(
  text: string,
  accept: readonly string[],
  alternatives: readonly string[],
): { normalised: string; matched: string | null; isAlternative: boolean } {
  const normalised = normaliseReading(text);
  const accepted = findExact(accept, normalised, normaliseReading);
  if (accepted !== null) return { normalised, matched: accepted, isAlternative: false };
  const alternative = findExact(alternatives, normalised, normaliseReading);
  return { normalised, matched: alternative, isAlternative: alternative !== null };
}
