// W06-1 review: magic-link limits (AC6) hold for encoded and trailing-slash variants of the path,
// and with TRUST_PROXY the counted IP is the one our proxy appended (rightmost X-Forwarded-For
// entry), not the client-controlled leftmost one. Testcontainers Postgres, Fastify inject.
import { createFakeClock, createIdGenerator, createSeededRng } from '@kizuna/kernel';
import {
  APP_ROLE,
  AUTH_ROLE,
  runMigrations,
  setAppRolePassword,
  setAuthRolePassword,
} from '@kizuna/persistence';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { createLogger } from '../logger.js';
import { createAuth } from './index.js';
import { createMemoryMailer } from './mailer.js';

const WEB = 'https://app.kizuna.test';

function dockerAvailable(): boolean {
  try {
    execFileSync('docker', ['info'], { stdio: 'ignore', timeout: 15_000 });
    return true;
  } catch {
    return false;
  }
}
const run = process.env.CI === 'true' || process.env.CI === '1' || dockerAvailable();
if (!run) console.warn('hardening.int.test: Docker not available; skipped (never skipped in CI)');

describe.skipIf(!run)('W06-1 review: auth limits cannot be side-stepped', () => {
  let container: StartedPostgreSqlContainer;
  let owner: pg.Pool;
  let appPool: pg.Pool;
  let authPool: pg.Pool;
  let seed = 100;
  let n = 0;
  const email = (tag: string) => `${tag}-${(n += 1)}@example.test`;
  const ip = () => `10.9.${(n += 1) >> 8}.${n & 255}`;

  function build(TRUST_PROXY: boolean) {
    const clock = createFakeClock(new Date('2026-12-04T08:00:00Z'));
    const newId = createIdGenerator({ clock, rng: createSeededRng((seed += 1)) });
    const logger = createLogger({ LOG_LEVEL: 'silent', NODE_ENV: 'test' });
    const config = {
      LOG_HASH_KEY: 'test-hash-key-0123456789',
      NODE_ENV: 'test' as const,
      WEB_ORIGINS: [WEB],
      TRUST_PROXY,
      AUTH_SECRET: 'test-auth-secret-0123456789abcdef0123456789',
      AUTH_BASE_URL: `${WEB}/api/auth`,
    };
    const mailer = createMemoryMailer();
    const auth = createAuth({ pool: authPool, config, clock, newId, mailer, logger });
    const { app } = buildApp({ config, clock, newId, logger, pool: appPool, auth });
    return { app, mailer };
  }

  const request = (
    app: ReturnType<typeof build>['app'],
    url: string,
    to: string,
    opts: { remoteAddress?: string; xff?: string } = {},
  ) =>
    app.inject({
      method: 'POST',
      url,
      headers: {
        'content-type': 'application/json',
        origin: WEB,
        ...(opts.xff ? { 'x-forwarded-for': opts.xff } : {}),
      },
      payload: JSON.stringify({ email: to, callbackURL: '/home' }),
      remoteAddress: opts.remoteAddress ?? ip(),
    });

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start();
    owner = new pg.Pool({ connectionString: container.getConnectionUri() });
    await runMigrations(owner);
    const pool = async (role: string, set: (p: pg.Pool, pw: string) => Promise<void>) => {
      const password = randomBytes(18).toString('base64url');
      await set(owner, password);
      const url = new URL(container.getConnectionUri());
      url.username = role;
      url.password = password;
      return new pg.Pool({ connectionString: url.toString(), max: 3 });
    };
    appPool = await pool(APP_ROLE, setAppRolePassword);
    authPool = await pool(AUTH_ROLE, setAuthRolePassword);
  });

  afterAll(async () => {
    await appPool?.end().catch(() => {});
    await authPool?.end().catch(() => {});
    await owner?.end().catch(() => {});
    await container?.stop().catch(() => {});
  });

  it('counts encoded and trailing-slash variants of the magic-link path against one email', async () => {
    const { app, mailer } = build(false);
    const to = email('variants');
    for (const url of [
      '/auth/sign-in/magic-link',
      '/auth/sign-in%2Fmagic-link',
      '/%61uth/sign-in/magic-link/',
    ]) {
      expect((await request(app, url, to)).statusCode, url).toBe(200);
    }
    for (const url of ['/auth/sign-in/%6Dagic-link', '/auth//sign-in/magic-link']) {
      expect((await request(app, url, to)).statusCode, url).toBe(429);
    }
    expect(mailer.outbox.filter((m) => m.to === to)).toHaveLength(3);
    await app.close();
  });

  it('counts encoded variants against one IP', async () => {
    const { app } = build(false);
    const from = ip();
    for (let i = 0; i < 5; i += 1) {
      const url = i % 2 === 0 ? '/auth/sign-in/magic-link' : '/auth/sign-in%2Fmagic-link/';
      expect((await request(app, url, email('ip'), { remoteAddress: from })).statusCode).toBe(200);
    }
    const sixth = await request(app, '/%61uth/sign-in/magic-link', email('ip'), {
      remoteAddress: from,
    });
    expect(sixth.statusCode).toBe(429);
    await app.close();
  });

  it('with TRUST_PROXY, a spoofed leftmost X-Forwarded-For entry does not change the counted IP', async () => {
    const { app } = build(true);
    const client = ip();
    for (let i = 0; i < 5; i += 1) {
      const res = await request(app, '/auth/sign-in/magic-link', email('xff'), {
        xff: `${ip()}, ${client}`,
      });
      expect(res.statusCode, `request ${i + 1}`).toBe(200);
    }
    const sixth = await request(app, '/auth/sign-in/magic-link', email('xff'), {
      xff: `203.0.113.${n & 255}, ${client}`,
    });
    expect(sixth.statusCode).toBe(429);
    await app.close();
  });
});
