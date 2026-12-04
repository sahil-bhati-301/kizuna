// W06-1 review: the Origin check must see the path Fastify routes on. Fastify decodes before it
// routes, so `/%761/things` reaches /v1/things and `/%61uth/...` reaches /auth/*. No database: the
// auth service is a stub that records what reaches it.
import { PROBLEM_CONTENT_TYPE, type Route } from '@kizuna/contracts';
import { createFakeClock, createIdGenerator, createSeededRng } from '@kizuna/kernel';
import type { Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { buildApp, type AppDeps } from '../app.js';
import { createLogger } from '../logger.js';
import type { AuthService } from './index.js';
import { normalisePath } from './path.js';

const WEB = 'https://app.kizuna.test';
const EVIL = 'https://evil.example';
const routes = [
  {
    operationId: 'testPost',
    method: 'post',
    path: '/v1/things',
    summary: 'test',
    body: z.object({ name: z.string() }),
    response: z.object({ ok: z.boolean() }),
    successStatus: 200,
  },
] as const satisfies readonly Route[];

function setup() {
  const clock = createFakeClock(new Date('2026-12-04T10:00:00Z'));
  const calls: string[] = [];
  const auth: AuthService = {
    handle: async (request, reply) => (calls.push(`auth ${request.apiPath}`), reply.send({})),
    sessionUser: async () => null,
  };
  const { app } = buildApp({
    config: { LOG_HASH_KEY: 'test-hash-key-0123456789', WEB_ORIGINS: [WEB] },
    clock,
    newId: createIdGenerator({ clock, rng: createSeededRng(9) }),
    logger: createLogger({ LOG_LEVEL: 'silent', NODE_ENV: 'test' }),
    pool: {} as Pool,
    auth,
    routes,
    handlers: { testPost: () => (calls.push('post'), { ok: true }) },
  } satisfies AppDeps);
  return { app, calls };
}

const post = (url: string, origin: string) => ({
  method: 'POST' as const,
  url,
  headers: { 'content-type': 'application/json', origin },
  payload: JSON.stringify({ name: 'n' }),
});

describe('Origin check on percent-encoded paths (W06-1 review)', () => {
  for (const url of ['/%761/things', '/v%31/things', '/%76%31/%74hings']) {
    it(`refuses ${url} from a foreign Origin and never runs the handler`, async () => {
      const { app, calls } = setup();
      const res = await app.inject(post(url, EVIL));
      expect(res.statusCode).toBe(403);
      expect(String(res.headers['content-type'])).toContain(PROBLEM_CONTENT_TYPE);
      expect(calls).toEqual([]);
    });
  }

  it('still serves an encoded /v1 path from an allowed Origin', async () => {
    const { app, calls } = setup();
    const res = await app.inject(post('/%761/things', WEB));
    expect(res.statusCode).toBe(200);
    expect(calls).toEqual(['post']);
  });

  for (const url of ['/%61uth/sign-out', '/auth/%73ign-out', '/%61%75%74%68/sign-in/magic-link']) {
    it(`refuses ${url} from a foreign Origin before auth sees it`, async () => {
      const { app, calls } = setup();
      const res = await app.inject(post(url, EVIL));
      expect(res.statusCode).toBe(403);
      expect(calls).toEqual([]);
    });
  }

  it('hands auth the decoded path', async () => {
    const { app, calls } = setup();
    const res = await app.inject(post('/%61uth/sign-in%2Fmagic-link/', WEB));
    expect(res.statusCode).toBe(200);
    expect(calls).toEqual(['auth /auth/sign-in/magic-link']);
  });

  it('refuses a mutation to an unmatched /v1 path (trailing slash) from a foreign Origin', async () => {
    const { app } = setup();
    expect((await app.inject(post('/v1/things/', EVIL))).statusCode).toBe(403);
  });
});

describe('normalisePath', () => {
  it('decodes, collapses slashes, drops the query and a trailing slash', () => {
    expect(normalisePath('/%761//things/?x=%2F')).toBe('/v1/things');
    expect(normalisePath('/')).toBe('/');
    expect(normalisePath('/auth/sign-in%2Fmagic-link')).toBe('/auth/sign-in/magic-link');
  });

  it('returns null for a path that cannot be decoded', () => {
    expect(normalisePath('/v1/%E0%A4%A')).toBeNull();
  });
});
