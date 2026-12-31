// W08-3 AC5 and AC6 through HTTP: Testcontainers Postgres as kizuna_app, Fastify inject, a stub
// auth service (`x-test-user`) and a clock the tests move.
import { randomBytes, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { buildReleaseIndex, type ReleaseIndex, type ReleaseRows } from '@kizuna/content';
import { PROBLEM_CONTENT_TYPE, startSessionResponseSchema } from '@kizuna/contracts';
import { hashSpec } from '@kizuna/drills';
import { createFakeClock, createIdGenerator, createSeededRng } from '@kizuna/kernel';
import { withUserTx } from '@kizuna/kernel/db';
import { startTraces } from '@kizuna/memory';
import { APP_ROLE, runMigrations, setAppRolePassword } from '@kizuna/persistence';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { z } from 'zod';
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
const run = process.env.CI === 'true' || process.env.CI === '1' || dockerAvailable();
if (!run) console.warn('sessions.int.test: Docker not available; skipped (never skipped in CI)');

const ORIGIN = 'https://app.kizuna.test';
const T0 = new Date('2026-12-31T08:00:00.000Z');
const DAY = 86_400_000;

const MEANINGS = {
  日: 'sun',
  一: 'one',
  人: 'person',
  年: 'year',
  大: 'big',
  十: 'ten',
  二: 'two',
  本: 'book',
} as const;
const empty = { radical: [], component: [], kanjiComponent: [], reading: [], relation: [] };
const rows = (): ReleaseRows => ({
  ...empty,
  kanji: Object.entries(MEANINGS).map(([literal, text], i) => ({
    literal,
    codepoint: literal.codePointAt(0)!,
    strokes: 1,
    radicalNumber: 1,
    grade: 1,
    jlptApprox: null,
    freqRank: i + 1,
    isJoyo: true,
    meanings: [{ lang: 'en', text }],
  })),
  word: [],
  wordKanji: [],
  featureTag: [],
  itemKeyword: [],
  idRedirect: [],
});

describe.skipIf(!run)('POST /v1/sessions and GET /v1/sessions/{id}', () => {
  let container: StartedPostgreSqlContainer;
  let owner: pg.Pool;
  let pool: pg.Pool;
  let built: BuiltApp;
  let index: ReleaseIndex | undefined;
  let A: string;
  let B: string;
  const clock = createFakeClock(T0);
  const newId = createIdGenerator({ clock, rng: createSeededRng(83) });
  const seeds = createSeededRng(1);

  type Result = z.infer<typeof startSessionResponseSchema>;
  const post = (user: string | null, body: object = {}, key: string | null = randomUUID()) =>
    built.app.inject({
      method: 'POST',
      url: '/v1/sessions',
      headers: {
        origin: ORIGIN,
        ...(user && { 'x-test-user': user }),
        ...(key && { 'Idempotency-Key': key }),
      },
      payload: { mode: 'daily', ...body },
    });
  const start = async (user: string, body: object = {}, key: string = randomUUID()) => {
    const res = await post(user, body, key);
    expect(res.statusCode, res.body).toBe(200);
    return res.json<Result>();
  };
  const get = (user: string, id: string) =>
    built.app.inject({ url: `/v1/sessions/${id}`, headers: { 'x-test-user': user } });
  const count = async (table: string) =>
    (await owner.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`)).rows[0]!.n;
  const newUser = async () => {
    const id = randomUUID();
    await owner.query(`INSERT INTO identity."user" (id, email, display_name) VALUES ($1, $2, '')`, [
      id,
      `${id}@example.test`,
    ]);
    await owner.query(`INSERT INTO identity.user_settings (user_id) VALUES ($1)`, [id]);
    return id;
  };

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start();
    owner = new pg.Pool({ connectionString: container.getConnectionUri() });
    await runMigrations(owner);
    const password = randomBytes(18).toString('base64url');
    await setAppRolePassword(owner, password);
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
    built = buildApp({
      config: { LOG_HASH_KEY: 'test-hash-key-0123456789', WEB_ORIGINS: [ORIGIN] },
      clock,
      newId,
      newSeed: seeds.nextUint32,
      logger,
      pool,
      auth,
      content: () => index,
    });
  });
  beforeEach(async () => {
    clock.set(T0);
    index = buildReleaseIndex({ semver: '9.9.9', contentSha256: 'x' }, rows());
    await owner.query('TRUNCATE drills.session, drills.exercise_spec');
    [A, B] = [await newUser(), await newUser()];
  });
  afterAll(async () => {
    await built?.app.close();
    await pool?.end().catch(() => {});
    await owner?.end().catch(() => {});
    await container?.stop().catch(() => {});
  });

  it('starts a first session: five new kanji with cards and exercises, stored with their specs', async () => {
    const { session, nextReviewAt } = startSessionResponseSchema.parse(await start(A));
    expect(nextReviewAt).toBeNull();
    expect(session).toMatchObject({
      mode: 'daily',
      status: 'active',
      startedAt: T0.toISOString(),
      completedAt: null,
      progress: {},
    });
    expect(session!.items.map((i) => i.itemId)).toEqual(['日', '一', '人', '年', '大']);
    const [first] = session!.items;
    expect(first).toMatchObject({ reason: 'NEW', lessonCard: { kanji: '日', keyword: 'sun' } });
    expect(first!.exercises.map((e) => e.spec.input)).toEqual(['choice', 'typed']);
    expect(first).not.toHaveProperty('traceId');

    const { rows: stored } = await owner.query('SELECT * FROM drills.session');
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      id: session!.id,
      user_id: A,
      budget_s: 600,
      planner_version: 'planner-0',
      plan: { release: '9.9.9' },
    });
    const { rows: specs } = await owner.query<{ hash: Buffer }>(
      'SELECT hash FROM drills.exercise_spec',
    );
    const expected = session!.items.flatMap((i) =>
      i.exercises.map((e) => Buffer.from(hashSpec(e.spec)).toString('hex')),
    );
    expect(specs.map((s) => s.hash.toString('hex')).sort()).toEqual(expected.sort());
    // Planning alone teaches nothing (Q2a).
    expect(await count('memory.memory_trace')).toBe(0);
    expect((await get(A, session!.id)).json()).toEqual(session);
  });

  it('takes the time from budgetMinutes, else from the goal', async () => {
    const { session } = await start(A, { budgetMinutes: 1 });
    expect(session!.items).toHaveLength(1);
    await owner.query(
      `UPDATE identity.user_settings SET daily_goal_minutes = 'clear-all-due', new_per_day_max = 8
        WHERE user_id = $1`,
      [A],
    );
    expect((await start(A)).session!.items).toHaveLength(8);
  });

  it('the same key returns the same session; another key makes another one', async () => {
    const first = await start(A, {}, 'same-key-1');
    clock.set(new Date(T0.getTime() + DAY));
    expect(await start(A, { budgetMinutes: 1 }, 'same-key-1')).toEqual(first);
    const other = await start(A, {}, 'same-key-2');
    expect(other.session!.id).not.toBe(first.session!.id);
    // The unfinished one stays (Q5a), and the key of one learner means nothing for another.
    expect((await get(A, first.session!.id)).json()).toMatchObject({ status: 'active' });
    expect((await start(B, {}, 'same-key-1')).session!.id).not.toBe(first.session!.id);
    expect(await count('drills.session')).toBe(3);
  });

  it('ten requests at once with one key make one session', async () => {
    const all = await Promise.all(Array.from({ length: 10 }, () => start(A, {}, 'double-click')));
    for (const result of all) expect(result).toEqual(all[0]);
    expect(await count('drills.session')).toBe(1);
  });

  it('expires after exactly 7 days, and then gives no items', async () => {
    const { session } = await start(A, {}, 'to-expire');
    clock.set(new Date(T0.getTime() + 7 * DAY));
    expect((await get(A, session!.id)).json()).toEqual(session);
    clock.set(new Date(T0.getTime() + 7 * DAY + 1));
    const expired = (await get(A, session!.id)).json();
    expect(expired).toMatchObject({ id: session!.id, status: 'expired', items: [] });
    expect((await start(A, {}, 'to-expire')).session).toEqual(expired);
  });

  it('with nothing to study stores nothing and says when the next review is', async () => {
    await owner.query('UPDATE identity.user_settings SET new_per_day_max = 0 WHERE user_id = $1', [
      A,
    ]);
    expect(await start(A)).toEqual({ session: null, nextReviewAt: null });
    await withUserTx(pool, { userId: A }, (tx) =>
      startTraces(
        tx,
        { clock, newId },
        { userId: A, learningDay: (from, n) => new Date(from.getTime() + n * DAY) },
        [{ itemType: 'kanji', itemId: '日', facet: 'meaning' }],
      ),
    );
    const nextReviewAt = new Date(T0.getTime() + DAY).toISOString();
    expect(await start(A)).toEqual({ session: null, nextReviewAt });
    expect(await count('drills.session')).toBe(0);

    clock.set(new Date(nextReviewAt));
    const { session } = await start(A);
    expect(session!.items.map((i) => [i.itemId, i.reason])).toEqual([['日', 'DUE']]);
  });

  it("another learner's session, or an unknown one, is 404", async () => {
    const { session } = await start(A);
    for (const id of [session!.id, randomUUID()]) {
      const res = await get(B, id);
      expect(res.statusCode).toBe(404);
      expect(res.headers['content-type']).toContain(PROBLEM_CONTENT_TYPE);
    }
    expect((await get(A, 'not-an-id')).statusCode).toBe(400);
  });

  it('refuses a missing key, a bad body, no user and no content', async () => {
    expect((await post(A, {}, null)).statusCode).toBe(400);
    expect((await post(A, { mode: 'focus' })).statusCode).toBe(400);
    expect((await post(A, { budgetMinutes: 0 })).statusCode).toBe(400);
    expect((await post(null)).statusCode).toBe(401);
    index = undefined;
    expect((await post(A)).statusCode).toBe(503);
    expect(await count('drills.session')).toBe(0);
  });

  it('the app may move progress and completion, but not rewrite a plan or delete', async () => {
    const { session } = await start(A);
    const as = (sql: string) => withUserTx(pool, { userId: A }, (tx) => tx.query(sql));
    await expect(as(`UPDATE drills.session SET plan = '{}'`)).rejects.toThrow(/permission denied/);
    await expect(as('DELETE FROM drills.session')).rejects.toThrow(/permission denied/);
    await as(`UPDATE drills.session SET progress = '{}' WHERE id = '${session!.id}'`);
    const { rows: rls } = await owner.query(
      `SELECT relrowsecurity AND relforcerowsecurity AS forced
         FROM pg_class WHERE oid = 'drills.session'::regclass`,
    );
    expect(rls).toEqual([{ forced: true }]);
  });
});
