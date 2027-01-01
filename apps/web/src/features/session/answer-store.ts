import type { SubmittedAnswer } from '../../shared/api';
import { createStorage, done } from '../../shared/storage';

// The answers of study sessions, kept in the browser until the session is finished (W11-3).

/** A session as far as the device needs it. `startedAt` is the server's time. */
export interface SessionRef {
  readonly id: string;
  readonly startedAt: string;
}

export interface KeptAnswer {
  readonly answer: SubmittedAnswer;
  /** The server has it. */
  readonly saved: boolean;
  /** The server's verdict, if it changed something on the learner's screen. */
  readonly verdict?: boolean;
}

export interface UnsavedAnswer {
  readonly session: SessionRef;
  readonly answer: SubmittedAnswer;
  /** The browser's storage did not take it: closing the page loses it. */
  readonly onlyOnPage?: true;
}

/**
 * Everything belongs to one learner (`userId`): nobody else's calls see or change it. Nothing here
 * rejects. What the browser's storage cannot take lives as long as the page.
 */
export interface AnswerStore {
  /**
   * The session runs on this device with `left` questions to answer; called again when that number
   * changes. Sessions that started earlier are no longer offered by `openSession`.
   */
  open(userId: string, session: SessionRef, left: number): Promise<void>;
  /**
   * Keeps an answer, unsaved. Resolves with the answer to send: with `repeat: true` if its question
   * was already answered in this session, also in another tab, or if another tab has finished the
   * session. A second try (`attempt` above 1) stays as it is. `kept` is false if it is not in the
   * browser's storage.
   */
  add(
    userId: string,
    session: SessionRef,
    answer: SubmittedAnswer,
  ): Promise<{ readonly answer: SubmittedAnswer; readonly kept: boolean }>;
  setVerdict(userId: string, sessionId: string, answerKey: string, correct: boolean): Promise<void>;
  /** After a reply of the server, by idempotency key: `dropped` answers are deleted. */
  settle(
    userId: string,
    sessionId: string,
    change: { readonly saved: readonly string[]; readonly dropped: readonly string[] },
  ): Promise<void>;
  /** In the order they were given. */
  answersOf(userId: string, sessionId: string): Promise<KeptAnswer[]>;
  /** Of all sessions, also finished ones; each session's in the order they were given. */
  unsaved(userId: string): Promise<UnsavedAnswer[]>;
  /** The latest unfinished session, for `OFFER_HOURS` after its start. */
  openSession(
    userId: string,
    now: Date,
  ): Promise<{ readonly id: string; readonly left: number } | null>;
  /** Deletes the session and its answers; unsaved ones stay until they are settled. */
  finish(userId: string, sessionId: string): Promise<void>;
  /** At sign-out: deletes the learner's saved answers. Unsaved ones and the open session stay. */
  forgetSaved(userId: string): Promise<void>;
}

/** How long an unfinished session is offered again (Q2 a). */
export const OFFER_HOURS = 12;

const HOUR_MS = 3_600_000;
/** After seven days the server closes a session; then only its unsaved answers matter. */
const KEEP_HOURS = 7 * 24;

/** One session with its answers: what the database holds, by learner and session. */
interface SessionRecord {
  readonly userId: string;
  readonly sessionId: string;
  readonly startedAt: string;
  readonly left: number;
  /**
   * `replaced`: a newer session was started, so this one is not offered again. `finished`: it is
   * here only until its last answers are saved.
   */
  readonly status: 'open' | 'replaced' | 'finished';
  readonly answers: readonly KeptAnswer[];
}
/** One learner's sessions. */
type Records = readonly SessionRecord[];

const startOf = ({ startedAt }: { readonly startedAt: string }) => Date.parse(startedAt);

/** Without what has no use any more. */
const tidy = (records: Records): Records =>
  records.flatMap((record) => {
    if (record.status !== 'finished') return [record];
    const unsaved = record.answers.filter((kept) => !kept.saved);
    if (unsaved.length === 0) return [];
    return [unsaved.length === record.answers.length ? record : { ...record, answers: unsaved }];
  });

