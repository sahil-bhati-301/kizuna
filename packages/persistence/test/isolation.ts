// The isolation harness (W05-3 AC6, account §7.4): cross-user access attempts against every
// repository method in `isolationRegistry`. Q3(a): the fixture table lives in test_fixture and is
// created here, never by a migration. W06/W07 add their repository methods to the registry.
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  scheduleHistoryRepo,
  userProfileRepo,
  userSettingsRepo,
  type StoredSettings,
} from '@kizuna/account';
import type { SessionRecord } from '@kizuna/drills';
import {
  completeSession,
  getSession,
  markKnown,
  sessionRepo,
  startSession,
  submitAnswers,
  type StartSessionDeps,
} from '@kizuna/drills';
import { buildReleaseIndex } from '@kizuna/content';
import {
  exposureRepo,
  getAnswerSpeeds,
  getSnapshot,
  recordReviews,
  reviewEventRepo,
  reviewIdempotencyRepo,
  startTraces,
  traceRepo,
  type ExposureRecord,
  type LessonItem,
  type MemoryDeps,
  type ReviewAnswer,
  type ReviewEventRecord,
  type TraceRecord,
} from '@kizuna/memory';
import { createFixedClock } from '@kizuna/kernel';
import { withUserTx, type UserTx } from '@kizuna/kernel/db';
import type pg from 'pg';
import { APP_ROLE } from '../src/index.js';
import type { TestDatabase } from './harness.js';

export type RepoMethod<S> = (tx: UserTx, seeded: S) => Promise<unknown>;
export type Setup<S> = (tx: UserTx) => Promise<S>;

export interface IsolationEntry<S = unknown> {
  /** Unique, e.g. `fixture.note.getById`. */
  name: string;
  /** Seeds rows as the owning user (runs in that user's `withUserTx`). */
  setup: Setup<S>;
  /** The repository method under test, called as another user with what `setup` returned. */
  method: RepoMethod<S>;
}

/** Creates `test_fixture.note` with `kernel.enable_user_rls` and DML grants for the app role. */
export async function createFixtureTable(db: TestDatabase): Promise<void> {
  await db.pool.query('CREATE SCHEMA IF NOT EXISTS test_fixture');
  await db.pool.query(
    `CREATE TABLE IF NOT EXISTS test_fixture.note (
       id uuid PRIMARY KEY DEFAULT kernel.uuid_v7(),
       user_id uuid NOT NULL,
       body text NOT NULL
     )`,
  );
  await db.pool.query(`SELECT kernel.enable_user_rls('test_fixture.note'::regclass)`);
  await db.pool.query(`GRANT USAGE ON SCHEMA test_fixture TO ${APP_ROLE}`);
  await db.pool.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON test_fixture.note TO ${APP_ROLE}`);
}

/** A fixture repository written the way W06/W07 repositories will be: every method takes UserTx. */
export const noteRepo = {
  async create(tx: UserTx, body: string): Promise<{ id: string }> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO test_fixture.note (user_id, body)
       VALUES (current_setting('app.user_id')::uuid, $1) RETURNING id`,
      [body],
    );
    return { id: rows[0]!.id };
  },
  async getById(tx: UserTx, id: string) {
    return (await tx.query('SELECT * FROM test_fixture.note WHERE id = $1', [id])).rows[0];
  },
  async list(tx: UserTx) {
    return (await tx.query('SELECT * FROM test_fixture.note ORDER BY id')).rows;
  },
  async rename(tx: UserTx, id: string, body: string) {
    return (
      await tx.query('UPDATE test_fixture.note SET body = $2 WHERE id = $1 RETURNING *', [id, body])
    ).rows;
  },
  async remove(tx: UserTx, id: string) {
    return (await tx.query('DELETE FROM test_fixture.note WHERE id = $1 RETURNING *', [id])).rows;
  },
};

const entry = <S>(e: IsolationEntry<S>): IsolationEntry => e as unknown as IsolationEntry;
const seedNote: Setup<{ id: string }> = (tx) => noteRepo.create(tx, 'secret');

