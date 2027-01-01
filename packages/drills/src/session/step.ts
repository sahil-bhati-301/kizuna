/** One step of a running session: a question, or the card before one. */
export interface SessionStep {
  /** The steps of one item share this object. */
  readonly item: object;
  /** A card stands right before its question, and the two are never separated. */
  readonly input: 'choice' | 'typed' | 'card';
  /** Asked before in this session and missed. */
  readonly repeat: boolean;
  /** The chance of a right answer when the session was planned; null for a new item. */
  readonly recall?: number | null;
}

/** About the same kanji or word, or about a word and a kanji in it. */
export type IsRelated<S> = (a: S, b: S) => boolean;

export const isQuestion = ({ input }: SessionStep): boolean => input !== 'card';
