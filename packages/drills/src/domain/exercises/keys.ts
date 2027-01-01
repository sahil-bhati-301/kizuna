import type { ReleaseIndex, WordRow } from '@kizuna/content';
import type { ExerciseAnswerKey } from '@kizuna/contracts';
import { forgivenMistakes, numberFormsOf, spellingsOf, typoLimit } from '../../grading/meaning.js';
import { normaliseReading } from '../../grading/reading.js';
import { inBritish } from '../../grading/spelling.js';
import { byText, kanaForms, oncePerIndex, sameSpelling } from './content.js';
import type { Catalogue, Meaning, MeaningItem } from './content.js';

export type MeaningKey = Extract<ExerciseAnswerKey, { kind: 'meaning' }>;
type ReadingKey = Extract<ExerciseAnswerKey, { kind: 'reading' }>;

/** Which letters a text holds at least once, and at least twice (some letters share a bit). */
interface Letters {
  readonly once: number;
  readonly twice: number;
}

function lettersOf(chars: readonly string[]): Letters {
  let once = 0;
  let twice = 0;
  for (const char of chars) {
    const bit = 1 << (char.codePointAt(0)! % 32);
    twice |= once & bit;
    once |= bit;
  }
  return { once, twice };
}

function countBits(bits: number): number {
  let count = 0;
  for (let rest = bits; rest !== 0; rest &= rest - 1) count++;
  return count;
}

/** A typing mistake adds at most one letter and removes at most one: two bits in all. */
const maybeWithin = (mistakes: number, a: Letters, b: Letters): boolean =>
  countBits(a.once ^ b.once) + countBits(a.twice ^ b.twice) <= 2 * mistakes;

/**
 * All meanings of a catalogue, to find near ones without comparing with each. Of meanings that differ
 * only in British or American spelling, the first stands for all, as in the grader's `rejects`.
 */
export interface NearMeanings {
  /** By length: a meaning with two spellings is there once for each. */
  readonly byLength: ReadonlyMap<number, readonly (Meaning & Letters)[]>;
  /** By the British spelling. */
  readonly bySpelling: ReadonlyMap<string, Meaning>;
}

function nearMeanings({ all }: Catalogue): NearMeanings {
  const byLength = new Map<number, (Meaning & Letters)[]>();
  const bySpelling = new Map<string, Meaning>();
  for (const meaning of all.flatMap((item) => item.meanings)) {
    const british = inBritish(meaning.normalised);
    if (bySpelling.has(british)) continue;
    bySpelling.set(british, meaning);
    for (const spelling of spellingsOf(meaning.normalised)) {
      const chars = [...spelling];
      const entry = { ...meaning, ...lettersOf(chars) };
      const group = byLength.get(chars.length);
      if (group) group.push(entry);
      else byLength.set(chars.length, [entry]);
    }
  }
  return { byLength, bySpelling };
}

export const nearMeaningsOf = (
  catalogueOf: (ix: ReleaseIndex) => Catalogue,
): ((ix: ReleaseIndex) => NearMeanings) => oncePerIndex((ix) => nearMeanings(catalogueOf(ix)));

/**
 * The meanings of other items that the grader would otherwise forgive, as a typing mistake ("horse"
 * for "house") or as a plural ("plains" for "plain"). Another spelling of an accepted meaning is
 * none. The grader's own rules decide; length and letters only narrow the search.
 */
function rejectedMeanings(item: MeaningItem, near: NearMeanings): string[] {
  const accepted = new Set(item.meanings.map((m) => inBritish(m.normalised)));
  const rejected = new Set<string>();
  for (const meaning of accepted) {
    for (const form of numberFormsOf(meaning)) {
      const other = near.bySpelling.get(form);
      if (other && !accepted.has(form)) rejected.add(other.text);
    }

    for (const spelling of spellingsOf(meaning)) {
      const chars = [...spelling];
      const letters = lettersOf(chars);
      const limit = typoLimit(spelling);
      if (limit === 0) continue;
      for (let change = -limit; change <= limit; change++)
        for (const other of near.byLength.get(chars.length + change) ?? []) {
          if (!maybeWithin(limit, letters, other) || rejected.has(other.text)) continue;
          if (accepted.has(inBritish(other.normalised))) continue;
          if (forgivenMistakes(meaning, other.normalised) !== null) rejected.add(other.text);
        }
    }
  }
  return [...rejected].sort(byText);
}

export const meaningKey = (item: MeaningItem, near: NearMeanings): MeaningKey => ({
  kind: 'meaning',
  accept: item.meanings.map((m) => m.text),
  rejects: rejectedMeanings(item, near),
});

/** Every kana form of the entry; those of other entries with the same spelling are `altValid`. */
export function readingKey(
  ix: ReleaseIndex,
  word: WordRow,
): ReadingKey & Required<Pick<ReadingKey, 'altValid'>> {
  const seen = new Set<string>();
  const distinct = (forms: readonly string[]): string[] =>
    forms.filter((form) => {
      const normalised = normaliseReading(form);
      return !seen.has(normalised) && seen.add(normalised);
    });
  const accept = distinct(kanaForms(word));
  return { kind: 'reading', accept, altValid: distinct(sameSpelling(ix, word).flatMap(kanaForms)) };
}