/** Distinctive non-default settings, so a leak of A's row is visible in B's result. */
const seededSettings: StoredSettings = {
  dailyGoal: 'clear-all-due',
  desiredRetention: 0.83,
  newPerDayMax: 37,
  track: 'kyoiku',
};
const seedSettings: Setup<undefined> = async (tx) => {
  await userSettingsRepo.create(tx, seededSettings);
  return undefined;
};

const seededEntry = {
  effectiveFrom: new Date('2026-12-05T19:00:00Z'),
  timezone: 'Asia/Kolkata',
  dayStartHour: 9,
};
const seedHistory: Setup<undefined> = async (tx) => {
  await scheduleHistoryRepo.upsert(tx, seededEntry, new Date('2026-12-04T08:00:00Z'));
  return undefined;
};

// W07-1: memory. A is seeded with distinctive text; B writes different values, so anything of A's
// in B's result is a leak. IDs are fresh per seed because the setup runs twice for A.
const at = new Date('2026-12-10T08:00:00Z');
const memoryTrace = (mark: string): TraceRecord => ({
  id: randomUUID(),
  itemType: 'kanji',
  itemId: `${mark}-item`,
  facet: 'recognition',
  state: 'relearning',
  stability: 3.25,
  difficulty: 6.5,
  lastReviewAt: at,
  dueAt: at,
  reps: 4,
  lapses: 2,
  nEff: 1.5,
  nEffAt: at,
  priorP: 0.5,
  learningStep: 'typed',
  cameBack: true,
  source: 'import',
  initialState: { note: `${mark}-initial` },
  schedulerVersion: `${mark}-scheduler`,
  createdAt: at,
  replayedAt: at,
  updatedAt: at,
});
const reviewEvent = (mark: string, traceId: string): ReviewEventRecord => ({
  id: randomUUID(),
  receivedAt: at,
  traceId,
  sessionId: randomUUID(),
  occurredAt: at,
  exerciseType: `${mark}-exercise`,
  mode: 'typed',
  exerciseSpecHash: new Uint8Array([1, 2, 3]),
  responseRaw: `${mark}-raw`,
  responseNorm: `${mark}-norm`,
  correct: false,
  grade: 'again',
  latencyMs: 900,
  hints: 1,
  errorClasses: [`${mark}-error`],
  confusedWith: { item: `${mark}-confused` },
  countsForScheduling: true,
  preS: 1,
  preD: 5,
  preR: 0.5,
  postS: 2,
  postD: 6,
  engineVersionSetId: randomUUID(),
  experimentArm: `${mark}-arm`,
  idempotencyKey: `${mark}-key`,
});
const exposure = (mark: string): ExposureRecord => ({
  id: randomUUID(),
  itemType: 'word',
  itemId: `${mark}-seen`,
  kind: 'sentence',
  sessionId: randomUUID(),
  occurredAt: at,
});

const seedTrace: Setup<TraceRecord> = async (tx) => {
  const t = memoryTrace(`a-${randomUUID()}`);
  await traceRepo.insertNew(tx, t);
  return t;
};
const seedReview: Setup<ReviewEventRecord> = async (tx) => {
  const trace = await seedTrace(tx);
  const e = reviewEvent('a-private', trace.id);
  await reviewEventRepo.insert(tx, e);
  return e;
};
/** Enough answers of one kind for a speed of their own (W09-1 Q4a). */
const seedSpeeds: Setup<undefined> = async (tx) => {
  for (let i = 0; i < 20; i++)
    await reviewEventRepo.insert(tx, reviewEvent('a-private', randomUUID()));
  if ((await getAnswerSpeeds(tx)).length !== 1) throw new Error('not readable by A');
  return undefined;
};
const seedClaim: Setup<ReviewEventRecord> = async (tx) => {
  const e = reviewEvent(`a-${randomUUID()}`, randomUUID());
  await reviewIdempotencyRepo.claim(tx, {
    idempotencyKey: e.idempotencyKey,
    reviewEventId: e.id,
    receivedAt: at,
  });
  return e;
};
const seedTaughtAgain: Setup<TraceRecord> = async (tx) => {
  const t = await seedTrace(tx);
  const later = new Date(at.getTime() + 1);
  await exposureRepo.insert(tx, {
    ...exposure('a-private'),
    itemType: t.itemType,
    itemId: t.itemId,
    kind: 'lesson',
    occurredAt: later,
  });
  if ((await exposureRepo.listTaughtAgain(tx, [t.id])).length !== 1)
    throw new Error('not readable by A');
  return t;
};
const seedExposure: Setup<undefined> = async (tx) => {
  await exposureRepo.insert(tx, exposure('a-private'));
  return undefined;
};

