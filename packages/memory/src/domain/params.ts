import { ValidationError } from '@kizuna/kernel';
import { FSRSVersion, generatorParameters } from 'ts-fsrs';

/** Facet families with their own FSRS parameters (spec memory.md §4.1, §4.2). */
export type FacetFamily =
  'meaning' | 'context' | 'word_meaning' | 'reading_on' | 'reading_kun' | 'recognition';

export const FACET_FAMILIES: readonly FacetFamily[] = Object.freeze([
  'meaning',
  'context',
  'word_meaning',
  'reading_on',
  'reading_kun',
  'recognition',
]);

export interface FamilyParams {
  /** FSRS-6 weights (21). The starting difficulty D0 follows from w[4] and w[5]. */
  readonly w: readonly number[];
}

// W04-1 Q2a: the ts-fsrs FSRS-6 defaults for every family until fitted parameters exist.
// Deep-frozen: neither the family object nor its weights can change at runtime.
const defaultParams = (): FamilyParams =>
  Object.freeze({ w: Object.freeze([...generatorParameters().w]) });

export const FAMILY_PARAMS: Readonly<Record<FacetFamily, FamilyParams>> = Object.freeze({
  meaning: defaultParams(),
  context: defaultParams(),
  word_meaning: defaultParams(),
  reading_on: defaultParams(),
  reading_kun: defaultParams(),
  recognition: defaultParams(),
});

/**
 * What computed a trace's S, D and due date: the library and algorithm version, as ts-fsrs names
 * them, and the parameter set. Stored on every trace and in the engine version set of every review.
 * Change the parameter set's name whenever `FAMILY_PARAMS` or the scheduler options change.
 */
export const SCHEDULER_VERSION = `ts-fsrs ${FSRSVersion}; params default-1`;

export const DEFAULT_RETENTION = 0.9;
export const MIN_RETENTION = 0.8;
export const MAX_RETENTION = 0.95;

export class InvalidRetentionError extends ValidationError {
  constructor(retention: number) {
    super(`Desired retention must be between ${MIN_RETENTION} and ${MAX_RETENTION}.`, {
      details: { retention, min: MIN_RETENTION, max: MAX_RETENTION },
    });
  }
}

/** Returns r, or throws InvalidRetentionError unless 0.80 <= r <= 0.95 (NaN included). */
export function checkRetention(retention: number): number {
  if (!(retention >= MIN_RETENTION && retention <= MAX_RETENTION)) {
    throw new InvalidRetentionError(retention);
  }
  return retention;
}
