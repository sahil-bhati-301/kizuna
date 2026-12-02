import type { Rng } from '@kizuna/kernel';

/** Same values as memory's `AnswerFacts.result`. */
export type AnswerResult = 'correct' | 'wrong' | 'dont_know';

export type AnswerPrompt =
  | { readonly mode: 'typed'; readonly recall: number }
  | { readonly mode: 'mc'; readonly recall: number; readonly k: number };

/**
 * One simulated answer (W04-2 AC2). Typed: correct with probability R; a failed recall is
 * "I don't know" with probability `dontKnowRate`. MC: recall or, failing that, a guess with
 * γ = 1/k, so p = γ + (1 − γ)·R (spec memory.md §4.3); never "I don't know" (Q3).
 */
export function simulateAnswer(
  rng: Rng,
  prompt: AnswerPrompt,
  config: { readonly dontKnowRate: number },
): AnswerResult {
  const { recall } = prompt;
  if (!(recall >= 0 && recall <= 1)) {
    throw new RangeError(`recall must be in [0, 1]: ${recall}`);
  }
  if (prompt.mode === 'mc' && !(Number.isInteger(prompt.k) && prompt.k >= 2)) {
    throw new RangeError(`k must be an integer ≥ 2: ${prompt.k}`);
  }
  if (rng.next() < recall) return 'correct';
  if (prompt.mode === 'mc') return rng.next() < 1 / prompt.k ? 'correct' : 'wrong';
  return rng.next() < config.dontKnowRate ? 'dont_know' : 'wrong';
}