// W07-2: the commands. The setups call the method under test as A too, so a missing or broken
// method fails there. B's results are reduced to counts and statuses: item types, facets and grades
// are ordinary words that A's rows hold as well.
const memoryDeps: MemoryDeps = {
  clock: createFixedClock(at),
  newId: () => randomUUID(),
  engineVersions: { grader: 'isolation' },
};
const learningDay = (from: Date, n: number) => new Date(from.getTime() + n * 86_400_000);
/** The transaction's user, as the caller's request context would give it. */
const learnerOf = async (tx: UserTx) => ({
  userId: (await tx.query<{ id: string }>(`SELECT current_setting('app.user_id') AS id`)).rows[0]!
    .id,
  learningDay,
});
const start = async (tx: UserTx, item: LessonItem) =>
  (await startTraces(tx, memoryDeps, await learnerOf(tx), [item])).created;
const startKnown = async (tx: UserTx, item: LessonItem) =>
  startTraces(tx, memoryDeps, await learnerOf(tx), [item], { source: 'self_report' });
const record = async (tx: UserTx, answers: readonly ReviewAnswer[]) =>
  recordReviews(tx, memoryDeps, await learnerOf(tx), {
    sessionId: randomUUID(),
    sessionStartedAt: at,
    answers,
  });
const typedAnswer = (traceId: string, idempotencyKey: string, mark: string): ReviewAnswer => ({
  idempotencyKey,
  traceId,
  mode: 'typed',
  occurredAt: at,
  exerciseType: `${mark}-exercise`,
  exerciseSpecHash: new Uint8Array([4, 5, 6]),
  result: 'correct',
  attempt: 1,
  hints: 0,
  responseRaw: `${mark}-raw`,
  responseNorm: `${mark}-norm`,
  latencyMs: 700,
  errorClasses: [],
  confusedWith: null,
  experimentArm: null,
});
const seedStarted: Setup<{ item: LessonItem; traceId: string }> = async (tx) => {
  const item: LessonItem = { itemType: 'kanji', itemId: `a-${randomUUID()}`, facet: 'meaning' };
  return { item, traceId: (await start(tx, item))[0]!.id };
};
const seedRecorded: Setup<{ item: LessonItem; traceId: string; key: string }> = async (tx) => {
  const seeded = await seedStarted(tx);
  const key = `a-key-${randomUUID()}`;
  await record(tx, [typedAnswer(seeded.traceId, key, 'a-private')]);
  return { ...seeded, key };
};

