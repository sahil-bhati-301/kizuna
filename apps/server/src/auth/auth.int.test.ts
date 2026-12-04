// W06-1 AC2–AC6 integration tests (Testcontainers Postgres, Fastify inject, no network).
// Spec: account.md §7.4 (Better Auth self-hosted, cookies HttpOnly/Secure/SameSite=Lax, CSRF =
// SameSite + Origin check, ctx {userId, entitlements, tz, now, requestId}), §7.5 (identity schema),
// §7.8 (per-IP rate limits on auth); web.md §7.3 (`/auth/*`, cookie sessions, problem+json).
// OPEN-Q answers: Q1a (auth tables in identity), Q2a (kizuna_auth role), Q3a (link 15 min single
// use; session 30 days, refreshed when older than 1 day), Q4a (timezone from the sign-in request,
// validated, UTC fallback).
//
// Seams the implementation must provide (names pinned here):
// - apps/server/src/auth/index.ts: `createAuth({ pool, appPool, config, clock, newId, mailer, logger })`
//   returning the auth service `buildApp` mounts under /auth/*. `pool` logs in as kizuna_auth (Q2a),
//   `appPool` as kizuna_app. `config`: NODE_ENV, WEB_ORIGINS (string[]), TRUST_PROXY (boolean),
//   AUTH_SECRET, AUTH_BASE_URL (public URL of the auth routes), GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET.
// - apps/server/src/auth/mailer.ts: `createMemoryMailer()` with `outbox` (see mailer.test.ts).
// - buildApp deps: `auth` plus config `WEB_ORIGINS`, `TRUST_PROXY`, `NODE_ENV`.
// - @kizuna/persistence: `setAuthRolePassword(pool, password)` and `AUTH_ROLE` ('kizuna_auth').
// - Routes are Better Auth's under basePath /auth: POST /auth/sign-in/magic-link,
//   GET /auth/magic-link/verify, POST /auth/sign-in/social, GET /auth/callback/google,
//   POST /auth/sign-out, GET /auth/get-session.
// - Timezone (Q4a): the web sends `timezone` (IANA) in the JSON body of the sign-in start request
//   (magic-link request or social start).
// Expiry: Better Auth reads the system clock, so tests fake `Date` (only Date: timers stay real)
// and move the injected FakeClock in lockstep.
import { PROBLEM_CONTENT_TYPE, problemSchema, type Route } from '@kizuna/contracts';
import * as contracts from '@kizuna/contracts';
import {
  createFakeClock,
  createIdGenerator,
  createSeededRng,
  type FakeClock,
} from '@kizuna/kernel';
import * as persistence from '@kizuna/persistence';
import { APP_ROLE, runMigrations, setAppRolePassword } from '@kizuna/persistence';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { execFileSync } from 'node:child_process';
import { createSign, generateKeyPairSync, randomBytes, type KeyObject } from 'node:crypto';
import { PassThrough } from 'node:stream';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { buildApp, type AppDeps } from '../app.js';
import { requireUser } from '../ctx.js';
import { createLogger, hashUserId } from '../logger.js';
import type { RouteHandler } from '../routes.js';
import * as authModule from './index.js';
import * as mailerModule from './mailer.js';

// ---------------------------------------------------------------------------------------------
// Constants

const WEB = 'https://app.kizuna.test';
const HASH_KEY = 'test-hash-key-0123456789';
const GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const SESSION_SECONDS = 30 * 24 * 60 * 60; // Q3a: 30 days = 2 592 000 s
const T0 = new Date('2026-12-04T08:00:00.000Z');
// W06-2 defaults (packages/account settings.ts; account CLAUDE.md), restated so this file does not
// need @kizuna/account as a server dependency to load.
const DEFAULT_DAY_START_HOUR = 4;
const DEFAULT_DAILY_GOAL = 10;
const DEFAULT_DESIRED_RETENTION = 0.9;
const DEFAULT_NEW_PER_DAY_MAX = 5;
const DEFAULT_TRACK = 'default';

// ---------------------------------------------------------------------------------------------
// Docker gate (same rule as ready.test.ts: never skipped in CI)

function dockerAvailable(): boolean {
  try {
    execFileSync('docker', ['info'], { stdio: 'ignore', timeout: 15_000 });
    return true;
  } catch {
    return false;
  }
}
const ci = process.env.CI === 'true' || process.env.CI === '1';
const run = ci || dockerAvailable();
if (!run) console.warn('auth.int.test: Docker not available; skipped (never skipped in CI)');

// ---------------------------------------------------------------------------------------------
// Assumed seams (typed loosely so this file runs before they exist)

type MailMessage = { to: string; subject: string; text: string };
type MemoryMailer = {
  send(m: MailMessage): Promise<void>;
  readonly outbox: readonly MailMessage[];
};
const { createMemoryMailer } = mailerModule as unknown as { createMemoryMailer(): MemoryMailer };
const { createAuth } = authModule as unknown as { createAuth(opts: unknown): unknown };
const { setAuthRolePassword, AUTH_ROLE } = persistence as unknown as {
  setAuthRolePassword(pool: pg.Pool, password: string): Promise<void>;
  AUTH_ROLE: string;
};

