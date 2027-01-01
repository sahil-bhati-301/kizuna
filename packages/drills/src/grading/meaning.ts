import { findExact, MAX_COMPARED_LENGTH, nfkc } from './normalise.js';
import { inAmerican, inBritish } from './spelling.js';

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

/** The mistakes in `typed` if `accepted` forgives them, both as they are written, else null. */
function mistakesIn(accepted: string, typed: string): number | null {
  const limit = typoLimit(accepted);
  const chars = [...accepted];
  const typedChars = [...typed];
  if (limit === 0 || chars.length > MAX_COMPARED_LENGTH) return null;
  if (Math.abs(chars.length - typedChars.length) > limit) return null;
  if (digitsOf(accepted) !== digitsOf(typed)) return null;
  const mistakes = distance(chars, typedChars);
  return mistakes <= limit ? mistakes : null;
}

/** A normalised meaning in British spelling, and in American if that differs. */
export function spellingsOf(normalised: string): string[] {
  const british = inBritish(normalised);
  const american = inAmerican(normalised);
  return british === american ? [british] : [british, american];
}

/**
 * The number of typing mistakes in `typed` when `accepted` forgives them, else null. Both are
 * normalised and differ from each other. They are compared in British and in American spelling, and
 * the better result counts, so the spelling of either side never matters. The answer keys also use
 * it, to find the meanings that must be in `rejects`.
 */
export function forgivenMistakes(accepted: string, typed: string): number | null {
  const british = inBritish(accepted);
  const typedBritish = inBritish(typed);
  const mistakes = mistakesIn(british, typedBritish);
  const american = inAmerican(accepted);
  const typedAmerican = inAmerican(typed);
  if (american === british && typedAmerican === typedBritish) return mistakes;
  const others = mistakesIn(american, typedAmerican);
  return mistakes === null || others === null ? (mistakes ?? others) : Math.min(mistakes, others);
}

const MIN_SINGULAR_LENGTH = 3;

/**
 * The simple plurals (-s, -es, -ies) and singulars of a meaning of one word; none for a meaning with
 * a space or a digit. "ga" is too short to have the plural "gas", and "glas" ends in s, so "glass"
 * is not its plural. -es follows only a sound that needs it: "cares" is not more than one "car".
 */
export function numberFormsOf(word: string): string[] {
  if (!/^[\p{L}\p{M}]+$/u.test(word)) return [];
  const forms: string[] = [];
  if (word.length >= MIN_SINGULAR_LENGTH) forms.push(...pluralsOf(word));
  for (const [ending, singularEnding] of [
    ['s', ''],
    ['es', ''],
    ['ies', 'y'],
  ] as const) {
    if (!word.endsWith(ending)) continue;
    const singular = word.slice(0, -ending.length) + singularEnding;
    if (singular.length >= MIN_SINGULAR_LENGTH && pluralsOf(singular).includes(word))
      forms.push(singular);
  }
  return forms;
}

function pluralsOf(singular: string): string[] {
  const plurals: string[] = [];
  if (!singular.endsWith('s')) plurals.push(`${singular}s`);
  if (/(?:s|x|z|ch|sh|o)$/.test(singular)) plurals.push(`${singular}es`);
  if (/[^aeiou]y$/.test(singular)) plurals.push(`${singular.slice(0, -1)}ies`);
  return plurals;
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

const inOneSpelling = (text: string): string => inBritish(normaliseMeaning(text));

/**
 * The order: exact, the other spelling, `rejects`, plural or singular, typing mistakes. So a real
 * mix-up is never forgiven, and another spelling of an accepted meaning is never a mix-up.
 */
export function matchMeaning(
  text: string,
  accept: readonly string[],
  rejects: readonly string[],
): { normalised: string; matched: string | null; typoTolerated: boolean } {
  const normalised = normaliseMeaning(text);
  const typed = inBritish(normalised);
  const found = (matched: string | null, typoTolerated = false) => ({
    normalised,
    matched,
    typoTolerated,
  });

  const same =
    findExact(accept, normalised, normaliseMeaning) ?? findExact(accept, typed, inOneSpelling);
  if (same !== null) return found(same);
  if (findExact(rejects, typed, inOneSpelling) !== null) return found(null);
  const otherNumber = numberFormsOf(typed);
  const plural = accept.find((entry) => otherNumber.includes(inOneSpelling(entry)));
  if (plural !== undefined) return found(plural);
  const closest = findClosest(accept, normalised);
  return found(closest, closest !== null);
}
