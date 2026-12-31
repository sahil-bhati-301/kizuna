import type { Answer } from './learning.js';

/** How long the learner usually takes for one answer of this exercise type and input. */
export interface AnswerSpeed {
  readonly exerciseType: string;
  readonly mode: Answer['mode'];
  readonly seconds: number;
}

/** With fewer answers than this a median says little (W09-1 Q4a). */
const MIN_ANSWERS = 20;

/** The middle value, or the mean of the two middle ones; null below 20 answers. */
export function medianSeconds(latenciesMs: readonly number[]): number | null {
  const n = latenciesMs.length;
  if (n < MIN_ANSWERS) return null;
  const sorted = [...latenciesMs].sort((a, b) => a - b);
  return (sorted[Math.floor((n - 1) / 2)]! + sorted[Math.floor(n / 2)]!) / 2000;
}
