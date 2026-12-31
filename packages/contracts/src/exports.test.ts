import { describe, expect, it } from 'vitest';
import * as contracts from './index.js';

describe('public surface', () => {
  it('pins the runtime export list', () => {
    expect(Object.keys(contracts).sort()).toEqual([
      'DEFAULT_PAGE_LIMIT',
      'EXERCISE_SPEC_VERSION',
      'EventParseError',
      'IDEMPOTENCY_KEY_HEADER',
      'MAX_PAGE_LIMIT',
      'PROBLEM_CONTENT_TYPE',
      'answerKeySchema',
      'createApiClient',
      'cursorQuerySchema',
      'errorSchema',
      'eventEnvelopeSchema',
      'eventRegistry',
      'exerciseOptionSchema',
      'exerciseSpecSchema',
      'fieldErrorSchema',
      'getMeRoute',
      'healthResponseSchema',
      'healthRoute',
      'idempotencyKeyHeaderSchema',
      'lessonCardSchema',
      'meResponseSchema',
      'optionRelationSchema',
      'pageSchema',
      'parseEvent',
      'pendingScheduleSchema',
      'problemSchema',
      'readyResponseSchema',
      'readyRoute',
      'reviewRecordedPayloadSchema',
      'routes',
      'settingsChangedPayloadSchema',
      'testPingPayloadSchema',
      'traceStageChangedPayloadSchema',
      'updateSettingsBodySchema',
      'updateSettingsResponseSchema',
      'updateSettingsRoute',
      'userDeletedPayloadSchema',
      'userProfileSchema',
      'userRegisteredPayloadSchema',
      'userSettingsSchema',
    ]);
  });
});
