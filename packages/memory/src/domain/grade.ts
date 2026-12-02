/** FSRS grade in v1: Hard and Easy are not used (spec memory.md §4.3). */
export type Grade = 'again' | 'good';

export interface AnswerFacts {
  readonly result: 'correct' | 'wrong' | 'dont_know';
  /** Any hint shown before answering. */
  readonly hinted: boolean;
  /** 1 = first try; 2 or more = a retry (for example after R_ALT_VALID). */
  readonly attempt: number;
}

/** Correct on the first try without help is Good; everything else is Again. */
export function gradeAnswer(facts: AnswerFacts): Grade {
  return facts.result === 'correct' && !facts.hinted && facts.attempt === 1 ? 'good' : 'again';
}
