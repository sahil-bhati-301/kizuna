import { toHiragana } from 'wanakana';
import { findExact, MAX_COMPARED_LENGTH, nfkc } from './normalise.js';

/** NFKC without whitespace. */
function compactOf(text: string): string {
  // The second NFKC joins a voicing mark that a space had kept apart from its kana.
  // Phones type a curly apostrophe in kin’en; WanaKana knows only the straight one.
  return nfkc(nfkc(text).replace(/\s+/g, '')).replace(/[’‘ʼ`]/g, "'");
}

/**
 * Our own rule for ん, ahead of WanaKana: it is typed n, nn or n'. Before a vowel or y, the last n
 * belongs to the next kana: onna and onnna are おんな, konnyaku is こんにゃく.
 */
const withKanaN = (romaji: string): string =>
  romaji.replace(/(n+)('?)(?=(.?))/gi, (_all, ns: string, apostrophe: string, next: string) => {
    const startsNextKana = apostrophe === '' && /[aiueoy]/i.test(next);
    const rest = startsNextKana ? ns.length - 1 : ns.length;
    return 'ん'.repeat(Math.ceil(rest / 2)) + (startsNextKana ? 'n' : '');
  });

/** All romaji and katakana as hiragana. In Hepburn, っち is tchi; WanaKana knows only cchi. */
const toKana = (text: string): string =>
  toHiragana(withKanaN(text.replace(/tch/gi, 'cch')), { convertLongVowelMark: false });

/** NFKC, no whitespace, and katakana and romaji as hiragana. ー stays ー: it is not a vowel. */
export function normaliseReading(text: string): string {
  const compact = compactOf(text);
  return compact.length > MAX_COMPARED_LENGTH ? compact : toKana(compact);
}

/**
 * The text of a reading field after a key was typed: as `normaliseReading`, but romaji at the end
 * that waits for its vowel stays (k, n, nn, tch). Typing key by key and then marking gives the same
 * kana as marking the whole text at once.
 */
export function kanaWhileTyping(text: string): string {
  const compact = compactOf(text);
  if (compact.length > MAX_COMPARED_LENGTH) return compact;
  const waiting = /[b-df-hj-np-tv-z']*$/i.exec(compact)?.[0] ?? '';
  const done = compact.slice(0, compact.length - waiting.length);
  // In hon + m, the n is certain; at the very end it may still become na or nya.
  const lastN = /n*$/i.exec(waiting)?.[0] ?? '';
  return toKana(done) + withKanaN(waiting.slice(0, waiting.length - lastN.length)) + lastN;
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
