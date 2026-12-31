import { findExact, MAX_COMPARED_LENGTH, nfkc } from './normalise.js';

const CLOSING: Readonly<Record<string, string>> = { '(': ')', '[': ']', '{': '}' };

/** Removes bracketed text, nested too, in one pass. A bracket without its partner stays. */
function removeBracketed(text: string): string {
  const kept: string[] = [];
  const open: { closing: string; start: number }[] = [];
  for (const char of text) {
    const innermost = open.at(-1);
    if (char === innermost?.closing) {
      kept.length = innermost.start;
      open.pop();
      continue;
    }
    const closing = CLOSING[char];
    if (closing !== undefined) open.push({ closing, start: kept.length });
    kept.push(char);
  }
  return kept.join('');
}

/** Apostrophes go; every other run of characters that are not letters or digits is one space. */
const toWords = (text: string): string =>
  text
    .replace(/['’‘ʼ`]/g, '')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();

/** NFKC, lower case, no bracketed text or punctuation, and without one leading to/a/an/the. */
export function normaliseMeaning(text: string): string {
  const lower = nfkc(text).toLowerCase();
  const words = toWords(removeBracketed(lower)) || toWords(lower);
  return words.replace(/^(?:to|an?|the) /, '');
}

/** Typing mistakes forgiven for a normalised accepted meaning (Q1); spaces do not count. */
export function typoLimit(accepted: string): number {
  const letters = [...accepted.replaceAll(' ', '')].length;
  if (letters <= 4) return 0;
  return letters <= 8 ? 1 : 2;
}

/** The digits of a text in order. A wrong digit is a different number, never a typing mistake. */
const digitsOf = (text: string): string => text.replace(/\P{N}+/gu, '');

/**
 * Unrestricted Damerau-Levenshtein distance (Lowrance and Wagner): insert, delete, replace, or swap
 * two neighbours, where swapped letters may also have been edited apart.
 */
function distance(a: readonly string[], b: readonly string[]): number {
  const unreachable = a.length + b.length;
  // rows[i][j]: distance between the first i characters of a and the first j of b.
  const rows: number[][] = [Array.from({ length: b.length + 1 }, (_, j) => j)];
  const at = (i: number, j: number): number => rows[i]?.[j] ?? unreachable;
  /** Per character, the last position in a (from 1) that held it, before the current row. */
  const lastInA = new Map<string, number>();

  a.forEach((charA, indexA) => {
    const i = indexA + 1;
    const row = [i];
    rows.push(row);
    let lastMatchInB = 0;
    b.forEach((charB, indexB) => {
      const j = indexB + 1;
      const swapI = lastInA.get(charB) ?? 0;
      const swapJ = lastMatchInB;
      const same = charA === charB;
      const swapped =
        swapI > 0 && swapJ > 0
          ? at(swapI - 1, swapJ - 1) + (i - swapI - 1) + 1 + (j - swapJ - 1)
          : unreachable;
      row.push(
        Math.min(at(i - 1, j - 1) + (same ? 0 : 1), at(i, j - 1) + 1, at(i - 1, j) + 1, swapped),
      );
      if (same) lastMatchInB = j;
    });
    lastInA.set(charA, i);
  });
  return at(a.length, b.length);
}

/**
 * The number of typing mistakes in `typed` when `accepted` forgives them, else null. Both are
 * normalised and differ from each other. The answer keys also use it, to find the meanings that
 * must be in `rejects`.
 */
export function forgivenMistakes(accepted: string, typed: string): number | null {
  const limit = typoLimit(accepted);
  const chars = [...accepted];
  const typedChars = [...typed];
  if (limit === 0 || chars.length > MAX_COMPARED_LENGTH) return null;
  if (Math.abs(chars.length - typedChars.length) > limit) return null;
  if (digitsOf(accepted) !== digitsOf(typed)) return null;
  const mistakes = distance(chars, typedChars);
  return mistakes <= limit ? mistakes : null;
}

/** The accepted meaning closest to `typed` within its own limit; on a tie the first in the list. */
function findClosest(accept: readonly string[], typed: string): string | null {
  let closest: string | null = null;
  let best = Infinity;
  for (const entry of accept) {
    const mistakes = forgivenMistakes(normaliseMeaning(entry), typed);
    if (mistakes !== null && mistakes < best) {
      closest = entry;
      best = mistakes;
    }
  }
  return closest;
}

/** Exact match first, then `rejects`, then typing mistakes: a real mix-up is never forgiven. */
export function matchMeaning(
  text: string,
  accept: readonly string[],
  rejects: readonly string[],
): { normalised: string; matched: string | null; typoTolerated: boolean } {
  const normalised = normaliseMeaning(text);
  const exact = findExact(accept, normalised, normaliseMeaning);
  if (exact !== null) return { normalised, matched: exact, typoTolerated: false };
  const rejected = findExact(rejects, normalised, normaliseMeaning) !== null;
  const closest = rejected ? null : findClosest(accept, normalised);
  return { normalised, matched: closest, typoTolerated: closest !== null };
}
