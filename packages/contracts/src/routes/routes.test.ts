import { describe, expect, it } from 'vitest';
import { healthRoute, readyRoute, routes } from './routes.js';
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
