/**
 * Longest text (in characters) that is converted to kana or checked for typing mistakes. Longer
 * texts are compared exactly: WanaKana recurses per character and the distance needs a full table.
 */
export const MAX_COMPARED_LENGTH = 200;

/** Unicode NFKC: full-width Latin, half-width kana and similar variants become one form. */
export const nfkc = (text: string): string => text.normalize('NFKC');

/** True for text without any visible character: the learner gave no answer. */
export const isBlank = (text: string): boolean => text.trim() === '';

/** The first raw entry whose normalised form equals `typed`, or null. An empty text never matches. */
export const findExact = (
  entries: readonly string[],
  typed: string,
  normalise: (text: string) => string,
): string | null =>
  typed === '' ? null : (entries.find((entry) => normalise(entry) === typed) ?? null);
