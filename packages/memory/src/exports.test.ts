import { describe, expect, it } from 'vitest';
import * as memory from './index.js';

// Runtime export list of the public surface (types are erased).
const EXPECTED = [
  'DEFAULT_RETENTION',
  'FACET_FAMILIES',
  'FAMILY_PARAMS',
  'InvalidRetentionError',
  'MAX_RETENTION',
  'MIN_RETENTION',
  'OutOfOrderAnswerError',
  'SCHEDULER_VERSION',
  'applyAnswer',
  'checkRetention',
  'clampOccurredAt',
  'exposureRepo',
  'gradeAnswer',
  'nextInterval',
  'recordReviews',
  'retrievability',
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
