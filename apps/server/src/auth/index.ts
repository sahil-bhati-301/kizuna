// Authentication (W06-1; account.md §7.4, §7.5, §7.8; web.md §7.3): Better Auth, self-hosted on our
// Postgres, mounted under /auth/* by `buildApp`. Magic link (emailed through the Mailer port) and
// Google; HttpOnly cookie sessions. Tables in the identity schema (Q1a), reached only through the
// `kizuna_auth` pool (Q2a). First sign-in writes user, settings and UserRegistered in one
// transaction (Q5a, ./adapter.ts).
import { AsyncLocalStorage } from 'node:async_hooks';
import { DEFAULT_DAY_START_HOUR, signUpTimezone, type SignUpMethod } from '@kizuna/account';
import type { Clock } from '@kizuna/kernel';
import { betterAuth } from 'better-auth';
import { addOAuthServerContext, createAuthMiddleware, getOAuthState } from 'better-auth/api';
import { magicLink } from 'better-auth/plugins/magic-link';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import type { Config } from '../config.js';
import { sendProblem } from '../errors.js';
import type { AppLogger } from '../logger.js';
import { createSignUpAdapter } from './adapter.js';
import type { Mailer } from './mailer.js';
import { createRateLimiter } from './rate-limit.js';

/** Q3a: a magic link works once, for 15 minutes. */
export const MAGIC_LINK_SECONDS = 15 * 60;
/** Q3a: a session lasts 30 days and is extended when it is older than 1 day. */
export const SESSION_SECONDS = 30 * 24 * 60 * 60;
export const SESSION_REFRESH_SECONDS = 24 * 60 * 60;
/** AC6: magic-link requests per 10 minutes, per client IP and per email address. */
export const MAGIC_LINK_LIMITS = { windowMs: 10 * 60_000, perIp: 5, perEmail: 3 } as const;

/** Signs cookies outside production only, when AUTH_SECRET is unset (config requires it there). */
const DEV_SECRET = 'kizuna-development-only-auth-secret-not-for-production';
const AUTH_PREFIX = '/auth';

export type AuthConfig = Pick<Config, 'NODE_ENV' | 'WEB_ORIGINS' | 'TRUST_PROXY'> &
  Partial<
    Pick<Config, 'AUTH_SECRET' | 'AUTH_BASE_URL' | 'GOOGLE_CLIENT_ID' | 'GOOGLE_CLIENT_SECRET'>
  >;

export interface CreateAuthDeps {
  /** Logs in as `kizuna_auth` (Q2a): the only pool that reaches the auth tables. */
  readonly pool: Pool;
  readonly config: AuthConfig;
  readonly clock: Clock;
  readonly newId: () => string;
  readonly mailer: Mailer;
  readonly logger: AppLogger;
}

/** The signed-in user a session cookie resolves to. */
export interface SessionUser {
  readonly userId: string;
  readonly tz: string;
}