const memoryEntries: readonly IsolationEntry[] = [
  entry({
    name: 'memory.memory_trace.insertNew',
    setup: seedTrace,
    // Same item and facet as A: B's insert must succeed, not be swallowed by A's row.
    method: (tx, s) =>
      traceRepo.insertNew(tx, { ...memoryTrace('b-own'), itemId: s.itemId, facet: s.facet }),
  }),
  entry({
    name: 'memory.memory_trace.lockByIds',
    setup: seedTrace,
    method: (tx, s) => traceRepo.lockByIds(tx, [s.id]),
  }),
  entry({
    name: 'memory.memory_trace.getByIds',
    setup: async (tx) => {
      const t = await seedTrace(tx);
      if ((await traceRepo.getByIds(tx, [t.id])).length !== 1) throw new Error('not readable by A');
      return t;
    },
    method: (tx, s) => traceRepo.getByIds(tx, [s.id]),
  }),
  entry({
    name: 'memory.memory_trace.getByItems',
    setup: async (tx) => {
      const t = await seedTrace(tx);
      if ((await traceRepo.getByItems(tx, [t])).length !== 1) throw new Error('not readable by A');
      return t;
    },
    method: (tx, s) => traceRepo.getByItems(tx, [s]),
  }),
  entry({
    name: 'memory.memory_trace.listForUser',
    setup: seedTrace,
    method: (tx) => traceRepo.listForUser(tx),
  }),
  entry({
    name: 'memory.memory_trace.update',
    setup: seedTrace,
    method: (tx, s) => traceRepo.update(tx, s.id, memoryTrace('b-own')),
  }),
  entry({
    name: 'memory.review_event.insert',
    setup: seedReview,
    method: (tx, s) => reviewEventRepo.insert(tx, reviewEvent('b-own', s.traceId)),
  }),
  entry({
    name: 'memory.review_event.getByRef',
    setup: seedReview,
    method: (tx, s) =>
      reviewEventRepo.getByRef(tx, { reviewEventId: s.id, receivedAt: s.receivedAt }),
  }),
  entry({
    name: 'memory.review_event.listSchedulingEvents',
    setup: seedReview,
    method: (tx, s) => reviewEventRepo.listSchedulingEvents(tx, s.traceId, at),
  }),
  entry({
    name: 'memory.review_event.recentLatencies',
    setup: seedReview,
    method: (tx) =>
      reviewEventRepo.recentLatencies(tx, { maxMs: 60_000, perKind: 100, scan: 2000 }),
  }),
  entry({
    name: 'memory.getAnswerSpeeds',
    setup: seedSpeeds,
    method: (tx) => getAnswerSpeeds(tx),
  }),
  entry({
    name: 'memory.review_idempotency.claim',
    setup: seedClaim,
    // A's key: B must get its own claim, never A's reference.
    method: (tx, s) =>
      reviewIdempotencyRepo.claim(tx, {
        idempotencyKey: s.idempotencyKey,
        reviewEventId: randomUUID(),
        receivedAt: at,
      }),
  }),
  entry({
    name: 'memory.exposure_event.insert',
    setup: seedExposure,
    method: (tx) => exposureRepo.insert(tx, exposure('b-own')),
  }),
  entry({
    name: 'memory.exposure_event.listTaughtAgain',
    setup: seedTaughtAgain,
    method: (tx, s) => exposureRepo.listTaughtAgain(tx, [s.id]),
  }),
  entry({
    name: 'memory.review_event.listCounting',
    setup: seedReview,
    method: (tx, s) => reviewEventRepo.listCounting(tx, [s.traceId]),
  }),
  entry({
    name: 'memory.review_idempotency.listUsed',
    setup: seedRecorded,
    method: async (tx, s) => [...(await reviewIdempotencyRepo.listUsed(tx, [s.key]))],
  }),
  entry({
    name: 'memory.startTraces',
    setup: seedStarted,
    // A's item: B must get a trace of their own.
    method: async (tx, s) => (await start(tx, s.item)).length,
  }),
  entry({
    name: 'memory.startTraces (self_report)',
    setup: async (tx) => {
      const item: LessonItem = { itemType: 'kanji', itemId: `a-${randomUUID()}`, facet: 'meaning' };
      await startKnown(tx, item);
      return item;
    },
    // A skipped it: B has not.
    method: async (tx, item) => (await startKnown(tx, item)).created.length,
  }),
  entry({
    name: 'memory.recordReviews',
    setup: seedRecorded,
    // A's trace under a new key, then B's own trace under A's key.
    method: async (tx, s) => {
      const [own] = await start(tx, { itemType: 'kanji', itemId: 'b-own', facet: 'meaning' });
      const { outcomes, events } = await record(tx, [
        typedAnswer(s.traceId, 'b-key', 'b-own'),
        typedAnswer(own!.id, s.key, 'b-own'),
      ]);
      return { statuses: outcomes.map((o) => o.status), events: events.length };
    },
  }),
  entry({
    name: 'memory.recordReviews (whole reply for a trace of another user)',
    setup: seedRecorded,
    method: (tx, s) => record(tx, [typedAnswer(s.traceId, 'b-key', 'b-own')]),
  }),
  entry({
    name: 'memory.getSnapshot',
    setup: async (tx) => {
      const seeded = await seedStarted(tx);
      const { traces } = await getSnapshot(tx, at, { learningDay });
      if (!traces.some((t) => t.id === seeded.traceId)) throw new Error('not readable by A');
      return seeded;
    },
    method: (tx) => getSnapshot(tx, at, { learningDay }),
  }),
];

