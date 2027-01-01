import { matchMeaning } from './meaning.js';
import { isBlank } from './normalise.js';
import { matchReading } from './reading.js';

export { kanaWhileTyping } from './reading.js';

/** Bump on any change that can alter a result: it is stored with every answer (engine version set). */
export const GRADER_VERSION = 'grading-2/wanakana-5.3.1';

/** What counts as right for one exercise. Texts are raw: the grader normalises both sides. */
export type AnswerKey =
  | {
      readonly kind: 'meaning';
      readonly accept: readonly string[];
      /** Meanings of other kanji that a typing mistake or a plural must never turn into a right answer. */
      readonly rejects?: readonly string[];
    }
  | {
      readonly kind: 'reading';
      /** Every reading that is right, for a word all readings of its dictionary entry (Q2). */
      readonly accept: readonly string[];
      /** Real readings that were not asked for: another entry, or the wrong kind of kanji reading. */
      readonly altValid?: readonly string[];
    }
  | { readonly kind: 'choice'; readonly correctOptionId: string };

export type AnswerResponse =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'choice'; readonly optionId: string }
  | { readonly kind: 'dont_know' };

export type GradeResult = 'correct' | 'wrong' | 'dont_know' | 'alt_valid';

export interface GradedAnswer {
  readonly result: GradeResult;
  /** The answer as compared: normalised text, the option ID, or '' for "I don't know". */
  readonly normalised: string;
  /** The entry of `accept` or `altValid` (as given), or the option ID, that matched; else null. */
  readonly matched: string | null;
  /** True only when a typing mistake in a meaning was forgiven. */
  readonly typoTolerated: boolean;
}

const wrong = (normalised: string): GradedAnswer => ({
  result: 'wrong',
  normalised,
  matched: null,
  typoTolerated: false,
});

/** Decides whether an answer is right. Pure and total: any text gives a result, nothing throws. */
export function grade(key: AnswerKey, response: AnswerResponse): GradedAnswer {
  if (response.kind === 'dont_know' || (response.kind === 'text' && isBlank(response.text))) {
    return { result: 'dont_know', normalised: '', matched: null, typoTolerated: false };
  }
  if (response.kind === 'choice') {
    const { optionId } = response;
    if (key.kind !== 'choice' || optionId !== key.correctOptionId) return wrong(optionId);
    return { result: 'correct', normalised: optionId, matched: optionId, typoTolerated: false };
  }
  switch (key.kind) {
    case 'meaning': {
      const match = matchMeaning(response.text, key.accept, key.rejects ?? []);
      return { result: match.matched === null ? 'wrong' : 'correct', ...match };
    }
    case 'reading': {
      const { normalised, matched, isAlternative } = matchReading(
        response.text,
        key.accept,
        key.altValid ?? [],
      );
      if (matched === null) return wrong(normalised);
      const result = isAlternative ? 'alt_valid' : 'correct';
      return { result, normalised, matched, typoTolerated: false };
    }
    case 'choice':
      return wrong(response.text);
  }
}
