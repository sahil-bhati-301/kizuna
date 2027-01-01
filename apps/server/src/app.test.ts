import { PROBLEM_CONTENT_TYPE, problemSchema, routes, type Route } from '@kizuna/contracts';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  createFakeClock,
  createIdGenerator,
  createSeededRng,
  isUuidV7,
} from '@kizuna/kernel';
import type { Pool } from 'pg';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { assertRoutesMatchTable, buildApp, type AppDeps } from './app.js';
import { UnavailableError } from './errors.js';
import { requireUser, setRequestUser, UnauthenticatedError } from './ctx.js';
import { createLogger } from './logger.js';
import type { RouteHandler } from './routes.js';

const HASH_KEY = 'test-hash-key-0123456789';
// W06-1 AC5: mutations need an allowed Origin, so every POST below sends this one.
const WEB = 'https://app.kizuna.test';
const NOW = new Date('2026-12-03T10:00:00Z');

function lines(stream: PassThrough): Record<string, unknown>[] {
  const text = (stream.read() as Buffer | null)?.toString() ?? '';
  return text
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Record<string, unknown>);
}

const emptyResponse = z.object({ ok: z.boolean() });
const testRoutes = [
  {
    operationId: 'testThing',
    method: 'post',
    path: '/v1/things/{id}',
    summary: 'test',
    params: z.object({ id: z.uuid() }),
    query: z.object({ n: z.coerce.number().int().optional() }),
    body: z.object({ name: z.string().min(1) }),
    response: emptyResponse,
    successStatus: 200,
  },
  {
    operationId: 'testThrow',
    method: 'get',
    path: '/v1/throw/{kind}',
    summary: 'test',
    params: z.object({ kind: z.string() }),
    response: emptyResponse,
    successStatus: 200,
  },
  {
    operationId: 'testUser',
    method: 'get',
    path: '/v1/me',
    summary: 'test',
    response: emptyResponse,
    successStatus: 200,
  },
] as const satisfies readonly Route[];

const THROWERS: Record<string, () => never> = {
  validation: () => {
    throw new ValidationError('bad thing');
  },
  forbidden: () => {
    throw new ForbiddenError('not yours');
  },
  notfound: () => {
    throw new NotFoundError('no such thing');
  },
  conflict: () => {
    throw new ConflictError('already exists');
  },
  unauth: () => {
    throw new UnauthenticatedError('sign in');
  },
  unknown: () => {
    throw new Error('secret db password hunter2 at /srv/app/db.ts');
  },
};

function setup(over: Partial<AppDeps> = {}) {
  const stream = new PassThrough();
  const clock = createFakeClock(NOW);
  const newId = createIdGenerator({ clock, rng: createSeededRng(7) });
  const handlers: Record<string, RouteHandler> = {
    testThing: () => ({ ok: true }),
    testThrow: (req) => THROWERS[(req.params as { kind: string }).kind]!(),
    testUser: (req) => {
      setRequestUser(req, { userId: 'user-00000000-secret-id' }, HASH_KEY);
      req.log.info('hello from a signed-in request');
      return { ok: true };
    },
  };
  const { app, registered } = buildApp({
    config: { LOG_HASH_KEY: HASH_KEY, WEB_ORIGINS: [WEB] },
    clock,
    newId,
    logger: createLogger({ LOG_LEVEL: 'debug', NODE_ENV: 'test' }, stream),
    pool: {} as Pool,
    routes: testRoutes,
    handlers,
    ...over,
  });
  return { app, registered, stream, clock };
}

const ID = '0192f3a0-7b1c-7d2e-8a4b-123456789abc';