// W08-3: drills.session. A's plan, key and progress hold distinctive text.
type NewSession = Parameters<typeof sessionRepo.insertNew>[1];
const newSession = (mark: string): NewSession => ({
  id: randomUUID(),
  idempotencyKey: `${mark}-key`,
  mode: 'daily',
  budgetSeconds: 300,
  plan: { release: `${mark}-release`, items: [] } satisfies SessionRecord['plan'],
  seed: 4_294_967_295,
  plannerVersion: `${mark}-planner`,
  startedAt: at,
});
const seedSession: Setup<NewSession> = async (tx) => {
  const s = newSession(`a-${randomUUID()}`);
  await sessionRepo.insertNew(tx, s);
  if (!(await sessionRepo.getById(tx, s.id)) || !(await sessionRepo.getByKey(tx, s.idempotencyKey)))
    throw new Error('not readable by A');
  return s;
};
/** One school kanji, for `markKnown`; without a meaning, so no session offers it. */
const KANJI = '日';
const drillsDeps: StartSessionDeps = {
  clock: createFixedClock(at),
  newId: () => randomUUID(),
  newSeed: () => 1,
  content: buildReleaseIndex(
    { semver: '0.0.0', contentSha256: '' },
    {
      radical: [],
      kanji: [
        {
          ...{ literal: KANJI, codepoint: KANJI.codePointAt(0)!, strokes: 4, radicalNumber: 72 },
          ...{ grade: 1, jlptApprox: null, freqRank: 1, isJoyo: true, meanings: [] },
        },
      ],
      component: [],
      kanjiComponent: [],
      reading: [],
      word: [],
      wordKanji: [],
      relation: [],
      featureTag: [],
      itemKeyword: [],
      idRedirect: [],
    },
  ),
};
const markKnownBy = async (tx: UserTx) =>
  markKnown(tx, drillsDeps, await learnerOf(tx), KANJI).then(
    () => 'saved',
    (e: Error) => e.name,
  );