// ---------------------------------------------------------------------------------------------
// Cookies

interface SetCookie {
  name: string;
  value: string;
  attrs: Map<string, string | true>;
}

function setCookies(res: { headers: Record<string, unknown> }): SetCookie[] {
  const raw = res.headers['set-cookie'];
  const list = raw === undefined ? [] : Array.isArray(raw) ? raw : [String(raw)];
  return list.map((line: string) => {
    const [pair, ...rest] = line.split(';');
    const eq = pair!.indexOf('=');
    const attrs = new Map<string, string | true>();
    for (const a of rest) {
      const i = a.indexOf('=');
      if (i === -1) attrs.set(a.trim().toLowerCase(), true);
      else attrs.set(a.slice(0, i).trim().toLowerCase(), a.slice(i + 1).trim());
    }
    return { name: pair!.slice(0, eq).trim(), value: pair!.slice(eq + 1).trim(), attrs };
  });
}

/** The session-token cookie a response sets, if it sets a non-empty one. */
function sessionCookie(res: { headers: Record<string, unknown> }): SetCookie | undefined {
  return setCookies(res).find(
    (c) => /session_token$/.test(c.name) && c.value !== '' && c.attrs.get('max-age') !== '0',
  );
}

class Jar {
  private readonly cookies = new Map<string, string>();
  take(res: { headers: Record<string, unknown> }): this {
    for (const c of setCookies(res)) {
      if (c.value === '' || c.attrs.get('max-age') === '0') this.cookies.delete(c.name);
      else this.cookies.set(c.name, c.value);
    }
    return this;
  }
  clone(): Jar {
    const j = new Jar();
    for (const [k, v] of this.cookies) j.cookies.set(k, v);
    return j;
  }
  header(): string {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
  }
}

// ---------------------------------------------------------------------------------------------
// Google stub: no network. Intercepts fetch to Google hosts; any other non-local host throws.

const googleKeys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const KID = 'kizuna-test-kid';
const b64url = (v: Buffer | string) => Buffer.from(v).toString('base64url');

interface GoogleProfile {
  sub: string;
  email: string;
  email_verified: boolean;
  name: string;
}