describe('error mapping to problem+json', () => {
  const cases: [string, number][] = [
    ['validation', 400],
    ['forbidden', 403],
    ['notfound', 404],
    ['conflict', 409],
    ['unauth', 401],
  ];
  for (const [kind, status] of cases) {
    it(`${kind} -> ${status}`, async () => {
      const { app } = setup();
      const res = await app.inject({ method: 'GET', url: `/v1/throw/${kind}` });
      expect(res.statusCode).toBe(status);
      expect(res.headers['content-type']).toContain(PROBLEM_CONTENT_TYPE);
      const body = problemSchema.parse(res.json());
      expect(body.status).toBe(status);
      expect(body.requestId).toBe(res.headers['x-request-id']);
      expect(isUuidV7(body.requestId)).toBe(true);
    });
  }

  it('unknown error -> 500 with a generic detail, logged, nothing leaked', async () => {
    const { app, stream } = setup();
    const res = await app.inject({ method: 'GET', url: '/v1/throw/unknown' });
    expect(res.statusCode).toBe(500);
    expect(res.headers['content-type']).toContain(PROBLEM_CONTENT_TYPE);
    expect(res.body).not.toContain('hunter2');
    expect(res.body).not.toContain('db.ts');
    expect(res.body).not.toContain('at ');
    const body = problemSchema.parse(res.json());
    expect(body.detail).toBe('An unexpected error occurred.');
    expect(body.requestId).toBeTruthy();
    const logged = lines(stream).find((l) => l['msg'] === 'unhandled error');
    expect(logged).toBeDefined();
    expect(logged!['level']).toBe(50);
    expect(JSON.stringify(logged)).toContain('hunter2');
  });

  it('a 5xx never carries the error message as detail', async () => {
    const { app } = setup({
      handlers: {
        testThing: () => ({ ok: true }),
        testThrow: () => {
          throw new UnavailableError('connect ECONNREFUSED db.internal:5432 password=hunter2');
        },
        testUser: () => ({ ok: true }),
      },
    });
    const res = await app.inject({ method: 'GET', url: '/v1/throw/x' });
    expect(res.statusCode).toBe(503);
    expect(res.body).not.toContain('hunter2');
    expect(res.body).not.toContain('db.internal');
  });

  it('a non-Fastify error with a 4xx statusCode gets a generic detail', async () => {
    const { app } = setup({
      handlers: {
        testThing: () => ({ ok: true }),
        testThrow: () => {
          throw Object.assign(new Error('internal detail /srv/x.ts'), { statusCode: 400 });
        },
        testUser: () => ({ ok: true }),
      },
    });
    const res = await app.inject({ method: 'GET', url: '/v1/throw/x' });
    expect(res.statusCode).toBe(400);
    expect(res.body).not.toContain('/srv/x.ts');
  });

  it('an unknown path -> 404 problem+json', async () => {
    const { app } = setup();
    const res = await app.inject({ method: 'GET', url: '/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.headers['content-type']).toContain(PROBLEM_CONTENT_TYPE);
    expect(problemSchema.parse(res.json()).instance).toBe('/nope');
  });

  it('malformed JSON -> 400 problem+json', async () => {
    const { app } = setup();
    const res = await app.inject({
      method: 'POST',
      url: `/v1/things/${ID}`,
      headers: { 'content-type': 'application/json', origin: WEB },
      payload: '{nope',
    });
    expect(res.statusCode).toBe(400);
    expect(res.headers['content-type']).toContain(PROBLEM_CONTENT_TYPE);
  });
});

describe('request validation', () => {
  it('returns 400 problem+json with an errors list (params, then body)', async () => {
    const { app } = setup();
    const badParams = await app.inject({
      method: 'POST',
      url: '/v1/things/not-a-uuid',
      headers: { origin: WEB },
      payload: { name: 'ok' },
    });
    expect(badParams.statusCode).toBe(400);
    expect(badParams.headers['content-type']).toContain(PROBLEM_CONTENT_TYPE);
    const p = problemSchema.parse(badParams.json());
    expect(p.errors!.map((e) => e.path)).toEqual(['params.id']);
    expect(p.errors![0]!.message.length).toBeGreaterThan(0);

    const badBody = await app.inject({
      method: 'POST',
      url: `/v1/things/${ID}`,
      headers: { origin: WEB },
      payload: { name: '' },
    });
    expect(badBody.statusCode).toBe(400);
    expect(problemSchema.parse(badBody.json()).errors!.map((e) => e.path)).toEqual(['body.name']);
  });

  it('passes a valid request through', async () => {
    const { app } = setup();
    const res = await app.inject({
      method: 'POST',
      url: `/v1/things/${ID}?n=3`,
      headers: { origin: WEB },
      payload: { name: 'ok' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
  });
});

describe('request context and logs', () => {
  it('generates a UUIDv7 request id and echoes it', async () => {
    const { app } = setup();
    const res = await app.inject({
      method: 'POST',
      url: `/v1/things/${ID}`,
      headers: { origin: WEB },
      payload: { name: 'a' },
    });
    expect(isUuidV7(String(res.headers['x-request-id']))).toBe(true);
  });

  it('keeps a valid incoming x-request-id and replaces an invalid one', async () => {
    const { app } = setup();
    const kept = await app.inject({
      method: 'GET',
      url: '/v1/throw/notfound',
      headers: { 'x-request-id': 'client-req-12345' },
    });
    expect(kept.headers['x-request-id']).toBe('client-req-12345');
    expect(problemSchema.parse(kept.json()).requestId).toBe('client-req-12345');
    const replaced = await app.inject({
      method: 'GET',
      url: '/v1/throw/notfound',
      headers: { 'x-request-id': 'bad id\twith spaces!' },
    });
    expect(isUuidV7(String(replaced.headers['x-request-id']))).toBe(true);
  });

  it('logs JSON with requestId and only the hashed user id', async () => {
    const { app, stream } = setup();
    const res = await app.inject({
      method: 'GET',
      url: '/v1/me',
      headers: { 'x-request-id': 'req-abcdef12' },
    });
    expect(res.statusCode).toBe(200);
    const out = lines(stream);
    const hello = out.find((l) => l['msg'] === 'hello from a signed-in request')!;
    expect(hello['requestId']).toBe('req-abcdef12');
    expect(hello['userHash']).toMatch(/^[0-9a-f]{16}$/);
    const done = out.find((l) => l['msg'] === 'request completed')!;
    expect(done['requestId']).toBe('req-abcdef12');
    expect(done['userHash']).toBe(hello['userHash']);
    expect(JSON.stringify(out)).not.toContain('user-00000000-secret-id');
  });

  it('requireUser narrows a signed-in ctx and rejects an anonymous one', () => {
    const base = { entitlements: [], tz: 'UTC', now: NOW, requestId: 'r' };
    expect(requireUser({ ...base, userId: 'u1' }).userId).toBe('u1');
    expect(() => requireUser({ ...base, userId: null })).toThrow(UnauthenticatedError);
  });

  it('gives each request a ctx whose now comes from the injected clock', async () => {
    let seen: Date | undefined;
    const { app } = setup({
      handlers: {
        testThing: () => ({ ok: true }),
        testThrow: (req) => {
          seen = req.ctx.now;
          return { ok: true };
        },
        testUser: () => ({ ok: true }),
      },
    });
    await app.inject({ method: 'GET', url: '/v1/throw/x' });
    expect(seen).toEqual(NOW);
  });
});

describe('route table contract', () => {
  it('real table: only the routes of the contracts are registered', async () => {
    const stream = new PassThrough();
    const clock = createFakeClock(NOW);
    const { app, registered } = buildApp({
      config: { LOG_HASH_KEY: HASH_KEY },
      clock,
      newId: createIdGenerator({ clock, rng: createSeededRng(1) }),
      logger: createLogger({ LOG_LEVEL: 'silent', NODE_ENV: 'test' }, stream),
      pool: {} as Pool,
    });
    await app.ready();
    expect(() => assertRoutesMatchTable(registered, routes)).not.toThrow();
    expect([...registered].sort()).toEqual([
      'get /health',
      'get /ready',
      'get /v1/content/release',
      'get /v1/me',
      'get /v1/sessions/:id',
      'patch /v1/me/settings',
      'post /v1/items/:type/:id/actions',
      'post /v1/sessions',
      'post /v1/sessions/:id/answers',
      'post /v1/sessions/:id/complete',
    ]);
  });

  it('fails when a registered route is not in the table', () => {
    const { registered } = setup();
    expect(() =>
      assertRoutesMatchTable(new Set([...registered, 'get /sneaky']), testRoutes),
    ).toThrow(/get \/sneaky/);
  });

  it('fails when a table route is not registered', () => {
    const { registered } = setup();
    const fewer = new Set(registered);
    fewer.delete('get /v1/me');
    expect(() => assertRoutesMatchTable(fewer, testRoutes)).toThrow(/get \/v1\/me/);
  });

  it('refuses to start when a table route has no handler', () => {
    expect(() => setup({ handlers: {} })).toThrow(/No handler/);
  });
});

describe('GET /health', () => {
  it('returns 200 without touching the database', async () => {
    const stream = new PassThrough();
    const clock = createFakeClock(NOW);
    const pool = {
      query: () => {
        throw new Error('database touched');
      },
      connect: () => {
        throw new Error('database touched');
      },
    } as unknown as Pool;
    const { app } = buildApp({
      config: { LOG_HASH_KEY: HASH_KEY },
      clock,
      newId: createIdGenerator({ clock, rng: createSeededRng(2) }),
      logger: createLogger({ LOG_LEVEL: 'silent', NODE_ENV: 'test' }, stream),
      pool,
    });
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
  });
});

describe('dev mailbox (W06-6)', () => {
  const build = (devMailbox?: AppDeps['devMailbox']) =>
    buildApp({
      config: { LOG_HASH_KEY: HASH_KEY },
      clock: createFakeClock(NOW),
      newId: createIdGenerator({ clock: createFakeClock(NOW), rng: createSeededRng(1) }),
      logger: createLogger({ LOG_LEVEL: 'silent', NODE_ENV: 'test' }),
      pool: {} as Pool,
      ...(devMailbox ? { devMailbox } : {}),
    });
  const mail = [
    { to: 'a@x.test', subject: 's', text: 'link a' },
    { to: 'b@x.test', subject: 's', text: 'link b' },
  ];

  it('is absent unless a mailbox is passed', async () => {
    const res = await build().app.inject({ method: 'GET', url: '/dev/mailbox' });
    expect(res.statusCode).toBe(404);
  });

  it('lists messages, optionally for one recipient, and stays out of the route table', async () => {
    const built = build(() => mail);
    const all = await built.app.inject({ method: 'GET', url: '/dev/mailbox' });
    expect(all.json().messages).toHaveLength(2);
    const one = await built.app.inject({ method: 'GET', url: '/dev/mailbox?to=b@x.test' });
    expect(one.json().messages).toEqual([mail[1]]);
    expect([...built.registered].some((k) => k.includes('dev/mailbox'))).toBe(false);
  });
});
