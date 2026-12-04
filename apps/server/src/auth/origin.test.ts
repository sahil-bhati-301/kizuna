// W06-1 AC5: every non-GET/HEAD/OPTIONS request to /v1/* whose Origin (or Referer when Origin is
// absent) is not in WEB_ORIGINS gets 403 problem+json; same-origin passes. One test per case.
// account.md §7.4: CSRF = SameSite + Origin check on every mutation. No database: the check runs
// before any handler. (The /auth/* cases are in auth.int.test.ts, which mounts Better Auth.)
//
// Expected: `buildApp` reads `config.WEB_ORIGINS` (string[]) and enforces the check in a hook.
import { PROBLEM_CONTENT_TYPE, problemSchema, type Route } from '@kizuna/contracts';
import { createFakeClock, createIdGenerator, createSeededRng } from '@kizuna/kernel';
import type { Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { buildApp, type AppDeps } from '../app.js';
import { createLogger } from '../logger.js';

const WEB = 'https://app.kizuna.test';
const ok = z.object({ ok: z.boolean() });
const routes = [
  {
    operationId: 'testPost',
    method: 'post',
    path: '/v1/things',
    summary: 'test',
    body: z.object({ name: z.string() }),
    response: ok,
    successStatus: 200,
  },
  {
    operationId: 'testDelete',
    method: 'delete',
    path: '/v1/things',
    summary: 'test',
    response: ok,
    successStatus: 200,
  },
  {
    operationId: 'testGet',
    method: 'get',
    path: '/v1/things',
    summary: 'test',
    response: ok,
    successStatus: 200,
  },
] as const satisfies readonly Route[];

function setup() {
  const clock = createFakeClock(new Date('2026-12-04T10:00:00Z'));
  const calls: string[] = [];
  const { app } = buildApp({
    config: {
      LOG_HASH_KEY: 'test-hash-key-0123456789',
      NODE_ENV: 'test',
      WEB_ORIGINS: [WEB, 'https://staging.kizuna.test'],
      TRUST_PROXY: false,
    },
    clock,
    newId: createIdGenerator({ clock, rng: createSeededRng(5) }),
    logger: createLogger({ LOG_LEVEL: 'silent', NODE_ENV: 'test' }),
    pool: {} as Pool,
    routes,
    handlers: {
      testPost: () => (calls.push('post'), { ok: true }),
      testDelete: () => (calls.push('delete'), { ok: true }),
      testGet: () => (calls.push('get'), { ok: true }),
    },
  } as unknown as AppDeps);
  return { app, calls };
}

const post = (headers: Record<string, string>) => ({
  method: 'POST' as const,
  url: '/v1/things',
  headers: { 'content-type': 'application/json', ...headers },
  payload: JSON.stringify({ name: 'n' }),
});

async function expectForbidden(res: {
  statusCode: number;
  headers: Record<string, unknown>;
  json(): unknown;
}) {
  expect(res.statusCode).toBe(403);
  expect(String(res.headers['content-type'])).toContain(PROBLEM_CONTENT_TYPE);
  const problem = problemSchema.parse(res.json());
  expect(problem.status).toBe(403);
  expect(problem.requestId).toBeTruthy();
}

describe('Origin check on /v1/* mutations (W06-1 AC5)', () => {
  it('passes a POST whose Origin is in WEB_ORIGINS', async () => {
    const { app, calls } = setup();
    const res = await app.inject(post({ origin: WEB }));
    expect(res.statusCode).toBe(200);
    expect(calls).toEqual(['post']);
  });

  it('passes a POST from the second allowed origin', async () => {
    const { app } = setup();
    const res = await app.inject(post({ origin: 'https://staging.kizuna.test' }));
    expect(res.statusCode).toBe(200);
  });

  it('refuses a POST from another origin with 403 problem+json and never runs the handler', async () => {
    const { app, calls } = setup();
    await expectForbidden(await app.inject(post({ origin: 'https://evil.example' })));
    expect(calls).toEqual([]);
  });

  it('refuses a look-alike origin (prefix match is not enough)', async () => {
    const { app } = setup();
    await expectForbidden(await app.inject(post({ origin: `${WEB}.evil.example` })));
  });

  it('refuses an allowed host on the wrong scheme', async () => {
    const { app } = setup();
    await expectForbidden(await app.inject(post({ origin: 'http://app.kizuna.test' })));
  });

  it('refuses Origin: null', async () => {
    const { app } = setup();
    await expectForbidden(await app.inject(post({ origin: 'null' })));
  });

  it('refuses a POST with neither Origin nor Referer', async () => {
    const { app, calls } = setup();
    await expectForbidden(await app.inject(post({})));
    expect(calls).toEqual([]);
  });

  it('falls back to Referer when Origin is absent: allowed Referer passes', async () => {
    const { app } = setup();
    const res = await app.inject(post({ referer: `${WEB}/study/session?x=1` }));
    expect(res.statusCode).toBe(200);
  });

  it('falls back to Referer when Origin is absent: foreign Referer is refused', async () => {
    const { app } = setup();
    await expectForbidden(await app.inject(post({ referer: 'https://evil.example/page' })));
  });

  it('uses Origin, not Referer, when both are present', async () => {
    const { app } = setup();
    await expectForbidden(
      await app.inject(post({ origin: 'https://evil.example', referer: `${WEB}/home` })),
    );
  });

  it('checks DELETE too', async () => {
    const { app } = setup();
    const res = await app.inject({
      method: 'DELETE',
      url: '/v1/things',
      headers: { origin: 'https://evil.example' },
    });
    await expectForbidden(res);
  });

  it('lets GET through whatever the Origin', async () => {
    const { app, calls } = setup();
    const res = await app.inject({
      method: 'GET',
      url: '/v1/things',
      headers: { origin: 'https://evil.example' },
    });
    expect(res.statusCode).toBe(200);
    expect(calls).toEqual(['get']);
  });

  it('lets GET through with no Origin at all', async () => {
    const { app } = setup();
    const res = await app.inject({ method: 'GET', url: '/v1/things' });
    expect(res.statusCode).toBe(200);
  });
});