const change = (
  records: Records,
  sessionId: string,
  next: (record: SessionRecord) => SessionRecord,
): Records =>
  tidy(records.map((record) => (record.sessionId === sessionId ? next(record) : record)));

/** `isGone`: the session was here before, so another tab has finished it. */
function opened(
  records: Records,
  userId: string,
  session: SessionRef,
  left: number,
  isGone: boolean,
): Records {
  const isKnown = records.some((record) => record.sessionId === session.id);
  if (!isKnown && isGone) return records;
  const fresh: SessionRecord = {
    ...{ userId, sessionId: session.id, startedAt: session.startedAt, left },
    ...{ status: 'open', answers: [] },
  };
  const all = isKnown
    ? change(records, session.id, (record) => ({ ...record, left }))
    : [...records, fresh];
  const latest = Math.max(...all.map(startOf));
  return all
    .filter(
      (record) =>
        latest - startOf(record) <= KEEP_HOURS * HOUR_MS ||
        record.answers.some((kept) => !kept.saved),
    )
    .map((record) =>
      record.status === 'open' && startOf(record) < latest
        ? { ...record, status: 'replaced' }
        : record,
    );
}

function added(
  records: Records,
  userId: string,
  session: SessionRef,
  given: SubmittedAnswer,
  isGone: boolean,
): { readonly records: Records; readonly answer: SubmittedAnswer } {
  const record: SessionRecord = records.find((r) => r.sessionId === session.id) ?? {
    ...{ userId, sessionId: session.id, startedAt: session.startedAt, left: 0 },
    ...{ status: isGone ? 'finished' : 'open', answers: [] },
  };
  const isAgain =
    given.attempt === 1 &&
    (record.status === 'finished' ||
      record.answers.some(({ answer }) => answer.exerciseId === given.exerciseId));
  const answer = isAgain ? { ...given, repeat: true } : given;
  const next = { ...record, answers: [...record.answers, { answer, saved: false }] };
  return { records: [...records.filter((r) => r !== record), next], answer };
}