/** What `buildApp` needs from auth. */
export interface AuthService {
  /** Serves one request under /auth/* (Origin check already done by the app). */
  handle(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply>;
  /** The user of the request's session cookie, or null. Forwards refreshed cookies. */
  sessionUser(request: FastifyRequest, reply: FastifyReply): Promise<SessionUser | null>;
}

/** Per-request facts Better Auth callbacks need (timezone at sign-up, Q4a; sign-up method). */
interface AuthRequestStore {
  readonly timezone: string | undefined;
  readonly method: SignUpMethod;
}

/** A valid IANA zone from the request, or undefined (sign-up then falls back to UTC, Q4a). */
function requestTimezone(value: unknown): string | undefined {
  return value === undefined
    ? undefined
    : value === signUpTimezone(value)
      ? (value as string)
      : undefined;
}

export function createAuth(deps: CreateAuthDeps): AuthService {
  const { config, logger, mailer } = deps;
  const store = new AsyncLocalStorage<AuthRequestStore>();
  const origins = [...config.WEB_ORIGINS];
  const baseURL = (config.AUTH_BASE_URL ?? `${origins[0]}/api/auth`).replace(/\/+$/, '');
  const google =
    config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET
      ? { clientId: config.GOOGLE_CLIENT_ID, clientSecret: config.GOOGLE_CLIENT_SECRET }
      : undefined;

  const timestamps = { createdAt: 'created_at', updatedAt: 'updated_at' } as const;
  const auth = betterAuth({
    appName: 'Kizuna',
    baseURL,
    secret: config.AUTH_SECRET ?? DEV_SECRET,
    trustedOrigins: origins,
    database: createSignUpAdapter({
      pool: deps.pool,
      clock: deps.clock,
      newId: deps.newId,
      signUpMethod: () => store.getStore()?.method ?? 'magic_link',
    }),
    telemetry: { enabled: false },
    // Our own limits (AC6) run before Better Auth, keyed on the IP Fastify resolved.
    rateLimit: { enabled: false },
    logger: {
      level: 'warn',
      log: (level, message, ...args) => {
        const err = args.find((a) => a instanceof Error);
        const fields = { component: 'better-auth', ...(err ? { err } : {}) };
        if (level === 'error') logger.error(fields, message);
        else if (level === 'warn') logger.warn(fields, message);
        else logger.debug(fields, message);
      },
    },
    advanced: {
      cookiePrefix: 'kizuna',
      // AC4: Secure everywhere except local development (plain http).
      useSecureCookies: config.NODE_ENV !== 'development',
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax', path: '/' },
      database: { generateId: () => deps.newId() },
    },
    user: {
      modelName: 'user',
      fields: { name: 'display_name', emailVerified: 'email_verified', ...timestamps },
      additionalFields: {
        timezone: { type: 'string', required: false, input: false, fieldName: 'timezone' },
        dayStartHour: {
          type: 'number',
          required: false,
          input: false,
          fieldName: 'day_start_hour',
        },
        locale: { type: 'string', required: false, input: false, fieldName: 'locale' },
      },
    },
    session: {
      modelName: 'session',
      expiresIn: SESSION_SECONDS,
      updateAge: SESSION_REFRESH_SECONDS,
      fields: {
        userId: 'user_id',
        expiresAt: 'expires_at',
        ipAddress: 'ip_address',
        userAgent: 'user_agent',
        ...timestamps,
      },
    },
    account: {
      modelName: 'account',
      // AC3: Google joins an existing user only when Google reports the email verified (no
      // trusted providers, so Better Auth checks email_verified).
      accountLinking: { enabled: true, trustedProviders: [] },
      fields: {
        userId: 'user_id',
        accountId: 'account_id',
        providerId: 'provider_id',
        accessToken: 'access_token',
        refreshToken: 'refresh_token',
        idToken: 'id_token',
        accessTokenExpiresAt: 'access_token_expires_at',
        refreshTokenExpiresAt: 'refresh_token_expires_at',
        ...timestamps,
      },
    },
    verification: {
      modelName: 'verification',
      fields: { expiresAt: 'expires_at', ...timestamps },
    },
    socialProviders: google ? { google } : {},
    emailAndPassword: { enabled: false },
    plugins: [
      magicLink({
        expiresIn: MAGIC_LINK_SECONDS,
        sendMagicLink: async ({ email, url }) => {
          // Q4a: the timezone travels in the link, so the sign-up (on verify) can use it.
          const link = new URL(url);
          const timezone = store.getStore()?.timezone;
          if (timezone) link.searchParams.set('tz', timezone);
          if (config.NODE_ENV === 'development')
            logger.info({ link: link.toString() }, 'dev magic link');
          await mailer.send({
            to: email,
            subject: 'Sign in to Kizuna',
            text: [
              'Open this link to sign in to Kizuna:',
              '',
              link.toString(),
              '',
              'It works once, for 15 minutes. If you did not ask for it, ignore this email.',
            ].join('\n'),
          });
        },
      }),
    ],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        // Q4a, Google: carry the start request's timezone through the OAuth state.
        const timezone = store.getStore()?.timezone;
        if (ctx.path === '/sign-in/social' && timezone) await addOAuthServerContext({ timezone });
      }),
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            const fromState = (await getOAuthState())?.serverContext?.timezone;
            const timezone = signUpTimezone(store.getStore()?.timezone ?? fromState);
            // Minimal PII (§7.8): no profile picture.
            return {
              data: { ...user, image: null, timezone, dayStartHour: DEFAULT_DAY_START_HOUR },
            };
          },
        },
      },
      session: {
        create: {
          // Minimal PII (§7.8): sessions keep no IP address or user agent.
          before: async (session) => ({
            data: { ...session, ipAddress: null, userAgent: null },
          }),
        },
      },
    },
  });

  const perIp = createRateLimiter({
    clock: deps.clock,
    limit: MAGIC_LINK_LIMITS.perIp,
    windowMs: MAGIC_LINK_LIMITS.windowMs,
  });
  const perEmail = createRateLimiter({
    clock: deps.clock,
    limit: MAGIC_LINK_LIMITS.perEmail,
    windowMs: MAGIC_LINK_LIMITS.windowMs,
  });

  const headersOf = (request: FastifyRequest): Headers => {
    const headers = new Headers();
    for (const [name, value] of Object.entries(request.headers)) {
      if (value === undefined || SKIPPED_HEADERS.has(name)) continue;
      headers.set(name, Array.isArray(value) ? value.join(', ') : value);
    }
    return headers;
  };

  const forwardCookies = (reply: FastifyReply, headers: Headers) => {
    const cookies = headers.getSetCookie();
    if (cookies.length > 0) void reply.header('set-cookie', cookies);
  };

  return {
    async handle(request, reply) {
      // The decoded, normalised path (./path.ts): what the limits match is what Better Auth gets.
      const apiPath = request.apiPath;
      if (apiPath === null || !apiPath.startsWith(`${AUTH_PREFIX}/`)) {
        return sendProblem(reply, request, {
          status: 404,
          slug: 'not-found',
          detail: 'No such auth route.',
          unexpected: false,
        });
      }
      const path = apiPath.slice(AUTH_PREFIX.length);
      const search = request.url.includes('?') ? request.url.slice(request.url.indexOf('?')) : '';
      const body = (request.body ?? {}) as Record<string, unknown>;
      const query = (request.query ?? {}) as Record<string, unknown>;

      if (request.method === 'POST' && path === '/sign-in/magic-link') {
        const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        const wait = Math.max(perIp.retryAfter(request.ip), email ? perEmail.retryAfter(email) : 0);
        if (wait > 0) {
          void reply.header('retry-after', String(wait));
          return sendProblem(reply, request, {
            status: 429,
            slug: 'rate-limited',
            detail: 'Too many sign-in emails were requested. Try again in a few minutes.',
            unexpected: false,
          });
        }
        perIp.hit(request.ip);
        if (email) perEmail.hit(email);
      }

      const timezone = requestTimezone(
        path === '/magic-link/verify'
          ? query.tz
          : request.method === 'POST'
            ? body.timezone
            : undefined,
      );
      const method: SignUpMethod = path.startsWith('/callback/google') ? 'google' : 'magic_link';
      const init: RequestInit = { method: request.method, headers: headersOf(request) };
      if (request.method !== 'GET' && request.method !== 'HEAD' && request.body !== undefined) {
        init.body = JSON.stringify(request.body);
      }
      const url = `${baseURL}${path.split('/').map(encodeURIComponent).join('/')}${search}`;
      const res = await store.run({ timezone, method }, () => auth.handler(new Request(url, init)));

      void reply.code(res.status);
      res.headers.forEach((value, name) => {
        if (name !== 'set-cookie' && name !== 'content-length') void reply.header(name, value);
      });
      forwardCookies(reply, res.headers);
      const payload = Buffer.from(await res.arrayBuffer());
      return reply.send(payload.length > 0 ? payload : undefined);
    },

    async sessionUser(request, reply) {
      const cookie = request.headers.cookie;
      if (!cookie || !cookie.includes('session_token')) return null;
      const { headers, response } = await auth.api.getSession({
        headers: headersOf(request),
        returnHeaders: true,
      });
      forwardCookies(reply, headers);
      if (!response) return null;
      return { userId: response.user.id, tz: response.user.timezone ?? 'UTC' };
    },
  };
}

/** Request headers that describe the hop or the original body, not the request. */
const SKIPPED_HEADERS = new Set(['host', 'connection', 'content-length', 'transfer-encoding']);

export { createMemoryMailer, createResendMailer, selectMailer } from './mailer.js';
export type { Mailer, MailMessage, MemoryMailer } from './mailer.js';
