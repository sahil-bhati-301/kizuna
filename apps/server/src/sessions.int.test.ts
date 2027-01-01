// W08-3 AC5 and AC6, W08-6, W09-2, W09-5, W10-5 and W10-2, through HTTP: Testcontainers Postgres as kizuna_app,
// Fastify inject, a stub auth service (`x-test-user`) and a clock the tests move.
import { randomBytes, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { getStudySettings } from '@kizuna/account';
import { buildReleaseIndex, type ReleaseIndex, type ReleaseRows } from '@kizuna/content';
import {
  completeSessionResponseSchema,
  itemActionResponseSchema,
  parseEvent,
  PROBLEM_CONTENT_TYPE,
  startSessionResponseSchema,
  submitAnswersResponseSchema,
  type ExerciseSpec,
} from '@kizuna/contracts';
import { completeSession, hashSpec, planSession, sessionRepo, submitAnswers } from '@kizuna/drills';
import { createFakeClock, createIdGenerator, createSeededRng, noopLogger } from '@kizuna/kernel';
import { runCommand, withUserTx, type UserTx } from '@kizuna/kernel/db';
import { getAnswerSpeeds, getSnapshot, startTraces } from '@kizuna/memory';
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
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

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

describe.skipIf(!run)('/v1/sessions', () => {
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
    // `end()` returns before the sockets close: a stopping server may still report on them.
    owner.on('error', () => {});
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
    const reply = await start(A);
    const { session, nextReviewAt } = startSessionResponseSchema.parse(reply);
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
    // W10-1: eight kanji without parts make a lesson of five and one of three.
    expect(session!.items.map((i) => i.lesson)).toEqual(
      [1, 2, 3, 4, 5].map((position) => ({ number: 1, position, size: 5 })),
    );
    expect(first!.exercises.map((e) => e.spec.input)).toEqual(['choice', 'typed']);
    // W11-1 AC5: a new item has no recall.
    for (const item of session!.items) expect(item).toHaveProperty('recall', null);
    expect(first).not.toHaveProperty('traceId');
    // W11-2: the browser says when a repeat is only practice.
    expect(first).toHaveProperty('graduated', false);
    // W09-2: five choices, then five typed.
    const order = ['x1', 'x3', 'x5', 'x7', 'x9', 'x2', 'x4', 'x6', 'x8', 'x10'];
    expect(session!.order).toEqual(order);

    const { rows: stored } = await owner.query('SELECT * FROM drills.session');
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      id: session!.id,
      user_id: A,
      budget_s: 600,
      planner_version: 'planner-10',
      plan: { release: '9.9.9', order },
    });
    // W09-1 AC6: five new kanji add 12.3594569 s each over the week. The API does not show it.
    const usual = { typed: 7, choice: 4 };
    expect((stored[0] as { plan: { workload: unknown } }).plan.workload).toEqual({
      forecastSeconds: expect.closeTo((5 * 12.3594569) / 7, 6) as number,
      limitSeconds: expect.closeTo(210, 6) as number,
      speeds: { E1: usual, E2: usual, E3: usual, E4: usual, E5: usual },
      catchUp: false,
    });
    expect(JSON.stringify(reply)).not.toContain('workload');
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

  it('planning again from the stored seed gives the stored plan (W09-2)', async () => {
    // Five are due with different recalls; three are new.
    await owner.query(
      `INSERT INTO memory.memory_trace
         (id, user_id, item_type, item_id, facet, state, stability, difficulty, last_review_at,
          due_at, reps, prior_p, learning_step, source, initial_state, scheduler_version,
          created_at, updated_at)
       SELECT gen_random_uuid(), $1, 'kanji', k, 'meaning', 'review', n, 5,
              $2::timestamptz - interval '9 days', $2::timestamptz - interval '1 day', 1, 0.5,
              'typed', 'lesson', '{}', 'test', $2::timestamptz - interval '30 days', $2
         FROM unnest($3::text[]) WITH ORDINALITY AS t(k, n)`,
      [A, T0, ['日', '一', '人', '年', '大']],
    );
    const { session } = await start(A);
    expect(session!.order).toHaveLength(11);
    const again = await withUserTx(pool, { userId: A }, async (tx) => {
      const stored = (await sessionRepo.getById(tx, session!.id))!;
      const learner = await getStudySettings(tx);
      const config = {
        ...learner,
        budgetSeconds: stored.budgetSeconds,
        dailyGoalSeconds: 600,
        speeds: await getAnswerSpeeds(tx),
      };
      const snapshot = await getSnapshot(tx, stored.startedAt, learner);
      const plan = planSession(snapshot, index!, config, stored.startedAt, stored.seed);
      return { stored, plan };
    });
    expect(JSON.parse(JSON.stringify(again.plan))).toEqual(again.stored.plan);
    expect(again.plan.order).toEqual(session!.order);
    // W11-1 AC5: the recall of each item reaches the browser as it was planned.
    const recalls = session!.items.map((i) => i.recall);
    expect(recalls).toEqual(again.plan.items.map((i) => i.recall));
    const ofDue = recalls.slice(0, 5) as number[];
    expect(new Set(ofDue).size).toBe(5);
    for (const recall of ofDue) {
      expect(recall).toBeGreaterThan(0);
      expect(recall).toBeLessThan(1);
    }
    expect(recalls.slice(5)).toEqual([null, null, null]);
    expect(session!.items.map((i) => i.graduated)).toEqual([
      ...Array<boolean>(5).fill(true),
      ...Array<boolean>(3).fill(false),
    ]);

    // A session stored before W11-1 has none, and still loads.
    await owner.query(
      `UPDATE drills.session
          SET planner_version = 'planner-9',
              plan = jsonb_set(plan, '{items}',
                (SELECT jsonb_agg(i - 'recall') FROM jsonb_array_elements(plan->'items') AS i))
        WHERE id = $1`,
      [session!.id],
    );
    const old = await get(A, session!.id);
    expect(old.statusCode, old.body).toBe(200);
    for (const item of old.json<{ items: object[] }>().items)
      expect(item).not.toHaveProperty('recall');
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

  it('plans by the goal, the retention and the speed of the learner (W09-1)', async () => {
    // 120 more kanji, so that the release holds what the learner knows.
    const base = rows();
    const more = Array.from({ length: 120 }, (_, i) => String.fromCodePoint(0x5000 + i));
    index = buildReleaseIndex(
      { semver: '9.9.9', contentSha256: 'x' },
      {
        ...base,
        kanji: [
          ...base.kanji,
          ...more.map((literal, i) => ({
            ...base.kanji[0]!,
            literal,
            codepoint: literal.codePointAt(0)!,
            freqRank: 100 + i,
            meanings: [{ lang: 'en', text: `meaning ${i}` }],
          })),
        ],
      },
    );
    await owner.query(
      `UPDATE identity.user_settings SET daily_goal_minutes = '5' WHERE user_id = ANY($1)`,
      [[A, B]],
    );
    // S of one day, reviewed now: due tomorrow. 83 reviews of 8.555547 s and two new kanji make
    // 734.8 of the 735 s that a goal of five minutes allows in a week; a third does not fit.
    await owner.query(
      `INSERT INTO memory.memory_trace
         (id, user_id, item_type, item_id, facet, state, stability, difficulty, last_review_at,
          due_at, reps, prior_p, learning_step, source, initial_state, scheduler_version,
          created_at, updated_at)
       SELECT gen_random_uuid(), $1, 'kanji', k, 'meaning', 'review', 1, 5, $2, $2, 1, 0.5,
              'typed', 'lesson', '{}', 'test', $2::timestamptz - interval '30 days', $2
         FROM unnest($3::text[]) AS k`,
      [A, T0, more.slice(0, 83)],
    );
    const newItems = async (user: string) =>
      (await start(user)).session!.items.filter((i) => i.reason === 'NEW').length;
    expect(await newItems(A)).toBe(2);
    expect(await newItems(B)).toBe(5);

    // Twenty typed answers of 14 s: from now on B's reviews count for 14 s each.
    await owner.query(
      `INSERT INTO memory.review_event
         (id, received_at, user_id, trace_id, session_id, occurred_at, exercise_type, mode,
          exercise_spec_hash, correct, grade, latency_ms, counts_for_scheduling,
          engine_version_set_id, idempotency_key)
       SELECT gen_random_uuid(), $2, $1, gen_random_uuid(), gen_random_uuid(),
              $2::timestamptz - i * interval '1 minute', 'E1', 'typed', '\\x01', true, 'good',
              14000, true, gen_random_uuid(), i::text
         FROM generate_series(1, 20) AS i`,
      [B, T0],
    );
    await owner.query(
      'UPDATE identity.user_settings SET desired_retention = 0.8 WHERE user_id = $1',
      [B],
    );
    // This session's time is not the goal.
    const { session } = await start(B, { budgetMinutes: 1 });
    expect(session!.items).toHaveLength(1);
    const { rows: stored } = await owner.query<{ workload: object }>(
      `SELECT plan->'workload' AS workload FROM drills.session WHERE id = $1`,
      [session!.id],
    );
    // f = 8 days, so one new kanji adds 0.3 × L(1) = 0.3 × 18.2 × (1 − 0.3⁶) / 0.7 s.
    expect(stored[0]!.workload).toMatchObject({
      forecastSeconds: expect.closeTo(7.7943138 / 7, 6) as number,
      limitSeconds: expect.closeTo(105, 6) as number,
      speeds: { E1: { typed: 14, choice: 4 } },
    });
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
    expect(expired).toMatchObject({ id: session!.id, status: 'expired', items: [], order: [] });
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

  describe('answers and completion (W08-6)', () => {
    type Session = NonNullable<Result['session']>;
    type Exercise = Session['items'][number]['exercises'][number];
    type Sent = Record<string, unknown> & { idempotencyKey: string; exerciseId: string };

    const at = (ms: number) => new Date(T0.getTime() + ms);
    const rightResponse = ({ key }: ExerciseSpec) =>
      key.kind === 'choice'
        ? { kind: 'choice', optionId: key.correctOptionId }
        : { kind: 'text', text: key.accept[0] };
    const answer = (exercise: Exercise, over: Record<string, unknown> = {}): Sent => ({
      idempotencyKey: randomUUID(),
      exerciseId: exercise.id,
      occurredAt: clock.now().toISOString(),
      response: rightResponse(exercise.spec),
      attempt: 1,
      hints: 0,
      latencyMs: 1500,
      ...over,
    });
    const WRONG = { response: { kind: 'text', text: 'nonsense' } };
    const send = (user: string | null, id: string, answers: unknown) =>
      built.app.inject({
        method: 'POST',
        url: `/v1/sessions/${id}/answers`,
        headers: { origin: ORIGIN, ...(user && { 'x-test-user': user }) },
        payload: { answers },
      });
    const submit = async (user: string, id: string, answers: readonly Sent[]) => {
      const res = await send(user, id, answers);
      expect(res.statusCode, res.body).toBe(200);
      return submitAnswersResponseSchema.parse(res.json()).answers;
    };
    const finish = (user: string | null, id: string) =>
      built.app.inject({
        method: 'POST',
        url: `/v1/sessions/${id}/complete`,
        headers: { origin: ORIGIN, ...(user && { 'x-test-user': user }) },
      });
    const complete = async (user: string, id: string) => {
      const res = await finish(user, id);
      expect(res.statusCode, res.body).toBe(200);
      return completeSessionResponseSchema.parse(res.json());
    };
    const startOne = async (user: string, body: object = {}) => (await start(user, body)).session!;
    /** Everything an answer or a completion can write for one learner. */
    const stateOf = async (user: string) => {
      const q = async (sql: string) => (await owner.query(sql, [user])).rows;
      return {
        sessions: await q(
          'SELECT id, status, progress, summary FROM drills.session WHERE user_id = $1 ORDER BY id',
        ),
        traces: await q('SELECT * FROM memory.memory_trace WHERE user_id = $1 ORDER BY id'),
        reviews: await q('SELECT * FROM memory.review_event WHERE user_id = $1 ORDER BY id'),
        keys: await q('SELECT * FROM memory.review_idempotency WHERE user_id = $1 ORDER BY 1, 2'),
        exposures: await q('SELECT * FROM memory.exposure_event WHERE user_id = $1 ORDER BY id'),
        events: await outbox(user),
      };
    };
    /** The learner's events, as the outbox delivers them. */
    const outbox = async (user: string) => {
      const { rows: stored } = await owner.query<{ payload: object }>(
        `SELECT payload FROM kernel.outbox WHERE payload->'payload'->>'userId' = $1 ORDER BY id`,
        [user],
      );
      return stored.map((row) => parseEvent({ ...row.payload, schemaVersion: 1 }));
    };

    it('a new kanji: choice right, typed right, graduated, back when it is due', async () => {
      const session = await startOne(A, { budgetMinutes: 1 });
      const [choice, typed] = session.items[0]!.exercises;
      const [first] = await submit(A, session.id, [answer(choice!)]);
      expect(first).toMatchObject({
        status: 'recorded',
        correct: true,
        accepted: ['sun'],
        stage: 'learning',
      });
      clock.set(at(60_000));
      const [second] = await submit(A, session.id, [answer(typed!)]);
      if (second?.status !== 'recorded') throw new Error('not recorded');
      expect(second).toMatchObject({ correct: true, stage: 'young' });
      const { reviews } = await stateOf(A);
      expect(reviews.map((r) => [r.mode, r.grade, r.counts_for_scheduling])).toEqual([
        ['mc', 'good', false],
        ['typed', 'good', true],
      ]);
      expect(reviews.map((r) => (r.exercise_spec_hash as Buffer).toString('hex'))).toEqual(
        [choice!, typed!].map((e) => Buffer.from(hashSpec(e.spec)).toString('hex')),
      );

      const { summary } = await complete(A, session.id);
      expect(summary).toEqual({
        answers: 2,
        exercisesAnswered: 2,
        firstTryCorrect: 2,
        kanjiStarted: 1,
        kanjiSkipped: 0,
        wordsStarted: 0,
        kanjiGraduated: 1,
        items: [{ itemType: 'kanji', itemId: '日', facet: 'meaning', reviewAt: second.reviewAt }],
      });
      // Not due in a session planned at once; due in one planned at its date.
      expect((await startOne(A)).items.map((i) => i.itemId)).not.toContain('日');
      clock.set(new Date(second.reviewAt));
      expect((await startOne(A)).items[0]).toMatchObject({ itemId: '日', reason: 'DUE' });
      expect((await startOne(A)).items[0]).not.toHaveProperty('lesson');
    });

    it('a new kanji missed once: right the second time it graduates, and comes back the next learning day (W09-1 Q2)', async () => {
      const session = await startOne(A, { budgetMinutes: 1 });
      const [choice, typed] = session.items[0]!.exercises;
      await submit(A, session.id, [answer(choice!)]);
      clock.set(at(60_000));
      const [miss] = await submit(A, session.id, [answer(typed!, WRONG)]);
      expect(miss).toMatchObject({ correct: false, accepted: ['sun'], stage: 'learning' });
      clock.set(at(120_000));
      const [again] = await submit(A, session.id, [answer(typed!)]);
      if (again?.status !== 'recorded') throw new Error('not recorded');
      expect(again.correct).toBe(true);
      // Recall falls to 90% this evening; the learning day begins at 04:00.
      const nextDay = '2027-01-01T04:00:00.000Z';
      expect(again.reviewAt).toBe(nextDay);
      const { summary } = await complete(A, session.id);
      expect(summary).toMatchObject({
        answers: 3,
        exercisesAnswered: 2,
        firstTryCorrect: 1,
        kanjiGraduated: 1,
        items: [{ itemId: '日', reviewAt: nextDay }],
      });
      for (const time of ['2026-12-31T20:00:00Z', '2027-01-01T03:59:59.999Z']) {
        clock.set(new Date(time));
        expect((await startOne(A)).items.map((i) => i.itemId)).not.toContain('日');
      }
      clock.set(new Date(nextDay));
      expect((await startOne(A)).items[0]).toMatchObject({ itemId: '日', reason: 'DUE' });
    });

    describe('a missed question that comes back (W09-5)', () => {
      const REPEAT = { repeat: true };
      /** A new session on 日 when it is due again: graduated in the first one, or missed there. */
      const dueAgain = async (user: string, first: 'graduated' | 'missed') => {
        clock.set(T0);
        const { id, items } = await startOne(user, { budgetMinutes: 1 });
        const [choice, typed] = items[0]!.exercises;
        await submit(user, id, [answer(choice!)]);
        clock.set(at(60_000));
        const answers = [answer(typed!, first === 'missed' ? WRONG : {})];
        // Of a new kanji the repeat counts, right or wrong.
        if (first === 'missed') answers.push(answer(typed!, { ...WRONG, ...REPEAT }));
        const last = (await submit(user, id, answers)).at(-1)!;
        if (last.status !== 'recorded') throw new Error('not recorded');
        const dueAt = new Date(last.reviewAt);
        clock.set(dueAt);
        const session = await startOne(user, { budgetMinutes: 1 });
        expect(session.items[0]).toMatchObject({ itemId: '日', reason: 'DUE' });
        const { rows: plans } = await owner.query<{ graduated: unknown }>(
          `SELECT plan #> '{items,0,graduated}' AS graduated FROM drills.session WHERE id = $1`,
          [session.id],
        );
        expect(plans[0]!.graduated).toBe(first === 'graduated');
        const exercise = session.items[0]!.exercises[0]!;
        const after = (ms: number) => ({
          occurredAt: new Date(dueAt.getTime() + ms).toISOString(),
        });
        const setTime = (ms: number) => clock.set(new Date(dueAt.getTime() + ms));
        return { session, exercise, after, setTime };
      };
      /** The trace of 日 without what every answer moves: the evidence and the time of saving. */
      const traceOf = async (user: string) => {
        const trace = (await stateOf(user)).traces[0]!;
        for (const name of ['n_eff', 'n_eff_at', 'updated_at']) {
          expect(trace).toHaveProperty(name);
          delete trace[name];
        }
        return trace;
      };
      const countsOf = async (user: string) =>
        (await stateOf(user)).reviews
          .filter((r) => r.mode === 'typed')
          .map((r) => r.counts_for_scheduling as boolean);

      it.each([
        ['wrong', WRONG, false],
        ['right', {}, true],
      ])('the %s repeat of a graduated kanji is practice', async (_name, response, correct) => {
        const { session, exercise, setTime } = await dueAgain(A, 'graduated');
        const [miss] = await submit(A, session.id, [answer(exercise, WRONG)]);
        const [before, events] = [await traceOf(A), (await outbox(A)).length];
        expect(before).toMatchObject({ reps: 2 });
        setTime(120_000);
        const [repeat] = await submit(A, session.id, [
          answer(exercise, { ...response, ...REPEAT }),
        ]);
        if (miss?.status !== 'recorded') throw new Error('not recorded');
        const { stage, reviewAt } = miss;
        expect(repeat).toMatchObject({ status: 'recorded', correct, stage, reviewAt });
        expect(await traceOf(A)).toEqual(before);
        expect(await countsOf(A)).toEqual([true, true, false]);
        expect((await outbox(A)).slice(events)).toMatchObject([
          { type: 'ReviewRecorded', payload: { correct, countsForScheduling: false } },
        ]);
        const { summary } = await complete(A, session.id);
        expect(summary).toMatchObject({ answers: 2, firstTryCorrect: 0, kanjiGraduated: 0 });
      });

      it('the repeat of a kanji in Learning counts and graduates it', async () => {
        const { session, exercise, setTime } = await dueAgain(A, 'missed');
        await submit(A, session.id, [answer(exercise, WRONG)]);
        expect(await traceOf(A)).toMatchObject({ state: 'learning', reps: 3 });
        setTime(120_000);
        await submit(A, session.id, [answer(exercise, REPEAT)]);
        expect(await traceOf(A)).toMatchObject({ state: 'review', reps: 4 });
        expect(await countsOf(A)).toEqual([true, true, true, true]);
        const { summary } = await complete(A, session.id);
        expect(summary).toMatchObject({ firstTryCorrect: 0, kanjiGraduated: 1 });
      });

      it('late, reversed or from two devices at once: the same trace and progress', async () => {
        type Send = (batches: readonly (readonly Sent[])[]) => Promise<unknown>;
        const outcome = async (
          deliver: (send: Send, miss: Sent, repeat: Sent) => Promise<void>,
        ) => {
          const user = await newUser();
          const { session, exercise, after, setTime } = await dueAgain(user, 'graduated');
          setTime(DAY);
          await deliver(
            (batches) => Promise.all(batches.map((batch) => submit(user, session.id, batch))),
            answer(exercise, { ...WRONG, ...after(0) }),
            answer(exercise, { ...WRONG, ...REPEAT, ...after(120_000) }),
          );
          const trace = { ...(await traceOf(user)), id: null, user_id: null };
          const { progress } = (await get(user, session.id)).json<Session>();
          return { trace, progress, counts: (await countsOf(user)).sort() };
        };
        const expected = await outcome(async (send, miss, repeat) => {
          await send([[miss]]);
          await send([[repeat]]);
        });
        expect(expected).toMatchObject({ trace: { reps: 2 }, counts: [false, true, true] });
        for (const deliver of [
          async (send: Send, miss: Sent, repeat: Sent) => {
            await send([[repeat]]);
            await send([[miss]]);
            await send([[repeat, miss]]);
          },
          async (send: Send, miss: Sent, repeat: Sent) => void (await send([[repeat, miss]])),
          async (send: Send, miss: Sent, repeat: Sent) => void (await send([[miss], [repeat]])),
        ])
          expect(await outcome(deliver)).toEqual(expected);
      });

      it('a repeat without its first answer is saved, and the next session asks again', async () => {
        const { session, exercise } = await dueAgain(A, 'graduated');
        const before = await traceOf(A);
        expect(await submit(A, session.id, [answer(exercise, REPEAT)])).toMatchObject([
          { status: 'recorded', correct: true },
        ]);
        expect(await traceOf(A)).toEqual(before);
        expect(await countsOf(A)).toEqual([true, false]);
        expect((await complete(A, session.id)).summary).toMatchObject({ firstTryCorrect: 1 });
        expect((await startOne(A)).items[0]).toMatchObject({ itemId: '日', reason: 'DUE' });
      });

      it('in a session planned by planner-1 every typed answer still counts', async () => {
        const { session, exercise, setTime } = await dueAgain(A, 'graduated');
        await owner.query(
          `UPDATE drills.session
              SET planner_version = 'planner-1', plan = plan #- '{items,0,graduated}'
            WHERE id = $1`,
          [session.id],
        );
        await submit(A, session.id, [answer(exercise, WRONG)]);
        setTime(120_000);
        await submit(A, session.id, [answer(exercise, { ...WRONG, ...REPEAT })]);
        expect(await countsOf(A)).toEqual([true, true, true]);
        expect(await traceOf(A)).toMatchObject({ reps: 3 });
      });
    });

    describe('a second try after another real reading (W11-1 AC 2 and 3)', () => {
      const spec: ExerciseSpec = {
        version: 1,
        type: 'E4',
        input: 'typed',
        prompt: { text: '明日', gloss: 'tomorrow' },
        key: { kind: 'reading', accept: ['あした'], altValid: ['みょうにち'] },
      };
      const word = { itemType: 'word', itemId: '1584660', facet: 'context' } as const;
      type From = 'new' | 'learning' | 'graduated';

      const store = async (user: string, from: From, traceId: string | null, startedAt: Date) => {
        const id = newId();
        await withUserTx(pool, { userId: user }, (tx) =>
          sessionRepo.insertNew(tx, {
            id,
            idempotencyKey: `by-hand-${id}`,
            mode: 'daily',
            budgetSeconds: 60,
            plan: {
              release: '9.9.9',
              items: [
                {
                  ...word,
                  reason: from === 'new' ? 'CONTEXT_UNLOCK' : 'DUE',
                  traceId,
                  graduated: from === 'graduated',
                  lessonCard: null,
                  exercises: [{ id: 'x1', spec }],
                },
              ],
              order: ['x1'],
            },
            seed: 1,
            plannerVersion: 'planner-10',
            startedAt,
          }),
        );
        return id;
      };
      /**
       * A session at T0 on 明日 alone, by a plan made by hand. Unless it is new, the word started
       * ten days before, and has graduated if it was answered right then.
       */
      const planned = async (user: string, from: From) => {
        let traceId: string | null = null;
        if (from !== 'new') {
          const before = at(-10 * DAY);
          clock.set(before);
          const learner = { userId: user, learningDay: (_: Date, n: number) => at((n - 10) * DAY) };
          const { created } = await withUserTx(pool, { userId: user }, (tx) =>
            startTraces(tx, { clock, newId }, learner, [word]),
          );
          traceId = created[0]!.id;
          if (from === 'graduated') {
            const earlier = await store(user, 'learning', traceId, before);
            await submit(user, earlier, [answer({ id: 'x1', spec })]);
          }
        }
        clock.set(T0);
        return store(user, from, traceId, T0);
      };
      const typed = (text: string, second: number, attempt: number) =>
        answer(
          { id: 'x1', spec },
          {
            occurredAt: at(second * 1000).toISOString(),
            response: { kind: 'text', text },
            attempt,
            repeat: false,
          },
        );
      /** What the schedule of the one trace is made of: no evidence, no names, no save time. */
      const scheduleOf = async (user: string) => {
        const { traces } = await stateOf(user);
        expect(traces).toHaveLength(1);
        const trace = { ...traces[0]! };
        for (const name of ['id', 'user_id', 'n_eff', 'n_eff_at', 'updated_at']) {
          expect(trace).toHaveProperty(name);
          delete trace[name];
        }
        const snapshot = await withUserTx(pool, { userId: user }, async (tx) =>
          getSnapshot(tx, clock.now(), await getStudySettings(tx)),
        );
        const { stage, state, step, reviewAt, missedDays, stability } = snapshot.traces[0]!;
        return { trace, snapshot: { stage, state, step, reviewAt, missedDays, stability } };
      };
      const first = () => typed('myounichi', 10, 1);

      type Deliver = (
        send: (...batch: Sent[]) => Promise<unknown>,
        one: Sent,
        two: Sent,
      ) => Promise<unknown>;
      const WAYS: Record<string, Deliver> = {
        'one batch': (send, one, two) => send(one, two),
        'one batch, turned round': (send, one, two) => send(two, one),
        'two batches': async (send, one, two) => {
          await send(one);
          await send(two);
        },
        'two batches, turned round': async (send, one, two) => {
          await send(two);
          await send(one);
        },
        'two at once': (send, one, two) => Promise.all([send(one), send(two)]),
      };

      it.each(['new', 'learning', 'graduated'] as const)(
        '%s: the second answer changes nothing of the schedule, in any order of arrival',
        async (from) => {
          const alone = await newUser();
          const id = await planned(alone, from);
          clock.set(at(HOUR));
          expect(await submit(alone, id, [first()])).toMatchObject([
            { status: 'recorded', correct: false, accepted: ['あした'] },
          ]);
          const expected = await scheduleOf(alone);
          // The one miss did count.
          expect(expected.trace).toMatchObject({ reps: from === 'graduated' ? 2 : 1 });

          for (const [way, deliver] of Object.entries(WAYS))
            for (const [text, correct] of [
              ['ashita', true],
              ['nonsense', false],
            ] as const) {
              const user = await newUser();
              const session = await planned(user, from);
              clock.set(at(HOUR));
              await deliver(
                (...batch) => submit(user, session, batch),
                first(),
                typed(text, 15, 2),
              );
              const name = `${way}, then ${text}`;
              expect(await scheduleOf(user), name).toEqual(expected);

              const { reviews, sessions } = await stateOf(user);
              const saved = reviews
                .filter((r) => r.session_id === session)
                .map((r) => ({
                  raw: r.response_raw as string,
                  row: [r.correct, r.grade, r.counts_for_scheduling, r.error_classes],
                }))
                .sort((a, b) => (a.raw === 'myounichi' ? -1 : b.raw === 'myounichi' ? 1 : 0));
              expect(saved, name).toEqual([
                { raw: 'myounichi', row: [false, 'again', true, ['R_ALT_VALID']] },
                { raw: text, row: [correct, 'again', false, []] },
              ]);
              expect(sessions.find((row) => row.id === session)!.progress, name).toMatchObject({
                x1: { answers: 2, firstTryCorrect: false, correct, graduated: false },
              });
              expect((await complete(user, session)).summary, name).toMatchObject({
                answers: 2,
                exercisesAnswered: 1,
                firstTryCorrect: 0,
              });
            }
        },
        60_000,
      );

      it('a new word still leaves Learning when its question comes back and is right', async () => {
        const id = await planned(A, 'new');
        clock.set(at(HOUR));
        await submit(A, id, [first(), typed('ashita', 15, 2)]);
        expect((await scheduleOf(A)).trace).toMatchObject({ state: 'learning', reps: 1 });
        const back = { ...typed('ashita', 120, 1), repeat: true };
        expect(await submit(A, id, [back])).toMatchObject([{ status: 'recorded', correct: true }]);
        expect((await scheduleOf(A)).trace).toMatchObject({ state: 'review', reps: 2 });
        expect((await complete(A, id)).summary).toMatchObject({
          ...{ answers: 3, exercisesAnswered: 1, firstTryCorrect: 0 },
        });
      });
    });

    describe('an item missed on three days in a row is taught again (W10-5)', () => {
      const itemOf = (session: Session) => session.items.find((i) => i.itemId === '日')!;
      const typedOf = (session: Session) =>
        itemOf(session).exercises.find((e) => e.spec.input === 'typed')!;
      const lessons = async (user: string) =>
        (
          await owner.query<{ item_id: string; session_id: string; occurred_at: Date }>(
            `SELECT item_id, session_id, occurred_at FROM memory.exposure_event
              WHERE user_id = $1 AND kind = 'lesson' ORDER BY occurred_at, id`,
            [user],
          )
        ).rows;
      const later = (ms: number) => clock.set(new Date(clock.now().getTime() + ms));
      /** One wrong typed answer about 日, then on to the time it is due again. */
      const miss = async (user: string, session: Session) => {
        later(1000);
        const sent = answer(typedOf(session), WRONG);
        const [reply] = await submit(user, session.id, [sent]);
        if (reply?.status !== 'recorded') throw new Error('not recorded');
        const { stage, reviewAt } = reply;
        clock.set(new Date(reviewAt));
        return { sent, stage };
      };
      /** 日 missed on its first day and the next two, or on three days after it had graduated. */
      const missedThreeDays = async (user: string, from: 'new' | 'graduated') => {
        const first = await startOne(user, { budgetMinutes: 1 });
        await owner.query(
          'UPDATE identity.user_settings SET new_per_day_max = 0 WHERE user_id = $1',
          [user],
        );
        await submit(user, first.id, [answer(first.items[0]!.exercises[0]!)]);
        if (from === 'graduated') {
          later(1000);
          const [right] = await submit(user, first.id, [answer(typedOf(first))]);
          if (right?.status !== 'recorded') throw new Error('not recorded');
          clock.set(new Date(right.reviewAt));
        }
        const missed = from === 'new' ? [await miss(user, first)] : [];
        while (missed.length < 3) {
          const session = await startOne(user);
          expect(itemOf(session)).toMatchObject({ reason: 'DUE', lessonCard: null });
          expect(itemOf(session).exercises.map((e) => e.spec.input)).toEqual(['typed']);
          missed.push(await miss(user, session));
        }
        return { first, missed };
      };

      it.each(['new', 'graduated'] as const)(
        '%s: the card, the choice and the typed question, and the card is saved once',
        async (from) => {
          const { first, missed } = await missedThreeDays(A, from);
          const session = await startOne(A);
          expect(session.items).toHaveLength(1);
          expect(itemOf(session)).toMatchObject({
            reason: 'RETEACH',
            lessonCard: { kanji: '日', keyword: 'sun' },
          });
          const [choice, typed] = itemOf(session).exercises;
          expect([choice!.spec.input, typed!.spec.input]).toEqual(['choice', 'typed']);
          expect(session.order).toEqual([choice!.id, typed!.id]);
          expect((await get(A, session.id)).json()).toEqual(session);

          // Planned, refused, or saved before: no card was seen.
          const [started] = await lessons(A);
          expect(started).toMatchObject({ item_id: '日', session_id: first.id });
          later(60_000);
          expect(
            await submit(A, session.id, [
              { ...answer(choice!), exerciseId: 'x999' },
              answer(typed!, { idempotencyKey: missed[0]!.sent.idempotencyKey }),
            ]),
          ).toMatchObject([
            { status: 'rejected', reason: 'unknown_exercise' },
            { status: 'duplicate', correct: false },
          ]);
          expect(await lessons(A)).toEqual([started]);

          // The first answer saves the card, at the start of the session; the choice does not count.
          const { traces: before } = await stateOf(A);
          const right = answer(choice!);
          expect(await submit(A, session.id, [right])).toMatchObject([
            { status: 'recorded', correct: true },
          ]);
          const both = await lessons(A);
          expect(both).toEqual([
            started,
            { item_id: '日', session_id: session.id, occurred_at: new Date(session.startedAt) },
          ]);
          const { traces: chosen } = await stateOf(A);
          const schedule = ({ state, stability, difficulty, due_at, reps }: pg.QueryResultRow) =>
            [state, stability, difficulty, due_at, reps] as unknown[];
          expect(schedule(chosen[0]!)).toEqual(schedule(before[0]!));

          expect(await submit(A, session.id, [right])).toMatchObject([{ status: 'duplicate' }]);
          // The first typed answer schedules as ever; a repeat is practice only once graduated.
          later(60_000);
          await submit(A, session.id, [answer(typed!, WRONG)]);
          const { traces: after } = await stateOf(A);
          expect(after[0]!.reps).toBe((before[0]!.reps as number) + 1);
          later(60_000);
          await submit(A, session.id, [answer(typed!, { ...WRONG, repeat: true })]);
          const { reviews, traces: repeated } = await stateOf(A);
          const ofSession = reviews
            .filter((r) => r.session_id === session.id)
            .sort((a, b) => (a.occurred_at as Date).getTime() - (b.occurred_at as Date).getTime());
          expect(ofSession.map((r) => [r.mode, r.counts_for_scheduling])).toEqual([
            ['mc', false],
            ['typed', true],
            ['typed', from === 'new'],
          ]);
          expect(repeated[0]!.reps).toBe((after[0]!.reps as number) + (from === 'new' ? 1 : 0));
          expect(await lessons(A)).toEqual(both);
        },
      );

      it('the card starts the count again: it comes back after three more missed days', async () => {
        await missedThreeDays(A, 'graduated');
        const reasons: string[] = [];
        for (let n = 0; n < 7; n++) {
          const session = await startOne(A);
          reasons.push(itemOf(session).reason);
          await miss(A, session);
        }
        // The typed answer after the card is the first of the next three.
        expect(reasons).toEqual(['RETEACH', 'DUE', 'DUE', 'RETEACH', 'DUE', 'DUE', 'RETEACH']);
        expect(await lessons(A)).toHaveLength(4);
      });

      it('a card that was planned but not answered comes again the next time', async () => {
        await missedThreeDays(A, 'new');
        const unanswered = await startOne(A);
        expect(itemOf(unanswered).reason).toBe('RETEACH');
        later(DAY);
        expect(itemOf(await startOne(A)).reason).toBe('RETEACH');
        expect(await lessons(A)).toHaveLength(1);
      });

      it('a late answer from before the misses changes nothing, one from between them does', async () => {
        const { first } = await missedThreeDays(A, 'graduated');
        const { reviews } = await stateOf(A);
        const missedAt = reviews
          .filter((r) => r.mode === 'typed' && r.grade === 'again')
          .map((r) => (r.occurred_at as Date).getTime())
          .sort((a, b) => a - b);
        const late = (ms: number) =>
          submit(A, first.id, [answer(typedOf(first), { occurredAt: new Date(ms).toISOString() })]);
        await late(missedAt[0]! - DAY);
        later(DAY);
        expect(itemOf(await startOne(A)).reason).toBe('RETEACH');
        // Right just before the second miss, so that day was not missed after all.
        await late(missedAt[1]! - 1000);
        later(20 * DAY);
        expect(itemOf(await startOne(A)).reason).not.toBe('RETEACH');
      });

      describe('a word with two questions, in a plan made by hand', () => {
        const SPEC: ExerciseSpec = {
          version: 1,
          type: 'E5',
          input: 'typed',
          prompt: { text: '生物', reading: 'せいぶつ' },
          key: { kind: 'meaning', accept: ['living thing'] },
        };
        const wordCard = {
          text: '生物',
          reading: 'せいぶつ',
          meanings: ['living thing'],
          kanji: [],
        };
        const facets = ['context', 'word_meaning'] as const;
        const ofWord = facets.map((facet) => ({
          itemType: 'word' as const,
          itemId: '1379430',
          facet,
        }));
        const ofKanji = { itemType: 'kanji', itemId: '日', facet: 'meaning' } as const;
        /** x1 and x2 are taught again, with one card; x3 is an ordinary review. */
        const planned = async (user: string) => {
          clock.set(T0);
          const id = newId();
          await withUserTx(pool, { userId: user }, async (tx) => {
            const learner = { userId: user, learningDay: (_: Date, n: number) => at(n * DAY) };
            const items = [...ofWord, ofKanji];
            const { created, existing } = await startTraces(tx, { clock, newId }, learner, items);
            const traceIds = [...created, ...existing].map((t) => t.id);
            await sessionRepo.insertNew(tx, {
              id,
              idempotencyKey: `by-hand-${id}`,
              mode: 'daily',
              budgetSeconds: 60,
              plan: {
                release: '9.9.9',
                items: items.map((item, i) => ({
                  ...item,
                  reason: item.itemType === 'word' ? ('RETEACH' as const) : ('DUE' as const),
                  traceId: traceIds[i]!,
                  graduated: true,
                  lessonCard: null,
                  ...(i === 0 && { wordCard }),
                  exercises: [{ id: `x${i + 1}`, spec: SPEC }],
                })),
              },
              seed: 1,
              plannerVersion: 'planner-6',
              startedAt: at(HOUR),
            });
          });
          clock.set(at(2 * HOUR));
          return id;
        };
        const to = (exerciseId: string, over: Record<string, unknown> = {}) =>
          answer({ id: exerciseId, spec: SPEC }, over);
        /** The cards saved in a session. */
        const cardsIn = async (user: string, id: string) =>
          (await lessons(user)).filter((l) => l.session_id === id);

        it('saves one card for both, and none for an ordinary review or a refused answer', async () => {
          const id = await planned(A);
          const ordinary = to('x3');
          await submit(A, id, [ordinary]);
          const { idempotencyKey } = ordinary;
          expect(await submit(A, id, [to('x1', { idempotencyKey })])).toMatchObject([
            { status: 'rejected', reason: 'key_reused' },
          ]);
          expect(await cardsIn(A, id)).toEqual([]);
          const card = [{ item_id: '1379430', session_id: id, occurred_at: at(HOUR) }];
          // The item without the card is answered first.
          await submit(A, id, [to('x2')]);
          expect(await cardsIn(A, id)).toEqual(card);
          await submit(A, id, [to('x1'), to('x2', { repeat: true })]);
          expect(await cardsIn(A, id)).toEqual(card);
          // Another session, another card.
          const next = await planned(A);
          await submit(A, next, [to('x1'), to('x2')]);
          expect(await cardsIn(A, next)).toHaveLength(1);
          expect(await cardsIn(A, id)).toEqual(card);
        });

        it('two devices at once save one card', async () => {
          const id = await planned(A);
          await Promise.all(
            [['x1'], ['x2'], ['x2', 'x1']].map((ids) =>
              submit(
                A,
                id,
                ids.map((exerciseId) => to(exerciseId)),
              ),
            ),
          );
          expect(await cardsIn(A, id)).toHaveLength(1);
        });
      });
    });

    it('a word unlocks, shows its card, starts both its traces, and is asked when due (W10-2)', async () => {
      // 日本 is written with 日 and 本. The others give the wrong choices; their kanji are not known.
      const WORDS = [
        ['日本', 'にほん', 'Japan'],
        ['一年', 'いちねん', 'one year'],
        ['大人', 'おとな', 'adult'],
        ['十人', 'じゅうにん', 'ten people'],
        ['二年', 'にねん', 'two years'],
      ] as const;
      const reading = (id: string) => {
        const [kanjiLiteral, kind, kana] = id.split(':') as [string, string, string];
        return {
          ...{ id, kanjiLiteral, kind, kana, okurigana: null, usageWeight: 1 },
          ...{ isJoyo: true, isCore: true, isPrimaryOfKind: true },
        };
      };
      const ID = '1001';
      index = buildReleaseIndex(
        { semver: '9.9.9', contentSha256: 'x' },
        {
          ...rows(),
          reading: ['日:on:に', '本:on:ほん', '年:on:ねん', '人:on:にん'].map(reading),
          word: WORDS.map(([headword, kana, text], i) => ({
            ...{ entSeq: 1001 + i, headword, kana, altForms: [], freqRank: i + 1 },
            ...{ senses: [{ glosses: [{ lang: 'eng', text }] }], isCommon: true, jlptApprox: null },
          })),
          wordKanji: WORDS.flatMap(([headword], i) =>
            [...headword].map((kanjiLiteral, position) => ({
              ...{ wordEntSeq: 1001 + i, position, kanjiLiteral, surfaceKana: null },
              ...{ phenomenon: 'regular' },
              readingId:
                { 日: '日:on:に', 本: '本:on:ほん', 年: '年:on:ねん' }[kanjiLiteral] ?? null,
            })),
          ),
        },
      );
      const words = ({ items }: Session) => items.filter((i) => i.itemType === 'word');
      const named = (session: Session) =>
        words(session).map((i) => `${i.itemId} ${i.facet} ${i.reason}`);

      // Two kanji, not due for a long time: S of 日 is 3 days, of 本 just below.
      await owner.query(
        `INSERT INTO memory.memory_trace
           (id, user_id, item_type, item_id, facet, state, stability, difficulty, last_review_at,
            due_at, reps, prior_p, learning_step, source, initial_state, scheduler_version,
            created_at, updated_at)
         SELECT gen_random_uuid(), $1, 'kanji', k, 'meaning', 'review', s, 5, $2, $2, 1, 0.5,
                'typed', 'lesson', '{}', 'test', $2::timestamptz - interval '30 days', $2
           FROM unnest($3::text[], $4::float8[]) AS t(k, s)`,
        [A, T0, ['日', '本'], [3, 2.99]],
      );
      expect(named(await startOne(A))).toEqual([]);
      await owner.query(
        `UPDATE memory.memory_trace SET stability = 3 WHERE user_id = $1 AND item_id = '本'`,
        [A],
      );

      // The two kanji were the last to start, so it is the word's turn, and then a kanji's.
      const session = await startOne(A);
      expect(session.items.map((i) => i.itemId)).toEqual([ID, ID, '一', '人', '年', '大', '十']);
      expect(named(session)).toEqual([
        `${ID} context CONTEXT_UNLOCK`,
        `${ID} word_meaning CONTEXT_UNLOCK`,
      ]);
      const cards = words(session).filter((i) => i.wordCard);
      expect(cards.map((i) => i.wordCard)).toMatchObject([
        { text: '日本', reading: 'にほん', meanings: ['Japan'] },
      ]);
      expect((await get(A, session.id)).json()).toEqual(session);
      const wordTraces = async () =>
        (await stateOf(A)).traces
          .filter((t) => t.item_type === 'word')
          .map((t) => t.facet as string)
          .sort();
      expect(await wordTraces()).toEqual([]);

      // Each trace starts with the first answer to its item.
      const [context, meaning] = words(session);
      await submit(A, session.id, [answer(context!.exercises[0]!)]);
      expect(await wordTraces()).toEqual(['context']);
      // Until then the other item is offered again, without a card.
      const half = await startOne(A);
      expect(named(half)).toEqual([`${ID} word_meaning CONTEXT_UNLOCK`]);
      expect(words(half)[0]).not.toHaveProperty('wordCard');

      clock.set(at(60_000));
      const [choice, typed] = meaning!.exercises;
      await submit(A, session.id, [answer(choice!)]);
      expect(await wordTraces()).toEqual(['context', 'word_meaning']);
      clock.set(at(120_000));
      const [last] = await submit(A, session.id, [answer(typed!)]);
      if (last?.status !== 'recorded') throw new Error('not recorded');
      const kanji = session.items.filter((i) => i.reason === 'NEW').slice(0, 2);
      await submit(
        A,
        session.id,
        kanji.map((i) => answer(i.exercises[0]!)),
      );

      const done = await complete(A, session.id);
      expect(done.summary).toMatchObject({ kanjiStarted: 2, wordsStarted: 1, kanjiGraduated: 0 });
      const events = (await outbox(A)).filter((e) => e.type === 'SessionCompleted');
      expect(events).toHaveLength(1);
      expect(events[0]!.payload).toMatchObject({ kanjiStarted: 2 });
      expect(events[0]!.payload).not.toHaveProperty('wordsStarted');

      // Nothing of the word is new any more; both items come back when they are due.
      expect(named(await startOne(A))).toEqual([]);
      clock.set(new Date(last.reviewAt));
      const due = await startOne(A);
      expect(named(due).sort()).toEqual([`${ID} context DUE`, `${ID} word_meaning DUE`]);
      for (const item of words(due)) expect(item).not.toHaveProperty('wordCard');

      // A summary stored before there was a count of words, or of skipped kanji (W10-6).
      const { rowCount } = await owner.query(
        `UPDATE drills.session SET summary = summary - 'wordsStarted' - 'kanjiSkipped'
          WHERE id = $1 AND summary ?& ARRAY['wordsStarted', 'kanjiSkipped']`,
        [session.id],
      );
      expect(rowCount).toBe(1);
      expect(await complete(A, session.id)).toEqual({
        ...done,
        summary: { ...done.summary, wordsStarted: 0, kanjiSkipped: 0 },
      });
    });

    it('answers in order, rejects only what is not in the plan, and grades by itself', async () => {
      const session = await startOne(A);
      const [one, two] = session.items;
      const batch = [
        answer(two!.exercises[0]!),
        answer(one!.exercises[0]!, { exerciseId: 'x999' }),
        // The browser's own verdict is no part of the contract.
        answer(one!.exercises[0]!, { response: { kind: 'choice', optionId: '年' }, correct: true }),
        answer(two!.exercises[1]!, { response: { kind: 'dont_know' } }),
      ];
      const replies = await submit(A, session.id, batch);
      expect(replies.map((r) => r.idempotencyKey)).toEqual(batch.map((b) => b.idempotencyKey));
      expect(replies).toMatchObject([
        { status: 'recorded', correct: true, accepted: ['one'] },
        { status: 'rejected', reason: 'unknown_exercise', exerciseId: 'x999' },
        { status: 'recorded', correct: false, accepted: ['sun'] },
        { status: 'recorded', correct: false, accepted: ['one'] },
      ]);
      const before = await stateOf(A);
      expect(before.traces).toHaveLength(2);
      expect(before.exposures.map((e) => e.session_id)).toEqual([session.id, session.id]);
      expect(before.sessions[0]!.progress).toMatchObject({
        x1: { answers: 1, firstTryCorrect: false, correct: false },
        x3: { answers: 1, firstTryCorrect: true, correct: true },
        x4: { answers: 1, firstTryCorrect: false, correct: false },
      });
      expect((await get(A, session.id)).json<Session>().progress.x3).toEqual({
        answers: 1,
        firstTryCorrect: true,
        correct: true,
      });
      expect(before.events.map((e) => e.type)).toEqual(Array(3).fill('ReviewRecorded'));

      clock.set(at(1000));
      const repeat = await submit(A, session.id, batch);
      expect(repeat).toEqual(
        replies.map((r) => (r.status === 'recorded' ? { ...r, status: 'duplicate' } : r)),
      );
      expect(await stateOf(A)).toEqual(before);
    });

    it('a key used for another item is rejected and saves nothing', async () => {
      const session = await startOne(A);
      const [one, two] = session.items;
      const used = answer(one!.exercises[0]!);
      await submit(A, session.id, [used]);
      const before = await stateOf(A);
      const { idempotencyKey } = used;
      expect(
        await submit(A, session.id, [answer(two!.exercises[0]!, { idempotencyKey })]),
      ).toMatchObject([{ status: 'rejected', reason: 'key_reused' }]);
      expect(await stateOf(A)).toEqual(before);
      // Also when both come in one batch: the second kanji is not started.
      const key = { idempotencyKey: randomUUID() };
      expect(
        await submit(A, session.id, [
          answer(one!.exercises[0]!, key),
          answer(two!.exercises[0]!, { ...key, occurredAt: at(-1000).toISOString() }),
        ]),
      ).toMatchObject([{ status: 'recorded' }, { status: 'rejected', reason: 'key_reused' }]);
      expect((await stateOf(A)).traces).toHaveLength(1);
    });

    it('a real reading that was not asked for is saved as wrong with its own class', async () => {
      const spec: ExerciseSpec = {
        version: 1,
        type: 'E4',
        input: 'typed',
        prompt: { text: '明日' },
        key: { kind: 'reading', accept: ['あした'], altValid: ['みょうにち'] },
      };
      const id = newId();
      await withUserTx(pool, { userId: A }, async (tx) => {
        const item = { itemType: 'word', itemId: '1', facet: 'context' } as const;
        const learner = { userId: A, learningDay: (from: Date, n: number) => at(n * DAY) };
        const { created } = await startTraces(tx, { clock, newId }, learner, [item]);
        await sessionRepo.insertNew(tx, {
          id,
          idempotencyKey: 'by-hand',
          mode: 'daily',
          budgetSeconds: 60,
          plan: {
            release: '9.9.9',
            items: [
              {
                ...item,
                reason: 'DUE',
                traceId: created[0]!.id,
                lessonCard: null,
                exercises: [{ id: 'x1', spec }],
              },
            ],
          },
          seed: 1,
          plannerVersion: 'planner-old',
          startedAt: T0,
        });
      });
      const typed = (text: string) =>
        answer({ id: 'x1', spec }, { response: { kind: 'text', text } });
      expect(await submit(A, id, [typed('ミョウニチ'), typed('\0あした')])).toMatchObject([
        { status: 'recorded', correct: false, accepted: ['あした'] },
        { status: 'recorded' },
      ]);
      const { reviews } = await stateOf(A);
      expect(reviews[0]).toMatchObject({
        response_raw: 'ミョウニチ',
        response_norm: 'みょうにち',
        error_classes: ['R_ALT_VALID'],
        grade: 'again',
      });
      expect(reviews[1]).toMatchObject({ response_raw: 'あした' });
      const { rows: versions } = await owner.query<{ versions: Record<string, string> }>(
        `SELECT versions FROM kernel.engine_version_set WHERE id = $1`,
        [reviews[0]!.engine_version_set_id],
      );
      expect(versions[0]!.versions).toMatchObject({ planner: 'planner-old' });
    });

    it('a session planned by planner-0 still loads and can be finished (W09-1 AC6)', async () => {
      const session = await startOne(A, { budgetMinutes: 1 });
      const { rowCount } = await owner.query(
        `UPDATE drills.session SET planner_version = 'planner-0', plan = plan - 'workload'
          WHERE id = $1 AND plan ? 'workload'`,
        [session.id],
      );
      expect(rowCount).toBe(1);
      expect((await get(A, session.id)).json()).toEqual(session);
      const [choice, typed] = session.items[0]!.exercises;
      await submit(A, session.id, [answer(choice!)]);
      clock.set(at(1000));
      await submit(A, session.id, [answer(typed!)]);
      expect((await complete(A, session.id)).summary).toMatchObject({ kanjiGraduated: 1 });
    });

    it('a session planned without an order still loads and can be finished (W09-2)', async () => {
      const { order, ...session } = await startOne(A, { budgetMinutes: 1 });
      expect(order).toEqual(['x1', 'x2']);
      const { rowCount } = await owner.query(
        `UPDATE drills.session SET planner_version = 'planner-2', plan = plan - 'order'
          WHERE id = $1 AND plan ? 'order'`,
        [session.id],
      );
      expect(rowCount).toBe(1);
      const old = (await get(A, session.id)).json<Session>();
      expect(old).toEqual(session);
      expect(old).not.toHaveProperty('order');
      const [choice, typed] = session.items[0]!.exercises;
      await submit(A, session.id, [answer(choice!)]);
      clock.set(at(1000));
      await submit(A, session.id, [answer(typed!)]);
      expect((await complete(A, session.id)).summary).toMatchObject({ kanjiGraduated: 1 });
    });

    it('a stored word card is returned on its item only (W10-7)', async () => {
      const spec: ExerciseSpec = {
        version: 1,
        type: 'E5',
        input: 'typed',
        prompt: { text: '生物', reading: 'せいぶつ' },
        key: { kind: 'meaning', accept: ['living thing'] },
      };
      const wordCard = {
        text: '生物',
        reading: 'せいぶつ',
        meanings: ['living thing'],
        kanji: [{ kanji: '生', keyword: 'life' }],
      };
      const word = { itemType: 'word', itemId: '1379430', reason: 'CONTEXT_UNLOCK' } as const;
      const stored = { ...word, traceId: null, lessonCard: null };
      const id = newId();
      await withUserTx(pool, { userId: A }, (tx) =>
        sessionRepo.insertNew(tx, {
          id,
          idempotencyKey: 'word-card',
          mode: 'daily',
          budgetSeconds: 60,
          plan: {
            release: '9.9.9',
            items: [
              { ...stored, facet: 'word_meaning', wordCard, exercises: [{ id: 'x1', spec }] },
              { ...stored, facet: 'context', exercises: [{ id: 'x2', spec }] },
            ],
          },
          seed: 1,
          plannerVersion: 'planner-4',
          startedAt: T0,
        }),
      );
      const { items } = (await get(A, id)).json<Session>();
      expect(items[0]).toMatchObject({ wordCard, lessonCard: null });
      expect(items[0]!.exercises[0]!.spec.prompt).toEqual({ text: '生物', reading: 'せいぶつ' });
      // Plans without the field load as before, here and in the planner-0 and planner-2 tests above.
      expect(items[1]).not.toHaveProperty('wordCard');
    });

    it('a failure at any step saves nothing', async () => {
      const session = await startOne(A, { budgetMinutes: 1 });
      const batch = session.items[0]!.exercises.map((e) => {
        const { idempotencyKey, exerciseId, response } = answer(e);
        const rest = { attempt: 1, hints: 0, latencyMs: 1, occurredAt: T0 };
        return { idempotencyKey, exerciseId, response: response as { kind: 'dont_know' }, ...rest };
      });
      const learner = { userId: A, learningDay: (from: Date, n: number) => at(n * DAY) };
      const deps = { clock, newId };
      const commandDeps = {
        pool,
        dispatcher: { dispatch: () => Promise.resolve() },
        logger: noopLogger,
      };
      /** Runs the work with the n-th query (or event) failing; false once nothing failed. */
      const failingAt = async (
        n: number,
        work: (tx: UserTx, emit: (e: never) => Promise<void>) => Promise<unknown>,
      ): Promise<boolean> => {
        let step = 0;
        const next = () => {
          if (++step === n) throw new Error('injected');
        };
        try {
          await runCommand(commandDeps, { userId: A }, (tx, emit) => {
            const failing = new Proxy(tx, {
              get: (target, name) => {
                const value: unknown = Reflect.get(target, name);
                if (name !== 'query') return value;
                return async (...args: unknown[]) => {
                  next();
                  return (value as (...a: unknown[]) => unknown).apply(target, args);
                };
              },
            });
            return work(failing, async (event) => {
              next();
              await emit(event);
            });
          });
          return false;
        } catch (error) {
          expect((error as Error).message).toBe('injected');
          return true;
        }
      };
      const save = async (tx: UserTx, emit: (e: never) => Promise<void>) => {
        const { events } = await submitAnswers(tx, deps, learner, session.id, batch);
        for (const event of events) await emit(event as never);
      };
      const end = async (tx: UserTx, emit: (e: never) => Promise<void>) => {
        const { event } = await completeSession(tx, deps, learner, session.id);
        if (event) await emit(event as never);
      };
      for (const [work, least] of [
        [save, 10],
        [end, 4],
      ] as const) {
        const before = await stateOf(A);
        let steps = 1;
        while (await failingAt(steps, work)) {
          expect(await stateOf(A), `step ${steps}`).toEqual(before);
          steps++;
        }
        expect(steps).toBeGreaterThanOrEqual(least);
        expect(await stateOf(A)).not.toEqual(before);
      }
    });

    it('overlapping batches from two devices end like one after the other', async () => {
      /** The parts that must not depend on who came first. */
      const outcome = async (user: string) => {
        const { sessions, traces, reviews, keys, events } = await stateOf(user);
        return {
          progress: sessions.map((s) => s.progress),
          traces: traces
            .map((t) => [t.item_id, t.state, t.stability, t.difficulty, t.due_at] as unknown[])
            .sort((a, b) => ((a[0] as string) < (b[0] as string) ? -1 : 1)),
          counts: [reviews.length, keys.length, events.length],
        };
      };
      const batches = (session: Session) => {
        const all = session.items.flatMap((item, i) =>
          item.exercises.map((e, k) =>
            answer(e, {
              ...(i === 1 && k === 1 ? WRONG : {}),
              occurredAt: at(i * 10_000 + k * 1000).toISOString(),
            }),
          ),
        );
        return [all.slice(0, 7), all.slice(3).reverse()] as const;
      };
      const alone = await startOne(A);
      clock.set(at(HOUR));
      const inTurn = batches(alone);
      for (const batch of inTurn) await submit(A, alone.id, batch);
      const expected = await outcome(A);
      for (let round = 0; round < 3; round++) {
        clock.set(T0);
        const user = await newUser();
        const session = await startOne(user);
        clock.set(at(HOUR));
        await Promise.all(batches(session).map((batch) => submit(user, session.id, batch)));
        expect(await outcome(user)).toEqual(expected);
      }
    });

    it('two sessions that start the same kanji at once share its trace', async () => {
      const sessions = [await startOne(A), await startOne(A)];
      const sent = await Promise.all(
        sessions.map((s, i) => {
          const answers = s.items.map((item) => answer(item.exercises[0]!));
          return submit(A, s.id, i === 0 ? answers : answers.reverse());
        }),
      );
      expect(sent.flat().map((r) => r.status)).toEqual(Array(10).fill('recorded'));
      expect((await stateOf(A)).traces).toHaveLength(5);
    });

    it('accepts answers up to exactly 28 days, then 410; completes up to exactly 7, then 409', async () => {
      const [session, other] = [await startOne(A), await startOne(A)];
      const [one, two] = session.items.map((i) => i.exercises[0]!);
      clock.set(at(7 * DAY));
      await complete(A, other.id);
      clock.set(at(7 * DAY + 1));
      expect((await finish(A, session.id)).statusCode).toBe(409);
      expect(await submit(A, session.id, [answer(one!)])).toMatchObject([{ status: 'recorded' }]);
      clock.set(at(28 * DAY));
      expect(await submit(A, session.id, [answer(two!)])).toMatchObject([{ status: 'recorded' }]);
      const before = await stateOf(A);
      clock.set(at(28 * DAY + 1));
      const res = await send(A, session.id, [answer(one!)]);
      expect(res.statusCode).toBe(410);
      expect(res.headers['content-type']).toContain(PROBLEM_CONTENT_TYPE);
      expect(res.json()).toMatchObject({ status: 410, title: 'Gone' });
      expect(await stateOf(A)).toEqual(before);
      // A finished session still gives its summary.
      expect((await finish(A, other.id)).statusCode).toBe(200);
    });

    it('completes once, also without answers; a late answer is saved and changes no summary', async () => {
      const session = await startOne(A);
      const [choice, typed] = session.items[0]!.exercises;
      await submit(A, session.id, [answer(choice!)]);
      clock.set(at(5000));
      const all = await Promise.all([1, 2, 3].map(() => complete(A, session.id)));
      for (const result of all) expect(result).toEqual(all[0]);
      const { completedAt, summary } = all[0]!;
      expect(completedAt).toBe(at(5000).toISOString());
      expect(summary).toMatchObject({ answers: 1, kanjiStarted: 1, kanjiGraduated: 0 });
      expect(summary.items.map((i) => i.reviewAt === null)).toEqual([
        false,
        true,
        true,
        true,
        true,
      ]);
      const completions = async () =>
        (await outbox(A)).filter((e) => e.type === 'SessionCompleted');
      const event = await completions();
      expect(event).toMatchObject([
        {
          schemaVersion: 1,
          payload: {
            userId: A,
            sessionId: session.id,
            mode: 'daily',
            startedAt: T0.toISOString(),
            completedAt,
            answers: 1,
            exercisesAnswered: 1,
            firstTryCorrect: 1,
            kanjiStarted: 1,
            kanjiGraduated: 0,
          },
        },
      ]);

      clock.set(at(DAY));
      expect(await submit(A, session.id, [answer(typed!)])).toMatchObject([
        { status: 'recorded', stage: 'young' },
      ]);
      expect(await complete(A, session.id)).toEqual(all[0]);
      expect(await completions()).toEqual(event);
      expect((await get(A, session.id)).json()).toMatchObject({
        status: 'completed',
        progress: { x2: { correct: true } },
      });

      const unanswered = await startOne(B);
      expect((await complete(B, unanswered.id)).summary).toMatchObject({
        answers: 0,
        exercisesAnswered: 0,
        kanjiStarted: 0,
      });
    });

    describe('"I already know this" (W10-6)', () => {
      const act = (
        user: string | null,
        kanji: string,
        { key = randomUUID() as string | null, type = 'kanji', body = { action: 'known' } } = {},
      ) =>
        built.app.inject({
          method: 'POST',
          url: `/v1/items/${type}/${encodeURIComponent(kanji)}/actions`,
          headers: {
            origin: ORIGIN,
            ...(user && { 'x-test-user': user }),
            ...(key && { 'Idempotency-Key': key }),
          },
          payload: body,
        });
      const skip = async (user: string, kanji: string, key?: string) => {
        const res = await act(user, kanji, key ? { key } : {});
        expect(res.statusCode, res.body).toBe(200);
        return itemActionResponseSchema.parse(res.json());
      };
      const load = async (user: string, id: string) => (await get(user, id)).json<Session>();
      const kanjiOf = (session: Session) => session.items.map((i) => i.itemId);

      it('starts a trace without a lesson; the session goes on without it, also after a reload', async () => {
        const key = randomUUID();
        const session = (await start(A, {}, key)).session!;
        expect(kanjiOf(session)).toEqual(['日', '一', '人', '年', '大']);
        expect(await skip(A, '一')).toEqual({ status: 'known' });
        const { traces, exposures, reviews } = await stateOf(A);
        expect(traces).toMatchObject([
          {
            ...{ item_id: '一', facet: 'meaning', source: 'self_report', state: 'review' },
            ...{ stability: 14, n_eff: 0, due_at: at(14 * DAY) },
          },
        ]);
        expect(exposures).toMatchObject([{ item_id: '一', kind: 'lesson' }]);
        expect(reviews).toEqual([]);

        // Reloaded, or started again with the same key.
        for (const again of [await load(A, session.id), (await start(A, {}, key)).session!]) {
          expect(kanjiOf(again)).toEqual(['日', '人', '年', '大']);
          // Its exercises were x3 and x4.
          expect(again.order).toEqual(['x1', 'x5', 'x7', 'x9', 'x2', 'x6', 'x8', 'x10']);
        }
        await submit(A, session.id, [answer(session.items[0]!.exercises[0]!)]);
        const { summary } = await complete(A, session.id);
        expect(summary).toMatchObject({ kanjiStarted: 1, kanjiSkipped: 1, answers: 1 });
        expect(summary.items.find((i) => i.itemId === '一')).toMatchObject({
          reviewAt: at(14 * DAY).toISOString(),
        });
      });

      it('does not use up the daily limit: the next session offers another kanji', async () => {
        await startOne(A);
        for (const kanji of ['日', '一']) await skip(A, kanji);
        expect(kanjiOf(await startOne(A))).toEqual(['人', '年', '大', '十', '二']);
      });

      it('gives the same answer to a repeat, and two devices at once leave one trace', async () => {
        const key = randomUUID();
        const first = await skip(A, '日', key);
        const before = await stateOf(A);
        clock.set(at(HOUR));
        expect(await skip(A, '日', key)).toEqual(first);
        expect(await skip(A, '日')).toEqual(first);
        expect(await stateOf(A)).toEqual(before);

        const both = await Promise.all([skip(B, '日'), skip(B, '日'), skip(B, '日')]);
        expect(both).toEqual([first, first, first]);
        const { traces, exposures } = await stateOf(B);
        expect([traces.length, exposures.length]).toEqual([1, 1]);
      });

      it('a kanji already started is a 409 and stays as it is', async () => {
        const session = await startOne(A);
        await submit(A, session.id, [answer(session.items[0]!.exercises[0]!)]);
        const before = await stateOf(A);
        const res = await act(A, '日');
        expect(res.statusCode).toBe(409);
        expect(res.headers['content-type']).toContain(PROBLEM_CONTENT_TYPE);
        expect(await stateOf(A)).toEqual(before);
        expect(kanjiOf(await load(A, session.id))).toContain('日');
      });

      it('one learner’s choice changes nothing for another', async () => {
        const session = await startOne(B);
        await skip(A, '日');
        expect((await stateOf(B)).traces).toEqual([]);
        expect(kanjiOf(await load(B, session.id))).toContain('日');
      });

      it('refuses what is no school kanji of the release, and a bad request', async () => {
        for (const unknown of ['鬱', 'x']) expect((await act(A, unknown)).statusCode).toBe(404);
        expect((await act(A, '日', { type: 'word' })).statusCode).toBe(400);
        expect((await act(A, '日', { body: { action: 'reset' } })).statusCode).toBe(400);
        expect((await act(A, '日', { key: null })).statusCode).toBe(400);
        expect((await act(null, '日')).statusCode).toBe(401);
        index = undefined;
        expect((await act(A, '日')).statusCode).toBe(503);
        expect((await stateOf(A)).traces).toEqual([]);
      });

      it('late answers from another tab: an older one schedules nothing, a newer one does', async () => {
        const session = await startOne(A);
        const [choice, typed] = session.items[0]!.exercises;
        clock.set(at(HOUR));
        await skip(A, '日');
        const before = (await stateOf(A)).traces[0] as Record<string, unknown>;
        clock.set(at(2 * HOUR));
        const older = { occurredAt: at(HOUR - 1).toISOString() };
        expect(
          await submit(A, session.id, [
            answer(choice!, older),
            answer(typed!, { ...WRONG, ...older }),
          ]),
        ).toMatchObject([
          { status: 'recorded', correct: true },
          { status: 'recorded', correct: false, reviewAt: at(HOUR + 14 * DAY).toISOString() },
        ]);
        const scheduleOf = ({
          stability,
          difficulty,
          due_at,
          last_review_at,
          reps,
        }: typeof before) => ({
          ...{ stability, difficulty, due_at, last_review_at, reps },
        });
        const after = (await stateOf(A)).traces[0] as typeof before;
        expect(scheduleOf(after)).toEqual(scheduleOf(before));
        // It stays skipped, with the answers saved.
        expect(kanjiOf(await load(A, session.id))).not.toContain('日');
        expect((await complete(A, session.id)).summary).toMatchObject({
          ...{ answers: 2, kanjiStarted: 0, kanjiSkipped: 1, kanjiGraduated: 0 },
        });

        await submit(A, session.id, [answer(typed!, WRONG)]);
        const missed = (await stateOf(A)).traces[0] as typeof before;
        expect(missed.reps).toBe(1);
        expect(missed.stability).toBeLessThan(14);
      });

      it('a first answer and the button at the same moment never fail the answer', async () => {
        const session = await startOne(A);
        const [res, [saved]] = await Promise.all([
          act(A, '日'),
          submit(A, session.id, [answer(session.items[0]!.exercises[0]!)]),
        ]);
        expect([200, 409]).toContain(res.statusCode);
        expect(saved).toMatchObject({ status: 'recorded' });
        const { traces } = await stateOf(A);
        expect(traces).toMatchObject([
          { source: res.statusCode === 200 ? 'self_report' : 'lesson' },
        ]);
      });
    });

    it("404 for another learner's session, 401 without a user, 400 for a bad batch", async () => {
      const session = await startOne(A);
      const good = answer(session.items[0]!.exercises[0]!);
      const before = await stateOf(A);
      for (const id of [session.id, randomUUID()]) {
        expect((await send(B, id, [good])).statusCode).toBe(404);
        expect((await finish(B, id)).statusCode).toBe(404);
      }
      expect((await send(null, session.id, [good])).statusCode).toBe(401);
      expect((await finish(null, session.id)).statusCode).toBe(401);
      for (const bad of [
        [],
        Array(51).fill(good),
        [{ ...good, attempt: 0 }],
        [{ ...good, response: { kind: 'correct' } }],
        [{ ...good, idempotencyKey: 'short' }],
      ])
        expect((await send(A, session.id, bad)).statusCode).toBe(400);
      expect(await stateOf(A)).toEqual(before);
      expect((await stateOf(B)).traces).toEqual([]);
    });
  });
});