/** The browser's storage, IndexedDB database `kizuna-answers`. Two stores are like two tabs. */
export function createAnswerStore(): AnswerStore {
  const storage = createStorage('kizuna-answers', 'sessions', {
    keyPath: ['userId', 'sessionId'],
  });
  /** What this page has seen, by learner: the only copy of what the storage did not take. */
  const memory = new Map<string, Records>();
  const inMemory = (userId: string): Records => memory.get(userId) ?? [];
  /** Sessions this page has had in its memory, and in the storage. */
  const metInMemory = new Set<string>();
  const metInStorage = new Set<string>();

  const load = async (sessions: IDBObjectStore, userId: string): Promise<Records> => {
    const range = IDBKeyRange.bound([userId], [userId, []]);
    const records = await done<SessionRecord[]>(sessions.getAll(range));
    for (const { sessionId } of records) metInStorage.add(sessionId);
    return records;
  };

  /** Undefined without storage. */
  const read = (userId: string): Promise<Records | undefined> =>
    storage.run('readonly', async (sessions) => load(sessions, userId)).catch(() => undefined);

  /**
   * Changes the records in memory and, in one transaction, in the storage: another tab cannot come
   * in between. The result is that of the storage, if it worked.
   */
  async function write<T>(
    userId: string,
    next: (
      records: Records,
      met: ReadonlySet<string>,
    ) => { readonly records: Records; readonly result: T },
  ): Promise<{ readonly result: T; readonly kept: boolean }> {
    const here = next(inMemory(userId), metInMemory);
    memory.set(userId, here.records);
    for (const { sessionId } of here.records) metInMemory.add(sessionId);
    try {
      const stored = await storage.run('readwrite', async (sessions) => {
        const before = await load(sessions, userId);
        const after = next(before, metInStorage);
        for (const record of after.records) if (!before.includes(record)) sessions.put(record);
        for (const { sessionId } of before)
          if (!after.records.some((record) => record.sessionId === sessionId))
            sessions.delete([userId, sessionId]);
        return after;
      });
      for (const { sessionId } of stored.records) metInStorage.add(sessionId);
      return { result: stored.result, kept: true };
    } catch {
      return { result: here.result, kept: false };
    }
  }
  const update = async (
    userId: string,
    next: (records: Records, met: ReadonlySet<string>) => Records,
  ): Promise<void> => {
    await write(userId, (records, met) => ({ records: next(records, met), result: undefined }));
  };

  /** The storage's records and, behind them, what it did not take. */
  const all = async (userId: string): Promise<Records> => merge(userId, await read(userId));

  function merge(userId: string, stored: Records | undefined): Records {
    const here = inMemory(userId);
    if (!stored) return here;
    const only = here.filter(
      ({ sessionId, answers }) =>
        !stored.some((record) => record.sessionId === sessionId) &&
        // Finished in another tab, unless an answer still waits here.
        (!metInStorage.has(sessionId) || answers.some((kept) => !kept.saved)),
    );
    return [
      // A write may have failed since: what this page knows is newer.
      ...stored.map((record): SessionRecord => {
        const mine = here.find(({ sessionId }) => sessionId === record.sessionId);
        if (!mine)
          return metInMemory.has(record.sessionId) ? { ...record, status: 'finished' } : record;
        const own = new Map(mine.answers.map((kept) => [kept.answer.idempotencyKey, kept]));
        const answers = record.answers.map((kept) => {
          const known = own.get(kept.answer.idempotencyKey);
          own.delete(kept.answer.idempotencyKey);
          return { ...known, ...kept, saved: kept.saved || known?.saved === true };
        });
        return { ...record, answers: [...answers, ...own.values()] };
      }),
      ...only.map((record) =>
        metInStorage.has(record.sessionId) ? { ...record, status: 'finished' as const } : record,
      ),
    ];
  }

  return {
    open: (userId, session, left) =>
      update(userId, (records, met) => opened(records, userId, session, left, met.has(session.id))),
    async add(userId, session, given) {
      const { result, kept } = await write(userId, (records, met) => {
        const next = added(records, userId, session, given, met.has(session.id));
        return { records: next.records, result: next.answer };
      });
      return { answer: result, kept };
    },
    setVerdict: (userId, sessionId, answerKey, correct) =>
      update(userId, (records) =>
        change(records, sessionId, (record) => ({
          ...record,
          answers: record.answers.map((kept) =>
            kept.answer.idempotencyKey === answerKey ? { ...kept, verdict: correct } : kept,
          ),
        })),
      ),
    settle: (userId, sessionId, { saved, dropped }) =>
      update(userId, (records) =>
        change(records, sessionId, (record) => ({
          ...record,
          answers: record.answers
            .filter(({ answer }) => !dropped.includes(answer.idempotencyKey))
            .map((kept) =>
              saved.includes(kept.answer.idempotencyKey) ? { ...kept, saved: true } : kept,
            ),
        })),
      ),
    async answersOf(userId, sessionId) {
      const record = (await all(userId)).find((r) => r.sessionId === sessionId);
      return [...(record?.answers ?? [])];
    },
    async unsaved(userId) {
      const stored = await read(userId);
      const inStorage = new Set(
        stored?.flatMap((record) => record.answers.map(({ answer }) => answer.idempotencyKey)),
      );
      return merge(userId, stored).flatMap(({ sessionId, startedAt, answers }) =>
        answers
          .filter((kept) => !kept.saved)
          .map(({ answer }) => ({
            session: { id: sessionId, startedAt },
            answer,
            ...(!inStorage.has(answer.idempotencyKey) && { onlyOnPage: true as const }),
          })),
      );
    },
    async openSession(userId, now) {
      const [latest] = (await all(userId))
        .filter(
          (record) =>
            record.status === 'open' && now.getTime() - startOf(record) <= OFFER_HOURS * HOUR_MS,
        )
        .sort((a, b) => startOf(b) - startOf(a));
      return latest ? { id: latest.sessionId, left: latest.left } : null;
    },
    finish: (userId, sessionId) =>
      update(userId, (records) =>
        change(records, sessionId, (record) => ({ ...record, status: 'finished' })),
      ),
    forgetSaved: (userId) =>
      update(userId, (records) =>
        tidy(
          records.map((record) => ({
            ...record,
            answers: record.answers.filter((kept) => !kept.saved),
          })),
        ),
      ),
  };
}
