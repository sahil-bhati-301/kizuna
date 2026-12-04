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
      'healthResponseSchema',
      'healthRoute',
      'idempotencyKeyHeaderSchema',
      'pageSchema',
      'parseEvent',
      'problemSchema',
      'readyResponseSchema',
      'readyRoute',
      'routes',
      'testPingPayloadSchema',
      'userDeletedPayloadSchema',
      'userRegisteredPayloadSchema',
    ]);
  });
});