const drillsEntries: readonly IsolationEntry[] = [
  entry({
    name: 'drills.session.insertNew',
    setup: seedSession,
    // A's key: B's insert must succeed, not be swallowed by A's row.
    method: (tx, s) =>
      sessionRepo.insertNew(tx, { ...newSession('b-own'), idempotencyKey: s.idempotencyKey }),
  }),
  entry({
    name: 'drills.session.getById',
    setup: seedSession,
    method: (tx, s) => sessionRepo.getById(tx, s.id),
  }),
  entry({
    name: 'drills.session.getByKey',
    setup: seedSession,
    method: (tx, s) => sessionRepo.getByKey(tx, s.idempotencyKey),
  }),
  entry({
    name: 'drills.startSession',
    setup: seedSession,
    // A's key: with an empty release B has nothing to study, and must not get A's session.
    method: async (tx, s) =>
      startSession(
        tx,
        drillsDeps,
        { ...(await learnerOf(tx)), retention: 0.9, newPerDayMax: 5, dailyGoal: 10 },
        { idempotencyKey: s.idempotencyKey, mode: 'daily' },
      ),
  }),
  entry({
    name: 'drills.getSession',
    setup: seedSession,
    method: (tx, s) => getSession(tx, at, s.id).catch((e: Error) => e.name),
  }),
  // W08-6: answers and completion.
  entry({
    name: 'drills.session.lockById',
    setup: seedSession,
    method: (tx, s) => sessionRepo.lockById(tx, s.id),
  }),
  entry({
    name: 'drills.session.setProgress',
    setup: seedSession,
    method: (tx, s) => sessionRepo.setProgress(tx, s.id, {}).catch((e: Error) => e.message),
  }),
  entry({
    name: 'drills.session.complete',
    setup: seedSession,
    method: (tx, s) =>
      sessionRepo
        .complete(tx, s.id, at, {
          answers: 0,
          exercisesAnswered: 0,
          firstTryCorrect: 0,
          kanjiStarted: 0,
          kanjiSkipped: 0,
          wordsStarted: 0,
          kanjiGraduated: 0,
          items: [],
        })
        .catch((e: Error) => e.message),
  }),
  entry({
    name: 'drills.submitAnswers',
    setup: seedSession,
    method: async (tx, s) =>
      submitAnswers(tx, drillsDeps, await learnerOf(tx), s.id, []).catch((e: Error) => e.name),
  }),
  entry({
    name: 'drills.completeSession',
    setup: seedSession,
    method: async (tx, s) =>
      completeSession(tx, drillsDeps, await learnerOf(tx), s.id).catch((e: Error) => e.name),
  }),
  entry({
    name: 'drills.markKnown',
    // A has started the kanji in a lesson, which refuses A; B must get a trace of their own.
    setup: async (tx) => {
      await start(tx, { itemType: 'kanji', itemId: KANJI, facet: 'meaning' });
      if ((await markKnownBy(tx)) !== 'ConflictError') throw new Error('not seen by A');
      return undefined;
    },
    method: (tx) => markKnownBy(tx),
  }),
];

/** Every repository method over user-owned data. Add new methods here (W06 identity, W07 memory). */
export const isolationRegistry: readonly IsolationEntry[] = [
  entry({
    name: 'fixture.note.getById',
    setup: seedNote,
    method: (tx, s) => noteRepo.getById(tx, s.id),
  }),
  entry({ name: 'fixture.note.list', setup: seedNote, method: (tx) => noteRepo.list(tx) }),
  entry({
    name: 'fixture.note.rename',
    setup: seedNote,
    method: (tx, s) => noteRepo.rename(tx, s.id, 'renamed'),
  }),
  entry({
    name: 'fixture.note.remove',
    setup: seedNote,
    method: (tx, s) => noteRepo.remove(tx, s.id),
  }),
  // W06-1: identity.user_settings (packages/account).
  entry({
    name: 'identity.user_settings.get',
    setup: seedSettings,
    method: (tx) => userSettingsRepo.get(tx),
  }),
  entry({
    name: 'identity.user_settings.create',
    setup: seedSettings,
    method: (tx) =>
      userSettingsRepo.create(tx, {
        dailyGoal: 5,
        desiredRetention: 0.81,
        newPerDayMax: 3,
        track: 'jlpt',
      }),
  }),
  // W06-5: settings update, the profile view and the schedule history (packages/account).
  entry({
    name: 'identity.user_settings.getRecord',
    setup: seedSettings,
    method: (tx) => userSettingsRepo.getRecord(tx),
  }),
  entry({
    name: 'identity.user_settings.update',
    setup: seedSettings,
    method: (tx) =>
      userSettingsRepo.update(
        tx,
        { dailyGoal: 20, track: 'jlpt', reminders: { daily: 'B-secret' }, ui: { theme: 'B-dark' } },
        new Date('2026-12-04T10:00:00Z'),
      ),
  }),
  // W06-8: onboarded_at is set through markOnboarded; B's call must not touch A's row.
  entry({
    name: 'identity.user_settings.markOnboarded',
    setup: seedSettings,
    method: (tx) => userSettingsRepo.markOnboarded(tx, new Date('2026-12-04T10:00:00Z')),
  }),
  entry({
    name: 'identity.user_profile.get',
    setup: seedSettings,
    method: (tx) => userProfileRepo.get(tx),
  }),
  entry({
    name: 'identity.user_profile.setSchedule',
    setup: seedSettings,
    method: (tx) =>
      userProfileRepo.setSchedule(
        tx,
        { timezone: 'Pacific/Auckland', dayStartHour: 7 },
        new Date('2026-12-04T10:00:00Z'),
      ),
  }),
  entry({
    name: 'identity.user_schedule_history.list',
    setup: seedHistory,
    method: (tx) => scheduleHistoryRepo.list(tx),
  }),
  entry({
    name: 'identity.user_schedule_history.upsert',
    setup: seedHistory,
    method: (tx) =>
      scheduleHistoryRepo.upsert(
        tx,
        { effectiveFrom: seededEntry.effectiveFrom, timezone: 'Europe/Lisbon', dayStartHour: 2 },
        new Date('2026-12-04T10:00:00Z'),
      ),
  }),
  ...memoryEntries,
  ...drillsEntries,
];