function signIdToken(profile: GoogleProfile, key: KeyObject): string {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', kid: KID, typ: 'JWT' }));
  const payload = b64url(
    JSON.stringify({
      iss: 'https://accounts.google.com',
      aud: GOOGLE_CLIENT_ID,
      azp: GOOGLE_CLIENT_ID,
      iat: now,
      exp: now + 3600,
      picture: 'https://example.test/avatar.png',
      ...profile,
    }),
  );
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${payload}`);
  return `${header}.${payload}.${b64url(signer.sign(key))}`;
}

const googleCodes = new Map<string, GoogleProfile>();
let lastTokenProfile: GoogleProfile | undefined;
const blockedRequests: string[] = [];
const realFetch = globalThis.fetch;

const stubFetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const req = new Request(input, init);
  const url = new URL(req.url);
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  if (url.hostname === 'oauth2.googleapis.com' && url.pathname === '/token') {
    const form = new URLSearchParams(await req.text());
    const profile = googleCodes.get(form.get('code') ?? '');
    if (!profile) return json({ error: 'invalid_grant' }, 400);
    lastTokenProfile = profile;
    return json({
      access_token: `at-${profile.sub}`,
      id_token: signIdToken(profile, googleKeys.privateKey),
      expires_in: 3599,
      token_type: 'Bearer',
      scope:
        'openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile',
    });
  }
  if (url.hostname === 'www.googleapis.com' && url.pathname === '/oauth2/v3/certs') {
    const jwk = googleKeys.publicKey.export({ format: 'jwk' });
    return json({ keys: [{ ...jwk, kid: KID, alg: 'RS256', use: 'sig' }] });
  }
  if (
    (url.hostname === 'openidconnect.googleapis.com' && url.pathname === '/v1/userinfo') ||
    (url.hostname === 'www.googleapis.com' && url.pathname === '/oauth2/v3/userinfo')
  ) {
    return lastTokenProfile ? json(lastTokenProfile) : json({ error: 'no token' }, 401);
  }
  if (['localhost', '127.0.0.1', '::1'].includes(url.hostname)) return realFetch(input, init);
  blockedRequests.push(`${req.method} ${url.origin}${url.pathname}`);
  throw new Error(`network disabled in tests: ${url.origin}`);
}) as typeof fetch;

// ---------------------------------------------------------------------------------------------
// Test routes: a user-scoped GET and a mutation, so ctx and the Origin check are observable.

const whoamiResponse = z.object({ userId: z.string(), tz: z.string() });
const testRoutes = [
  {
    operationId: 'testWhoami',
    method: 'get',
    path: '/v1/whoami',
    summary: 'test',
    response: whoamiResponse,
    successStatus: 200,
  },
  {
    operationId: 'testMutate',
    method: 'post',
    path: '/v1/things',
    summary: 'test',
    body: z.object({ name: z.string() }),
    response: z.object({ ok: z.boolean() }),
    successStatus: 200,
  },
] as const satisfies readonly Route[];

const testHandlers: Record<string, RouteHandler> = {
  testWhoami: (req) => {
    const user = requireUser(req.ctx);
    req.log.info('whoami handled');
    return { userId: user.userId, tz: user.tz };
  },
  testMutate: () => ({ ok: true }),
};

// ---------------------------------------------------------------------------------------------

describe.skipIf(!run)('W06-1 auth (Testcontainers Postgres)', () => {
  let container: StartedPostgreSqlContainer;
  let owner: pg.Pool;
  let appPool: pg.Pool;
  let authPool: pg.Pool;
  let clock: FakeClock;
  let ipCounter = 0;
  let emailCounter = 0;
  let codeCounter = 0;
  let seedCounter = 0;

  /** A fresh client IP, so per-IP limits never couple unrelated tests. */
  const nextIp = () => {
    ipCounter += 1;
    return `10.${(ipCounter >> 16) & 255}.${(ipCounter >> 8) & 255}.${ipCounter & 255}`;
  };
  const nextEmail = (tag: string) => `${tag}-${(emailCounter += 1)}@example.test`;

  /** Moves the system clock (Better Auth) and the injected clock together. */
  function advance(ms: number): void {
    clock.advance(ms);
    vi.setSystemTime(clock.now());
  }

  interface Built {
    app: Awaited<ReturnType<typeof buildApp>>['app'];
    mailer: MemoryMailer;
    logs: PassThrough;
  }

  function build(
    over: { NODE_ENV?: 'development' | 'test' | 'production'; TRUST_PROXY?: boolean } = {},
  ): Built {
    const mailer = createMemoryMailer();
    const logs = new PassThrough();
    const logger = createLogger({ LOG_LEVEL: 'info', NODE_ENV: 'test' }, logs);
    // A seed per build: two generators with one seed on the frozen clock emit the same UUIDs, so
    // a second build (dev, prod) would reuse the first one's primary keys.
    const newId = createIdGenerator({ clock, rng: createSeededRng(17 + (seedCounter += 1)) });
    const config = {
      LOG_HASH_KEY: HASH_KEY,
      NODE_ENV: over.NODE_ENV ?? 'test',
      WEB_ORIGINS: [WEB],
      TRUST_PROXY: over.TRUST_PROXY ?? false,
      AUTH_SECRET: 'test-auth-secret-0123456789abcdef0123456789',
      AUTH_BASE_URL: `${WEB}/api/auth`,
      GOOGLE_CLIENT_ID,
      GOOGLE_CLIENT_SECRET: 'test-google-secret',
    };
    const auth = createAuth({ pool: authPool, appPool, config, clock, newId, mailer, logger });
    const { app } = buildApp({
      config,
      clock,
      newId,
      logger,
      pool: appPool,
      auth,
      routes: testRoutes,
      handlers: testHandlers,
    } as unknown as AppDeps);
    return { app, mailer, logs };
  }

  const jsonPost = (url: string, body: unknown, headers: Record<string, string> = {}) => ({
    method: 'POST' as const,
    url,
    headers: { 'content-type': 'application/json', origin: WEB, ...headers },
    payload: JSON.stringify(body),
  });

  /** POST /auth/sign-in/magic-link from a fresh IP unless one is given. */
  function requestLink(
    b: Built,
    email: string,
    opts: {
      ip?: string;
      xff?: string;
      timezone?: string | undefined;
      origin?: string | null;
    } = {},
  ) {
    const headers: Record<string, string> = {};
    if (opts.xff) headers['x-forwarded-for'] = opts.xff;
    const req = jsonPost(
      '/auth/sign-in/magic-link',
      { email, callbackURL: '/home', ...(opts.timezone ? { timezone: opts.timezone } : {}) },
      headers,
    );
    if (opts.origin === null) delete (req.headers as Record<string, string>).origin;
    else if (opts.origin) req.headers.origin = opts.origin;
    return b.app.inject({ ...req, remoteAddress: opts.ip ?? nextIp() });
  }

  /** Path and query of the latest magic link emailed to `email`, relative to the API. */
  function lastLinkFor(b: Built, email: string): string {
    const mail = [...b.mailer.outbox]
      .reverse()
      .find((m) => m.to.toLowerCase() === email.toLowerCase());
    expect(mail, `no email sent to ${email}`).toBeDefined();
    const link = /https?:\/\/\S+/.exec(mail!.text)?.[0];
    expect(link, 'email has no link').toBeDefined();
    const u = new URL(link!);
    expect(u.origin).toBe(WEB);
    const at = u.pathname.indexOf('/auth/');
    return `${u.pathname.slice(at)}${u.search}`;
  }

  async function verify(b: Built, path: string) {
    const res = await b.app.inject({ method: 'GET', url: path, remoteAddress: nextIp() });
    return { res, jar: new Jar().take(res) };
  }

  async function signInByLink(b: Built, email: string, timezone?: string) {
    const r = await requestLink(b, email, { timezone });
    expect(r.statusCode).toBe(200);
    const { res, jar } = await verify(b, lastLinkFor(b, email));
    expect(sessionCookie(res), 'verify set no session cookie').toBeDefined();
    return { res, jar };
  }

  async function googleSignIn(b: Built, profile: GoogleProfile, timezone?: string) {
    const code = `code-${(codeCounter += 1)}`;
    googleCodes.set(code, profile);
    const start = await b.app.inject({
      ...jsonPost('/auth/sign-in/social', {
        provider: 'google',
        callbackURL: '/home',
        ...(timezone ? { timezone } : {}),
      }),
      remoteAddress: nextIp(),
    });
    expect(start.statusCode).toBe(200);
    const jar = new Jar().take(start);
    const authUrl = new URL((start.json() as { url: string }).url);
    expect(authUrl.hostname).toBe('accounts.google.com');
    const state = authUrl.searchParams.get('state');
    expect(state).toBeTruthy();
    const redirect = new URL(authUrl.searchParams.get('redirect_uri')!);
    expect(redirect.origin).toBe(WEB);
    const cbPath = redirect.pathname.slice(redirect.pathname.indexOf('/auth/'));
    const res = await b.app.inject({
      method: 'GET',
      url: `${cbPath}?code=${code}&state=${encodeURIComponent(state!)}`,
      headers: { cookie: jar.header() },
      remoteAddress: nextIp(),
    });
    jar.take(res);
    return { res, jar };
  }

  async function getSession(b: Built, jar: Jar) {
    const res = await b.app.inject({
      method: 'GET',
      url: '/auth/get-session',
      headers: { cookie: jar.header() },
    });
    expect(res.statusCode).toBe(200);
    return res.json() as null | {
      session: { expiresAt: string; userId: string };
      user: { id: string; email: string };
    };
  }

  const whoami = (b: Built, jar: Jar, requestId?: string) =>
    b.app.inject({
      method: 'GET',
      url: '/v1/whoami',
      headers: { cookie: jar.header(), ...(requestId ? { 'x-request-id': requestId } : {}) },
    });

  const usersWithEmail = async (email: string) =>
    (
      await owner.query<{ id: string; timezone: string; day_start_hour: number }>(
        'SELECT id, timezone, day_start_hour FROM identity."user" WHERE lower(email) = lower($1)',
        [email],
      )
    ).rows;

  const registeredEvents = async (userId?: string) =>
    (
      await owner.query<{ payload: { id: string; type: string; payload: { userId: string } } }>(
        `SELECT payload FROM kernel.outbox WHERE topic = 'UserRegistered'
           AND ($1::text IS NULL OR payload->'payload'->>'userId' = $1)`,
        [userId ?? null],
      )
    ).rows.map((r) => r.payload);

  function expectProblem(
    res: { statusCode: number; headers: Record<string, unknown>; json(): unknown },
    status: number,
  ) {
    expect(res.statusCode).toBe(status);
    expect(String(res.headers['content-type'])).toContain(PROBLEM_CONTENT_TYPE);
    const p = problemSchema.parse(res.json());
    expect(p.status).toBe(status);
    expect(p.requestId).toBeTruthy();
  }

  let main: Built;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start();
    owner = new pg.Pool({ connectionString: container.getConnectionUri() });
    await runMigrations(owner);
    const appPassword = randomBytes(18).toString('base64url');
    await setAppRolePassword(owner, appPassword);
    const authPassword = randomBytes(18).toString('base64url');
    await setAuthRolePassword(owner, authPassword);
    const appUrl = new URL(container.getConnectionUri());
    appUrl.username = APP_ROLE;
    appUrl.password = appPassword;
    const authUrl = new URL(container.getConnectionUri());
    authUrl.username = AUTH_ROLE;
    authUrl.password = authPassword;
    appPool = new pg.Pool({ connectionString: appUrl.toString(), max: 5 });
    authPool = new pg.Pool({ connectionString: authUrl.toString(), max: 5 });

    vi.stubGlobal('fetch', stubFetch);
    vi.useFakeTimers({ toFake: ['Date'], now: T0 });
    clock = createFakeClock(T0);
    main = build();
  });

  beforeEach(() => {
    // Every test starts past any 10-minute rate-limit window of the one before.
    advance(HOUR);
  });

  afterAll(async () => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    await main?.app.close();
    await appPool?.end().catch(() => {});
    await authPool?.end().catch(() => {});
    await owner?.end().catch(() => {});
    await container?.stop().catch(() => {});
    expect(blockedRequests).toEqual([]);
  });

  // -------------------------------------------------------------------------------------------
  describe('AC2: magic link, Google, sign-out, get-session under /auth/*', () => {
    it('emails one link through the Mailer and verifying it signs the learner in', async () => {
      const email = nextEmail('ml');
      const r = await requestLink(main, email);
      expect(r.statusCode).toBe(200);
      expect(main.mailer.outbox.filter((m) => m.to === email)).toHaveLength(1);
      const { res, jar } = await verify(main, lastLinkFor(main, email));
      expect([200, 302, 303, 307]).toContain(res.statusCode);
      const session = await getSession(main, jar);
      expect(session?.user.email).toBe(email);
    });

    it('get-session without a cookie returns null', async () => {
      expect(await getSession(main, new Jar())).toBeNull();
    });

    it('a magic link is single use: the second verify signs nobody in', async () => {
      const email = nextEmail('reuse');
      await requestLink(main, email);
      const path = lastLinkFor(main, email);
      const first = await verify(main, path);
      expect(sessionCookie(first.res)).toBeDefined();
      const second = await verify(main, path);
      expect(sessionCookie(second.res)).toBeUndefined();
      expect(await getSession(main, second.jar)).toBeNull();
    });

    it('a magic link still works at 14 min 59 s (Q3a: 15 minutes)', async () => {
      const email = nextEmail('fresh');
      await requestLink(main, email);
      const path = lastLinkFor(main, email);
      advance(15 * MINUTE - 1000);
      const { res } = await verify(main, path);
      expect(sessionCookie(res)).toBeDefined();
    });

    it('a magic link fails at 15 min 01 s and creates no user (Q3a)', async () => {
      const email = nextEmail('expired');
      await requestLink(main, email);
      const path = lastLinkFor(main, email);
      advance(15 * MINUTE + 1000);
      const { res, jar } = await verify(main, path);
      expect(sessionCookie(res)).toBeUndefined();
      expect(await getSession(main, jar)).toBeNull();
      expect(await usersWithEmail(email)).toEqual([]);
    });

    it('Google start and callback (stubbed token endpoint) sign the learner in', async () => {
      const email = nextEmail('google');
      const { res, jar } = await googleSignIn(main, {
        sub: `g-${email}`,
        email,
        email_verified: true,
        name: 'Google Learner',
      });
      expect(sessionCookie(res)).toBeDefined();
      const session = await getSession(main, jar);
      expect(session?.user.email).toBe(email);
    });

    it('sign-out ends the session: the old cookie no longer resolves', async () => {
      const { jar } = await signInByLink(main, nextEmail('signout'));
      const before = jar.clone();
      const out = await main.app.inject({
        ...jsonPost('/auth/sign-out', {}),
        headers: { 'content-type': 'application/json', origin: WEB, cookie: jar.header() },
      });
      expect(out.statusCode).toBe(200);
      expect(await getSession(main, before)).toBeNull();
      expectProblem(await whoami(main, before), 401);
    });
  });

  // -------------------------------------------------------------------------------------------
  describe('AC3: first sign-in creates user, settings and UserRegistered atomically', () => {
    it('magic-link sign-up creates identity.user with the request timezone and default day start', async () => {
      const email = nextEmail('signup');
      const { jar } = await signInByLink(main, email, 'Asia/Tokyo');
      const users = await usersWithEmail(email);
      expect(users).toHaveLength(1);
      expect(users[0]!.timezone).toBe('Asia/Tokyo');
      expect(users[0]!.day_start_hour).toBe(DEFAULT_DAY_START_HOUR);
      expect((await getSession(main, jar))?.user.id).toBe(users[0]!.id);
    });

    it('creates user_settings with the W06-2 defaults', async () => {
      const email = nextEmail('settings');
      await signInByLink(main, email);
      const [user] = await usersWithEmail(email);
      const { rows } = await owner.query(
        'SELECT * FROM identity.user_settings WHERE user_id = $1',
        [user!.id],
      );
      expect(rows).toHaveLength(1);
      expect(String(rows[0].daily_goal_minutes)).toBe(String(DEFAULT_DAILY_GOAL));
      expect(Number(rows[0].desired_retention)).toBe(DEFAULT_DESIRED_RETENTION);
      expect(Number(rows[0].new_per_day_max)).toBe(DEFAULT_NEW_PER_DAY_MAX);
      expect(rows[0].track).toBe(DEFAULT_TRACK);
    });

    it('writes exactly one UserRegistered event whose payload parses', async () => {
      const email = nextEmail('event');
      await signInByLink(main, email);
      const [user] = await usersWithEmail(email);
      const events = await registeredEvents(user!.id);
      expect(events).toHaveLength(1);
      expect(events[0]!.type).toBe('UserRegistered');
      const schema = (contracts.eventRegistry as Record<string, z.ZodType>).UserRegistered;
      expect(schema).toBeDefined();
      expect(schema!.parse(events[0]!.payload)).toMatchObject({ userId: user!.id });
    });

    it('falls back to UTC for an invalid timezone (Q4a)', async () => {
      for (const tz of ['Mars/Phobos', '+09:00']) {
        const email = nextEmail('badtz');
        await signInByLink(main, email, tz);
        expect((await usersWithEmail(email))[0]!.timezone, tz).toBe('UTC');
      }
    });

    it('uses UTC when no timezone is sent (Q4a)', async () => {
      const email = nextEmail('notz');
      await signInByLink(main, email);
      expect((await usersWithEmail(email))[0]!.timezone).toBe('UTC');
    });

    it('Google sign-up takes the timezone from the start request and writes the same rows', async () => {
      const email = nextEmail('gsignup');
      await googleSignIn(
        main,
        { sub: `g-${email}`, email, email_verified: true, name: 'G' },
        'Europe/London',
      );
      const users = await usersWithEmail(email);
      expect(users).toHaveLength(1);
      expect(users[0]!.timezone).toBe('Europe/London');
      const settings = await owner.query(
        'SELECT 1 FROM identity.user_settings WHERE user_id = $1',
        [users[0]!.id],
      );
      expect(settings.rowCount).toBe(1);
      expect(await registeredEvents(users[0]!.id)).toHaveLength(1);
    });

    it('is one transaction: if user_settings cannot be written, no user and no event remain', async () => {
      const email = nextEmail('atomic');
      const eventsBefore = (await registeredEvents()).length;
      await owner.query(`
        CREATE FUNCTION pg_temp_fail() RETURNS trigger LANGUAGE plpgsql AS
          $$ BEGIN RAISE EXCEPTION 'forced failure'; END $$;
        CREATE TRIGGER w06_fail BEFORE INSERT ON identity.user_settings
          FOR EACH ROW EXECUTE FUNCTION pg_temp_fail();`);
      try {
        await requestLink(main, email);
        const { res } = await verify(main, lastLinkFor(main, email));
        expect(sessionCookie(res)).toBeUndefined();
      } finally {
        await owner.query(`DROP TRIGGER w06_fail ON identity.user_settings;
                           DROP FUNCTION pg_temp_fail();`);
      }
      expect(await usersWithEmail(email)).toEqual([]);
      expect((await registeredEvents()).length).toBe(eventsBefore);
    });

    it('a second magic-link sign-in with the same email reuses the user', async () => {
      const email = nextEmail('again');
      const first = await signInByLink(main, email);
      const id = (await getSession(main, first.jar))!.user.id;
      const second = await signInByLink(main, email.toUpperCase());
      expect((await getSession(main, second.jar))!.user.id).toBe(id);
      expect(await usersWithEmail(email)).toHaveLength(1);
      expect(await registeredEvents(id)).toHaveLength(1);
    });

    it('Google with a verified email links to an existing magic-link user', async () => {
      const email = nextEmail('link');
      const first = await signInByLink(main, email);
      const id = (await getSession(main, first.jar))!.user.id;
      const g = await googleSignIn(main, {
        sub: `g-${email}`,
        email,
        email_verified: true,
        name: 'G',
      });
      expect((await getSession(main, g.jar))?.user.id).toBe(id);
      expect(await usersWithEmail(email)).toHaveLength(1);
      expect(await registeredEvents(id)).toHaveLength(1);
    });

    it('Google with an unverified email does not link to or sign in as the existing user', async () => {
      const email = nextEmail('nolink');
      const first = await signInByLink(main, email);
      const id = (await getSession(main, first.jar))!.user.id;
      const g = await googleSignIn(main, {
        sub: `g-${email}`,
        email,
        email_verified: false,
        name: 'G',
      });
      expect(sessionCookie(g.res)).toBeUndefined();
      expect((await getSession(main, g.jar))?.user.id).not.toBe(id);
      expect(await usersWithEmail(email)).toHaveLength(1);
    });

    it('a magic-link sign-in after a Google sign-up reuses the Google user', async () => {
      const email = nextEmail('gthenml');
      const g = await googleSignIn(main, {
        sub: `g-${email}`,
        email,
        email_verified: true,
        name: 'G',
      });
      const id = (await getSession(main, g.jar))!.user.id;
      const ml = await signInByLink(main, email);
      expect((await getSession(main, ml.jar))!.user.id).toBe(id);
      expect(await registeredEvents(id)).toHaveLength(1);
    });
  });

  // -------------------------------------------------------------------------------------------
  describe('AC4: cookie flags, lifetime, ctx and requireUser', () => {
    it('sets the session cookie HttpOnly; Secure; SameSite=Lax; Path=/ with a 30-day Max-Age', async () => {
      const { res } = await signInByLink(main, nextEmail('flags'));
      const c = sessionCookie(res)!;
      expect(c.attrs.get('httponly')).toBe(true);
      expect(c.attrs.get('secure')).toBe(true);
      expect(String(c.attrs.get('samesite')).toLowerCase()).toBe('lax');
      expect(c.attrs.get('path')).toBe('/');
      expect(Number(c.attrs.get('max-age'))).toBe(SESSION_SECONDS);
    });

    it('drops Secure only when NODE_ENV=development', async () => {
      const dev = build({ NODE_ENV: 'development' });
      try {
        const { res } = await signInByLink(dev, nextEmail('dev'));
        const c = sessionCookie(res)!;
        expect(c.attrs.has('secure')).toBe(false);
        expect(c.attrs.get('httponly')).toBe(true);
        expect(String(c.attrs.get('samesite')).toLowerCase()).toBe('lax');
        expect(c.attrs.get('path')).toBe('/');
      } finally {
        await dev.app.close();
      }
      const prod = build({ NODE_ENV: 'production' });
      try {
        const { res } = await signInByLink(prod, nextEmail('prod'));
        expect(sessionCookie(res)!.attrs.get('secure')).toBe(true);
      } finally {
        await prod.app.close();
      }
    });

    it('a session lasts 30 days and is refreshed only once older than 1 day (Q3a)', async () => {
      const { jar } = await signInByLink(main, nextEmail('life'));
      const t = clock.now().getTime();
      const s0 = await getSession(main, jar);
      expect(Math.abs(Date.parse(s0!.session.expiresAt) - (t + 30 * DAY))).toBeLessThan(5000);

      advance(12 * HOUR);
      const s1 = await getSession(main, jar);
      expect(s1!.session.expiresAt).toBe(s0!.session.expiresAt);

      advance(12 * HOUR + MINUTE); // now 1 day + 1 min after sign-in
      const res = await main.app.inject({
        method: 'GET',
        url: '/auth/get-session',
        headers: { cookie: jar.header() },
      });
      jar.take(res);
      const s2 = res.json() as { session: { expiresAt: string } };
      const now = clock.now().getTime();
      expect(Math.abs(Date.parse(s2.session.expiresAt) - (now + 30 * DAY))).toBeLessThan(5000);
    });

    it('an idle session expires after 30 days: get-session null and requireUser 401', async () => {
      const { jar } = await signInByLink(main, nextEmail('idle'));
      advance(30 * DAY + MINUTE);
      expect(await getSession(main, jar)).toBeNull();
      expectProblem(await whoami(main, jar), 401);
    });

    it('a valid cookie gives ctx.userId and ctx.tz from the user', async () => {
      const email = nextEmail('ctx');
      const { jar } = await signInByLink(main, email, 'Asia/Tokyo');
      const [user] = await usersWithEmail(email);
      const res = await whoami(main, jar);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ userId: user!.id, tz: 'Asia/Tokyo' });
    });

    it('logs userHash (never the raw id) on every line of an authenticated request', async () => {
      const email = nextEmail('log');
      const { jar } = await signInByLink(main, email);
      const [user] = await usersWithEmail(email);
      main.logs.read(); // drop earlier lines
      const requestId = 'whoami-log-check-0001';
      expect((await whoami(main, jar, requestId)).statusCode).toBe(200);
      const text = (main.logs.read() as Buffer | null)?.toString() ?? '';
      const lines = text
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l) as Record<string, unknown>)
        .filter((l) => l.requestId === requestId);
      const handled = lines.find((l) => l.msg === 'whoami handled');
      const completed = lines.find((l) => l.msg === 'request completed');
      expect(handled?.userHash).toBe(hashUserId(HASH_KEY, user!.id));
      expect(completed?.userHash).toBe(hashUserId(HASH_KEY, user!.id));
      for (const l of lines) expect(JSON.stringify(l)).not.toContain(user!.id);
    });

    it('requireUser answers 401 problem+json without a cookie', async () => {
      expectProblem(await whoami(main, new Jar()), 401);
    });

    it('requireUser answers 401 problem+json for a forged cookie', async () => {
      const { res } = await signInByLink(main, nextEmail('forge'));
      const name = sessionCookie(res)!.name;
      const forged = await main.app.inject({
        method: 'GET',
        url: '/v1/whoami',
        headers: { cookie: `${name}=forged-token.forged-signature` },
      });
      expectProblem(forged, 401);
    });
  });

  // -------------------------------------------------------------------------------------------
  describe('AC5: Origin check on /auth/* mutations', () => {
    it('refuses a magic-link request from a foreign Origin with 403 problem+json and sends no email', async () => {
      const email = nextEmail('evil');
      const res = await requestLink(main, email, { origin: 'https://evil.example' });
      expectProblem(res, 403);
      expect(main.mailer.outbox.filter((m) => m.to === email)).toEqual([]);
    });

    it('refuses a magic-link request with no Origin and no Referer', async () => {
      const email = nextEmail('noorigin');
      expectProblem(await requestLink(main, email, { origin: null }), 403);
      expect(main.mailer.outbox.filter((m) => m.to === email)).toEqual([]);
    });

    it('accepts a magic-link request with an allowed Referer and no Origin', async () => {
      const email = nextEmail('referer');
      const res = await main.app.inject({
        method: 'POST',
        url: '/auth/sign-in/magic-link',
        headers: { 'content-type': 'application/json', referer: `${WEB}/sign-in` },
        payload: JSON.stringify({ email, callbackURL: '/home' }),
        remoteAddress: nextIp(),
      });
      expect(res.statusCode).toBe(200);
    });

    it('refuses sign-out from a foreign Origin and keeps the session', async () => {
      const { jar } = await signInByLink(main, nextEmail('evilout'));
      const res = await main.app.inject({
        method: 'POST',
        url: '/auth/sign-out',
        headers: {
          'content-type': 'application/json',
          origin: 'https://evil.example',
          cookie: jar.header(),
        },
        payload: '{}',
      });
      expectProblem(res, 403);
      expect(await getSession(main, jar)).not.toBeNull();
    });

    it('refuses a /v1 mutation from a foreign Origin even with a valid session cookie', async () => {
      const { jar } = await signInByLink(main, nextEmail('evilv1'));
      const res = await main.app.inject({
        method: 'POST',
        url: '/v1/things',
        headers: {
          'content-type': 'application/json',
          origin: 'https://evil.example',
          cookie: jar.header(),
        },
        payload: JSON.stringify({ name: 'x' }),
      });
      expectProblem(res, 403);
    });

    it('lets GET /auth/get-session through from any Origin', async () => {
      const res = await main.app.inject({
        method: 'GET',
        url: '/auth/get-session',
        headers: { origin: 'https://evil.example' },
      });
      expect(res.statusCode).toBe(200);
    });
  });

  // -------------------------------------------------------------------------------------------
  describe('AC6: magic-link rate limits (per IP 5 / 10 min, per email 3 / 10 min)', () => {
    it('allows 3 requests per email in 10 minutes, the 4th is 429 problem+json and sends nothing', async () => {
      const email = nextEmail('rl-email');
      for (let i = 0; i < 3; i += 1) {
        expect((await requestLink(main, email)).statusCode, `request ${i + 1}`).toBe(200);
        advance(MINUTE);
      }
      expectProblem(await requestLink(main, email), 429);
      expect(main.mailer.outbox.filter((m) => m.to === email)).toHaveLength(3);
    });

    it('per-email window reopens after 10 minutes', async () => {
      const email = nextEmail('rl-window');
      for (let i = 0; i < 3; i += 1) await requestLink(main, email);
      expectProblem(await requestLink(main, email), 429);
      advance(10 * MINUTE + 1000);
      expect((await requestLink(main, email)).statusCode).toBe(200);
    });

    it('allows 5 requests per IP in 10 minutes, the 6th is 429; another IP is unaffected', async () => {
      const ip = nextIp();
      for (let i = 0; i < 5; i += 1) {
        const res = await requestLink(main, nextEmail('rl-ip'), { ip });
        expect(res.statusCode, `request ${i + 1}`).toBe(200);
      }
      const sixth = nextEmail('rl-ip6');
      expectProblem(await requestLink(main, sixth, { ip }), 429);
      expect(main.mailer.outbox.filter((m) => m.to === sixth)).toEqual([]);
      expect((await requestLink(main, nextEmail('rl-other'))).statusCode).toBe(200);
    });

    it('ignores X-Forwarded-For when TRUST_PROXY is off', async () => {
      const ip = nextIp();
      for (let i = 0; i < 5; i += 1) {
        const res = await requestLink(main, nextEmail('rl-xff-off'), { ip, xff: nextIp() });
        expect(res.statusCode).toBe(200);
      }
      expectProblem(await requestLink(main, nextEmail('rl-xff-off'), { ip, xff: nextIp() }), 429);
    });

    it('uses X-Forwarded-For as the client IP when TRUST_PROXY is on', async () => {
      const proxied = build({ TRUST_PROXY: true });
      try {
        const proxyIp = nextIp();
        // Six different clients behind one proxy: none is limited.
        for (let i = 0; i < 6; i += 1) {
          const res = await requestLink(proxied, nextEmail('rl-xff-on'), {
            ip: proxyIp,
            xff: nextIp(),
          });
          expect(res.statusCode, `client ${i + 1}`).toBe(200);
        }
        // One client through different proxy hops: limited at the 6th.
        const client = nextIp();
        for (let i = 0; i < 5; i += 1) {
          await requestLink(proxied, nextEmail('rl-xff-one'), { ip: nextIp(), xff: client });
        }
        expectProblem(
          await requestLink(proxied, nextEmail('rl-xff-one'), { ip: nextIp(), xff: client }),
          429,
        );
      } finally {
        await proxied.app.close();
      }
    });
  });
});
