// W06-5 AC2-AC5 through HTTP (Testcontainers Postgres, Fastify inject). A stub auth service
// resolves the `x-test-user` header to a signed-in user, so two users can act in one test; Better
// Auth itself is covered by auth/auth.int.test.ts.
import { buildReleaseIndex, type ReleaseIndex } from '@kizuna/content';
import { PROBLEM_CONTENT_TYPE } from '@kizuna/contracts';
import { createFakeClock, createIdGenerator, createSeededRng } from '@kizuna/kernel';
import { APP_ROLE, runMigrations, setAppRolePassword } from '@kizuna/persistence';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp, type BuiltApp } from './app.js';
import type { AuthService } from './auth/index.js';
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
if (!run) console.warn('me.int.test: Docker not available; skipped (never skipped in CI)');

const ORIGIN = 'https://app.kizuna.test';
const A = '0193e000-0000-7000-8000-00000000000a';
const B = '0193e000-0000-7000-8000-00000000000b';

describe.skipIf(!run)('GET /v1/me and PATCH /v1/me/settings (Testcontainers Postgres)', () => {
  let container: StartedPostgreSqlContainer;
  let owner: pg.Pool;
  let pool: pg.Pool;
  let built: BuiltApp;
  const clock = createFakeClock(new Date('2026-12-04T08:00:00Z'));

  const as = (user: string) => ({ 'x-test-user': user, origin: ORIGIN });
  const get = (user?: string) =>
    built.app.inject({ method: 'GET', url: '/v1/me', headers: user ? as(user) : {} });
  const patch = (user: string, payload: Record<string, unknown>) =>
    built.app.inject({ method: 'PATCH', url: '/v1/me/settings', headers: as(user), payload });
  const events = async (user: string) =>
    (
      await owner.query(
        `SELECT payload FROM kernel.outbox WHERE topic = 'SettingsChanged' AND payload->'payload'->>'userId' = $1`,
        [user],
      )
    ).rows;
  const history = async (user: string) =>
    (
      await owner.query(
        `SELECT effective_from, timezone, day_start_hour FROM identity.user_schedule_history
          WHERE user_id = $1 ORDER BY effective_from`,
        [user],
      )
    ).rows;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start();
    owner = new pg.Pool({ connectionString: container.getConnectionUri() });
    await runMigrations(owner);
    const password = randomBytes(18).toString('base64url');
    await setAppRolePassword(owner, password);
    for (const [id, email] of [
      [A, 'a@example.test'],
      [B, 'b@example.test'],
    ] as const) {
      await owner.query(
        `INSERT INTO identity."user" (id, email, display_name) VALUES ($1, $2, $3)`,
        [id, email, `Name ${email}`],
      );
      await owner.query(`INSERT INTO identity.user_settings (user_id) VALUES ($1)`, [id]);
    }
    const url = new URL(container.getConnectionUri());
    url.username = APP_ROLE;
    url.password = password;
    const logger = createLogger({ LOG_LEVEL: 'silent', NODE_ENV: 'test' });
    pool = createPool({ DATABASE_URL: url.toString() }, logger);
    const auth: AuthService = {
      handle: () => Promise.reject(new Error('unused')),
      sessionUser: (request) => {
        const id = request.headers['x-test-user'];
        return Promise.resolve(typeof id === 'string' ? { userId: id, tz: 'UTC' } : null);
      },
    };
    const index: ReleaseIndex = buildReleaseIndex(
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
    built = buildApp({
      config: { LOG_HASH_KEY: 'test-hash-key-0123456789', WEB_ORIGINS: [ORIGIN] },
      clock,
      newId: createIdGenerator({ clock, rng: createSeededRng(5) }),
      logger,
      pool,
      auth,
      content: () => index,
    });
  });

  afterAll(async () => {
    await built?.app.close();
    await pool?.end().catch(() => {});
    await owner?.end().catch(() => {});
    await container?.stop().catch(() => {});
  });

  it('AC2: GET /v1/me returns profile, settings, entitlements and release', async () => {
    const res = await get(A);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      user: {
        id: A,
        email: 'a@example.test',
        displayName: 'Name a@example.test',
        locale: null,
        timezone: 'UTC',
        dayStartHour: 4,
      },
      settings: {
        dailyGoal: 10,
        desiredRetention: 0.9,
        newPerDayMax: 5,
        track: 'default',
        reminders: {},
        ui: {},
      },
      entitlements: [],
      onboarded: false,
      release: { semver: '9.9.9' },
    });
  });

  it('AC2: GET /v1/me without a session is 401 problem+json', async () => {
    const res = await get();
    expect(res.statusCode).toBe(401);
    expect(res.headers['content-type']).toContain(PROBLEM_CONTENT_TYPE);
  });

  it('AC3: PATCH rejects a bad value with 400 naming the field, and changes nothing', async () => {
    const res = await patch(A, { desiredRetention: 0.5, track: 'jlpt' });
    expect(res.statusCode).toBe(400);
    expect(res.json().errors[0].path).toBe('body.desiredRetention');
    const tz = await patch(A, { timezone: 'Mars/Base' });
    expect(tz.statusCode).toBe(400);
    expect(tz.json().errors[0].path).toBe('body.timezone');
    expect((await get(A)).json().settings.track).toBe('default');
    expect(await events(A)).toHaveLength(0);
  });

  it('AC3/AC4: a partial PATCH writes one SettingsChanged; repeating it, or a no-op, writes none', async () => {
    const body = { dailyGoal: 20, newPerDayMax: 8, ui: { theme: 'dark' } };
    const first = await patch(A, body);
    expect(first.statusCode).toBe(200);
    expect(first.json().settings).toMatchObject({
      dailyGoal: 20,
      newPerDayMax: 8,
      track: 'default',
    });
    expect(first.json().pendingSchedule).toBeNull();
    const second = await patch(A, body);
    expect(second.json()).toEqual(first.json());
    expect((await patch(A, {})).statusCode).toBe(200);
    const sent = await events(A);
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.payload.changed.sort()).toEqual(['dailyGoal', 'newPerDayMax', 'ui']);
    // ui merges key by key
    await patch(A, { ui: { density: 'compact' } });
    expect((await get(A)).json().settings.ui).toEqual({ theme: 'dark', density: 'compact' });
  });

  it('AC3: a timezone change appends to the schedule history from the end of the learning day', async () => {
    const res = await patch(A, { timezone: 'Asia/Tokyo' });
    expect(res.statusCode).toBe(200);
    expect(res.json().user.timezone).toBe('Asia/Tokyo');
    expect(res.json().pendingSchedule).toEqual({
      effectiveFrom: '2026-12-05T04:00:00.000Z',
      timezone: 'Asia/Tokyo',
      dayStartHour: 4,
    });
    const rows = await history(A);
    expect(rows.map((r) => r.timezone)).toEqual(['UTC', 'Asia/Tokyo']);
    // Q8: a second change in the same learning day replaces the pending entry
    const again = await patch(A, { timezone: 'Europe/Paris', dayStartHour: 5 });
    expect(again.json().pendingSchedule.timezone).toBe('Europe/Paris');
    const after = await history(A);
    expect(after.map((r) => r.timezone)).toEqual(['UTC', 'Europe/Paris']);
    expect(after[1].day_start_hour).toBe(5);
    const same = await patch(A, { timezone: 'Europe/Paris', dayStartHour: 5 });
    expect(same.statusCode).toBe(200);
    expect(await history(A)).toHaveLength(2);
  });

  it('AC5: user B cannot read or change user A through HTTP', async () => {
    const before = (await get(A)).json();
    const bBefore = (await get(B)).json();
    expect(bBefore.user.id).toBe(B);
    expect(bBefore.settings.dailyGoal).toBe(10);
    expect(bBefore.user.timezone).toBe('UTC');
    expect(await history(B)).toHaveLength(0);
    const res = await patch(B, { dailyGoal: 5, timezone: 'Pacific/Auckland' });
    expect(res.statusCode).toBe(200);
    expect(JSON.stringify(res.json())).not.toContain('Europe/Paris');
    expect(JSON.stringify(res.json())).not.toContain('a@example.test');
    expect((await get(A)).json()).toEqual(before);
    expect((await history(A)).map((r) => r.timezone)).toEqual(['UTC', 'Europe/Paris']);
    expect((await history(B)).map((r) => r.timezone)).toEqual(['UTC', 'Pacific/Auckland']);
  });

  it('keeps kizuna_app away from the identity.user table itself', async () => {
    const who = await pool.query<{ current_user: string }>('select current_user');
    expect(who.rows[0]!.current_user).toBe(APP_ROLE);
    await expect(pool.query('SELECT email FROM identity."user"')).rejects.toThrow(
      /permission denied/,
    );
    const rows = await pool.query('SELECT id FROM identity.user_profile');
    expect(rows.rows).toHaveLength(0); // no app.user_id: no rows
  });

  it('W06-8: completeOnboarding sets onboarded_at once; repeating it changes nothing', async () => {
    const stamp = async (user: string) =>
      (
        await owner.query<{ onboarded_at: Date | null }>(
          'SELECT onboarded_at FROM identity.user_settings WHERE user_id = $1',
          [user],
        )
      ).rows[0]!.onboarded_at;
    const changedLists = async () =>
      (await events(A)).map((e) => e.payload.payload.changed as string[]);
    expect((await get(A)).json().onboarded).toBe(false);
    expect(await stamp(A)).toBeNull();

    const bad = await patch(A, { completeOnboarding: false });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().errors[0].path).toBe('body.completeOnboarding');
    expect(await stamp(A)).toBeNull();

    const before = (await events(A)).length;
    const first = await patch(A, { completeOnboarding: true });
    expect(first.statusCode).toBe(200);
    expect(first.json().onboarded).toBe(true);
    expect((await get(A)).json().onboarded).toBe(true);
    const firstStamp = await stamp(A);
    expect(firstStamp?.toISOString()).toBe(clock.now().toISOString());
    expect((await changedLists()).at(-1)).toEqual(['onboardedAt']);
    expect(await events(A)).toHaveLength(before + 1);

    clock.advance(3_600_000);
    const again = await patch(A, { completeOnboarding: true });
    expect(again.statusCode).toBe(200);
    expect(again.json().onboarded).toBe(true);
    expect((await stamp(A))?.toISOString()).toBe(firstStamp?.toISOString());
    expect(await events(A)).toHaveLength(before + 1);

    expect((await get(B)).json().onboarded).toBe(false);
    expect(await stamp(B)).toBeNull();
  });
});