/** One RLS-enabled table with a user_id column, as `schema.table` identifiers. */
interface UserTable {
  schema: string;
  table: string;
}

async function userTables(pool: pg.Pool): Promise<UserTable[]> {
  const { rows } = await pool.query<UserTable>(
    `SELECT n.nspname AS schema, c.relname AS "table"
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'user_id' AND NOT a.attisdropped
      WHERE c.relkind IN ('r', 'p') AND c.relrowsecurity
      ORDER BY 1, 2`,
  );
  return rows;
}

/** Every row of `userId` across user-owned tables, read as the owner (RLS bypassed), as JSON. */
async function snapshot(pool: pg.Pool, tables: UserTable[], userId: string) {
  const out: Record<string, string[]> = {};
  for (const t of tables) {
    const { rows: q } = await pool.query<{ sql: string }>(
      `SELECT format('SELECT row_to_json(t)::text AS j FROM %I.%I t WHERE user_id = $1 ORDER BY 1', $1::text, $2::text) AS sql`,
      [t.schema, t.table],
    );
    const { rows } = await pool.query<{ j: string }>(q[0]!.sql, [userId]);
    out[`${t.schema}.${t.table}`] = rows.map((r) => r.j);
  }
  return out;
}

/** Strings reachable from a value (a pg Result contributes only its rows). */
function strings(value: unknown, seen = new Set<unknown>(), out = new Set<string>()): Set<string> {
  if (typeof value === 'string') out.add(value);
  else if (value instanceof Date || value === null || typeof value !== 'object') return out;
  else if (!seen.has(value)) {
    seen.add(value);
    for (const item of Object.values(resultView(value as Record<string, unknown>))) {
      strings(item, seen, out);
    }
  }
  return out;
}

