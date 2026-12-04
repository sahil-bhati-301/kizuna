import { PROBLEM_CONTENT_TYPE, problemSchema } from '@kizuna/contracts';
import { buildReleaseIndex, type ReleaseIndex } from '@kizuna/content';
import { createFakeClock, createIdGenerator, createSeededRng } from '@kizuna/kernel';
import { APP_ROLE, runMigrations, setAppRolePassword } from '@kizuna/persistence';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp, type BuiltApp } from './app.js';
import { createPool } from './db.js';
import { createLogger } from './logger.js';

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
if (!run) console.warn('ready.test: Docker not available; skipped (never skipped in CI)');

describe.skipIf(!run)('GET /ready (Testcontainers Postgres)', () => {
  let container: StartedPostgreSqlContainer;
  let pool: pg.Pool;
  let built: BuiltApp;
  let index: ReleaseIndex | undefined;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start();
    const owner = new pg.Pool({ connectionString: container.getConnectionUri() });
    await runMigrations(owner);
    const password = randomBytes(18).toString('base64url');
    await setAppRolePassword(owner, password);
    await owner.end();
    const url = new URL(container.getConnectionUri());
    url.username = APP_ROLE;
    url.password = password;

    index = undefined;
    const logger = createLogger({ LOG_LEVEL: 'silent', NODE_ENV: 'test' });
    pool = createPool({ DATABASE_URL: url.toString() }, logger);
    const clock = createFakeClock(new Date('2026-12-03T00:00:00Z'));
    built = buildApp({
      config: { LOG_HASH_KEY: 'test-hash-key-0123456789' },
      clock,
      newId: createIdGenerator({ clock, rng: createSeededRng(3) }),
      logger,
      pool,
      content: () => index,
    });
  });

  afterAll(async () => {
    await built?.app.close();
    await pool?.end().catch(() => {});
    await container?.stop().catch(() => {});
  });

  it('returns 200 when select 1 succeeds through the app role, then 503 problem+json once the database is down', async () => {
    const before = await built.app.inject({ method: 'GET', url: '/ready' });
    expect(before.statusCode).toBe(503);
    index = buildReleaseIndex(
      { semver: '9.9.9', contentSha256: 'x' },
      Object.fromEntries(
        [
          'radical',
          'kanji',
          'component',
          'kanjiComponent',
          'reading',
          'word',
          'wordKanji',
          'relation',
          'featureTag',
          'itemKeyword',
          'idRedirect',
        ].map((k) => [k, []]),
      ) as never,
    );
    const up = await built.app.inject({ method: 'GET', url: '/ready' });
    expect(up.statusCode).toBe(200);
    expect(up.json()).toEqual({
      status: 'ready',
      checks: { db: 'up', content: 'up' },
      release: { semver: '9.9.9' },
    });
    const who = await pool.query<{ current_user: string }>('select current_user');
    expect(who.rows[0]!.current_user).toBe(APP_ROLE);

    await container.stop();

    const down = await built.app.inject({ method: 'GET', url: '/ready' });
    expect(down.statusCode).toBe(503);
    expect(down.headers['content-type']).toContain(PROBLEM_CONTENT_TYPE);
    const problem = problemSchema.parse(down.json());
    expect(problem.status).toBe(503);
    expect(problem.requestId).toBeTruthy();

    const health = await built.app.inject({ method: 'GET', url: '/health' });
    expect(health.statusCode).toBe(200);
  });
});
