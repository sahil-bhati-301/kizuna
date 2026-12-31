import { describe, expect, it } from 'vitest';
import * as memory from './index.js';

// Runtime export list of the public surface (types are erased).
const EXPECTED = [
  'BASE_EVIDENCE',
  'DEFAULT_PRIOR',
  'DEFAULT_RETENTION',
  'EVIDENCE_FADE_DAYS',
  'FACET_FAMILIES',
  'FAMILY_PARAMS',
  'InvalidRetentionError',
  'LAUNCH_FACETS',
  'MAX_RETENTION',
  'MIN_RETENTION',
  'SCHEDULER_VERSION',
  'addEvidence',
  'applyAnswer',
  'checkRetention',
  'clampOccurredAt',
  'exposureRepo',
  'fadeEvidence',
  'getAnswerSpeeds',
  'getSnapshot',
  'gradeAnswer',
  'kanjiMastery',
  'medianSeconds',
  'missedDays',
  'nextInterval',
  'recallBelief',
  'recordReviews',
  'replayTrace',
  'retrievability',
  'reviewAt',
  'reviewEventRepo',
  'reviewIdempotencyRepo',
  'scheduleTyped',
  'startTrace',
  'startTraces',
  'traceRepo',
  'traceStage',
];

describe('public surface', () => {
  it('exports exactly these runtime names', () => {
    expect(Object.keys(memory).sort()).toEqual(EXPECTED);
  });
});
