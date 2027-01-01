import { describe, expect, it } from 'vitest';
import { healthRoute, readyRoute, routes } from './routes.js';
import {
  reasonCodeSchema,
  sessionItemSchema,
  sessionSchema,
  submittedAnswerSchema,
} from './sessions.js';
import { problemSchema } from '../problem/problem.js';

describe('route table', () => {
  it('holds GET /health and GET /ready as data with unique operation ids', () => {
    expect(routes).toContain(healthRoute);
    expect(routes).toContain(readyRoute);
    expect(`${healthRoute.method} ${healthRoute.path}`).toBe('get /health');
    expect(`${readyRoute.method} ${readyRoute.path}`).toBe('get /ready');
    expect(new Set(routes.map((r) => r.operationId)).size).toBe(routes.length);
  });

  it('round-trips responses through the schemas', () => {
    expect(healthRoute.response.parse({ status: 'ok' })).toEqual({ status: 'ok' });
    expect(() => healthRoute.response.parse({ status: 'nope' })).toThrow();
    const ready = {
      status: 'ready',
      checks: { db: 'up', content: 'up' },
      release: { semver: '0.1.1' },
    };
    expect(readyRoute.response.parse(ready)).toEqual(ready);
  });
});

describe('session (W09-2)', () => {
  const session = {
    id: '0193e000-0000-7000-8000-0000000000f1',
    mode: 'daily',
    status: 'active',
    startedAt: '2026-12-31T08:00:00.000Z',
    completedAt: null,
    items: [],
    progress: {},
  };
  it('may have the order to show its exercises in', () => {
    // A session stored before W09-2 has none.
    expect(sessionSchema.parse(session)).toEqual(session);
    for (const order of [[], ['x2', 'x1']])
      expect(sessionSchema.parse({ ...session, order })).toEqual({ ...session, order });
    for (const order of [null, 'x1', [1]])
      expect(sessionSchema.safeParse({ ...session, order }).success).toBe(false);
  });

  it('gives a reason for a new word and for an item taught again (W10-5); a repeat is not in the plan', () => {
    for (const reason of ['DUE', 'OVERDUE', 'NEW', 'CONTEXT_UNLOCK', 'RETEACH'])
      expect(reasonCodeSchema.safeParse(reason).success).toBe(true);
    expect(reasonCodeSchema.safeParse('RELEARN').success).toBe(false);
  });
});

describe('session item (W11-1 AC5)', () => {
  const item = {
    itemType: 'kanji',
    itemId: '日',
    facet: 'meaning',
    reason: 'DUE',
    lessonCard: null,
    exercises: [
      {
        id: 'x1',
        spec: {
          version: 1,
          type: 'E1',
          input: 'typed',
          prompt: { text: '日' },
          key: { kind: 'meaning', accept: ['sun'] },
        },
      },
    ],
  };
  it('may have the recall at planning time, null for a new item', () => {
    // A session planned before W11-1 has none.
    expect(sessionItemSchema.parse(item)).toEqual(item);
    for (const recall of [0, 0.7, 1, null])
      expect(sessionItemSchema.parse({ ...item, recall })).toEqual({ ...item, recall });
    for (const recall of ['0.7', true, {}])
      expect(sessionItemSchema.safeParse({ ...item, recall }).success).toBe(false);
  });
});

describe('submitted answer (W09-5)', () => {
  const answer = {
    idempotencyKey: '0193e000-0000-7000-8000-0000000000f1',
    exerciseId: 'x1',
    occurredAt: '2026-12-31T08:00:00.000Z',
    response: { kind: 'dont_know' },
    attempt: 1,
    hints: 0,
    latencyMs: 1500,
  };
  it('may say whether the question was already answered in this session', () => {
    expect(submittedAnswerSchema.parse(answer)).toEqual(answer);
    for (const repeat of [true, false])
      expect(submittedAnswerSchema.parse({ ...answer, repeat })).toEqual({ ...answer, repeat });
    for (const repeat of ['true', 1, null])
      expect(submittedAnswerSchema.safeParse({ ...answer, repeat }).success).toBe(false);
  });
});

describe('problem+json schema', () => {
  const base = {
    type: 'https://kizuna.example/problems/validation',
    title: 'Validation failed',
    status: 422,
    detail: 'Bad body',
    instance: '/v1/things',
    requestId: 'req-1',
  };
  it('accepts a problem with and without an errors list', () => {
    expect(problemSchema.parse(base)).toEqual(base);
    const withErrors = { ...base, errors: [{ path: 'body.name', message: 'Required' }] };
    expect(problemSchema.parse(withErrors)).toEqual(withErrors);
  });
  it('requires requestId and a 4xx or 5xx status', () => {
    expect(() => problemSchema.parse({ ...base, requestId: undefined })).toThrow();
    expect(() => problemSchema.parse({ ...base, status: 200 })).toThrow();
  });
});