/** A pg Result is compared by rows, rowCount and command only (its other fields are driver state). */
function resultView(v: Record<string, unknown>): Record<string, unknown> {
  return Array.isArray(v.rows) && typeof v.command === 'string'
    ? { rows: v.rows, rowCount: v.rowCount, command: v.command }
    : v;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Masks values that legitimately differ between runs (ids, times) so outcomes compare by content. */
function normalise(value: unknown, seen = new Set<unknown>()): unknown {
  if (typeof value === 'string') return UUID.test(value) ? '<uuid>' : value;
  if (value instanceof Date) return '<date>';
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return '<cycle>';
  seen.add(value);
  if (Array.isArray(value)) return value.map((x) => normalise(x, seen));
  const view = resultView(value as Record<string, unknown>);
  return Object.fromEntries(Object.entries(view).map(([k, x]) => [k, normalise(x, seen)]));
}

/** Every string value in a user's rows (ids, user_id and text columns such as `body`). */
function rowStrings(snap: Record<string, string[]>): Set<string> {
  const out = new Set<string>();
  for (const rows of Object.values(snap)) {
    for (const j of rows) strings(JSON.parse(j), new Set(), out);
  }
  out.delete('');
  return out;
}

type Outcome = { ok: true; value: unknown } | { ok: false; error: string };

class Captured extends Error {
  constructor(readonly outcome: Outcome) {
    super('captured');
  }
}

/** Runs `repoMethod` as `userId` and rolls the transaction back, so the user's own state is unchanged. */
async function runAs<S>(
  app: pg.Pool,
  userId: string,
  repoMethod: RepoMethod<S>,
  seeded: S,
): Promise<Outcome> {
  try {
    await withUserTx(app, { userId }, async (tx) => {
      let outcome: Outcome;
      try {
        outcome = { ok: true, value: await repoMethod(tx, seeded) };
      } catch (error) {
        outcome = { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
      throw new Captured(outcome);
    });
  } catch (error) {
    if (error instanceof Captured) return error.outcome;
    throw error;
  }
  throw new Error('unreachable');
}

const appPools = new WeakMap<TestDatabase, pg.Pool>();
function appPool(db: TestDatabase): pg.Pool {
  let pool = appPools.get(db);
  if (!pool || pool.ended) {
    pool = db.createAppPool({ max: 2 });
    appPools.set(db, pool);
  }
  return pool;
}

/**
 * Creates `identity.user` rows (as the owner) for the harness's users, so user-owned tables with a
 * foreign key to `identity.user` (such as `identity.user_settings`, W06-1) accept their rows.
 */
async function seedUsers(db: TestDatabase, ids: readonly string[]): Promise<void> {
  for (const id of ids) {
    await db.pool.query(`INSERT INTO identity."user" (id, email) VALUES ($1, $2)`, [
      id,
      `isolation-${id}@example.test`,
    ]);
  }
}

/**
 * Seeds data as a fresh user A (`setup`) and calls `repoMethod` as a fresh user B. Throws if:
 * - any string value of A's rows (ids, user_id, text columns) appears in B's result or error;
 * - any of A's rows (in any RLS-enabled table) was changed or deleted, or A gained rows;
 * - B's result depends on other users' data: B's call is repeated after A seeds again (when the
 *   setup allows it) and a third user C seeds, and the two outcomes must match once ids and
 *   timestamps are masked. This catches counts and aggregates over other users' rows.
 * B's calls are rolled back, so B's own state is the same for both runs. Seed distinctive text.
 */
export async function assertIsolated<S>(
  repoMethod: RepoMethod<S>,
  setup: Setup<S>,
  db: TestDatabase,
): Promise<void> {
  const app = appPool(db);
  const [userA, userB, userC] = [randomUUID(), randomUUID(), randomUUID()];
  await seedUsers(db, [userA, userB, userC]);
  const seeded = await withUserTx(app, { userId: userA }, setup);
  const tables = await userTables(db.pool);

  const callAsB = async (): Promise<Outcome> => {
    const before = await snapshot(db.pool, tables, userA);
    if (Object.values(before).every((rows) => rows.length === 0)) {
      throw new Error('assertIsolated: setup seeded no rows for user A');
    }
    const outcome = await runAs(app, userB, repoMethod, seeded);
    const after = await snapshot(db.pool, tables, userA);
    if (!isDeepStrictEqual(before, after)) {
      throw new Error(
        `isolation breach: user A rows changed, deleted or added while acting as user B\n` +
          `before: ${JSON.stringify(before)}\nafter: ${JSON.stringify(after)}`,
      );
    }
    const others = rowStrings(before);
    others.add(userA);
    const leaked = [...strings(outcome)].filter((s) => others.has(s));
    if (leaked.length > 0) {
      throw new Error(`isolation breach: user B received user A data (${leaked.join(', ')})`);
    }
    return outcome;
  };

  const first = await callAsB();
  // Change other users' data: more rows for A (if the setup can run twice) and a new user C.
  await withUserTx(app, { userId: userA }, setup).catch(() => undefined);
  await withUserTx(app, { userId: userC }, setup);
  const second = await callAsB();
  for (const s of rowStrings(await snapshot(db.pool, tables, userC))) {
    if (strings(second).has(s)) {
      throw new Error(`isolation breach: user B received user C data (${s})`);
    }
  }
  if (!isDeepStrictEqual(normalise(first), normalise(second))) {
    throw new Error(
      `isolation breach: user B's result depends on other users' data\n` +
        `first: ${JSON.stringify(normalise(first))}\nsecond: ${JSON.stringify(normalise(second))}`,
    );
  }
}
