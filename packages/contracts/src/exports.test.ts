import { describe, expect, it } from 'vitest';
import * as contracts from './index.js';

describe('public surface', () => {
  it('pins the runtime export list', () => {
    expect(Object.keys(contracts).sort()).toEqual([
      'DEFAULT_PAGE_LIMIT',
      'EventParseError',
      'IDEMPOTENCY_KEY_HEADER',
      'MAX_PAGE_LIMIT',
      'PROBLEM_CONTENT_TYPE',
      'createApiClient',
      'cursorQuerySchema',
      'errorSchema',
      'eventEnvelopeSchema',
      'eventRegistry',
      'fieldErrorSchema',
      'getMeRoute',
      'healthResponseSchema',
      'healthRoute',
      'idempotencyKeyHeaderSchema',
      'meResponseSchema',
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
