import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiStatusError, type AnswerOutcome, type SubmittedAnswer } from '../../shared/api';
import { AnswerOutbox } from './answer-outbox';
import type { AnswerStore, SessionRef } from './answer-store';

// W11-3 AC 1, 3, 4: what is sent, when, and what becomes of it.

const ME = 'user-1';
const S1: SessionRef = { id: 's1', startedAt: '2027-01-01T08:00:00.000Z' };
const S2: SessionRef = { id: 's2', startedAt: '2027-01-01T12:00:00.000Z' };
const IDLE = { pending: 0, failing: false, signedOut: false, kept: true, lost: 0 };

const answer = (key: string): SubmittedAnswer => ({
  idempotencyKey: key,
  exerciseId: `x-${key}`,
  occurredAt: '2027-01-01T08:00:00.000Z',
  response: { kind: 'dont_know' },
  attempt: 1,
  hints: 0,
  latencyMs: 1,
  repeat: false,
});
const recorded = ({ idempotencyKey, exerciseId }: SubmittedAnswer): AnswerOutcome => ({
  status: 'recorded',
  idempotencyKey,
  exerciseId,
  correct: true,
  accepted: [],
  stage: 'learning',
  reviewAt: '2027-01-02T08:00:00.000Z',
});
const offline = () => new TypeError('offline');

interface Row {
  readonly userId: string;
  readonly session: SessionRef;
  readonly answer: SubmittedAnswer;
  saved: boolean;
}
/** The browser's storage in memory. What the outbox does not need does nothing. */
function fakeStore() {
  const rows: Row[] = [];
  const nothing = async () => {};
  const store = {
    rows,
    open: nothing,
    setVerdict: nothing,
    finish: nothing,
    forgetSaved: nothing,
    answersOf: async () => [],
    openSession: async () => null,
    add: vi.fn<AnswerStore['add']>(async (userId, session, given) => {
      rows.push({ userId, session, answer: given, saved: false });
      return { answer: given, kept: true };
    }),
    settle: vi.fn<AnswerStore['settle']>(async (userId, sessionId, { saved, dropped }) => {
      for (const row of [...rows]) {
        if (row.userId !== userId || row.session.id !== sessionId) continue;
        if (saved.includes(row.answer.idempotencyKey)) row.saved = true;
        if (dropped.includes(row.answer.idempotencyKey)) rows.splice(rows.indexOf(row), 1);
      }
    }),
    unsaved: async (userId: string) =>
      rows
        .filter((row) => row.userId === userId && !row.saved)
        .map(({ session, answer: given }) => ({ session, answer: given })),
  } satisfies AnswerStore & { rows: Row[] };
  return store;
}
type Send = (sessionId: string, answers: SubmittedAnswer[]) => Promise<AnswerOutcome[]>;
const sender = () => vi.fn<Send>(async (_sessionId, batch) => batch.map(recorded));
/** The keys of each request. */
const keys = (send: ReturnType<typeof sender>) =>
  send.mock.calls.map(([, batch]) => batch.map((a) => a.idempotencyKey));
const gate = <T = void>() => {
  let open!: (value: T) => void;
  const opened = new Promise<T>((resolve) => (open = resolve));
  return { open, opened };
};
/** Everything that can happen now happens; no time passes. */
const settled = () => vi.advanceTimersByTimeAsync(0);
const after = (ms: number) => vi.advanceTimersByTimeAsync(ms);

let store: ReturnType<typeof fakeStore>;
let send: ReturnType<typeof sender>;
let boxes: AnswerOutbox[];
const outboxOf = (userId = ME, sendWith: Send = send) => {
  const outbox = new AnswerOutbox({ userId, store, send: sendWith });
  boxes.push(outbox);
  return outbox;
};
const stored = (...list: readonly [SessionRef, string][]) => {
  for (const [session, key] of list)
    store.rows.push({ userId: ME, session, answer: answer(key), saved: false });
};
const savedKeys = () =>
  store.rows.filter((row) => row.saved).map((row) => row.answer.idempotencyKey);
const unsavedKeys = async () => (await store.unsaved(ME)).map((u) => u.answer.idempotencyKey);

beforeEach(() => {
  vi.useFakeTimers();
  store = fakeStore();
  send = sender();
  boxes = [];
});
afterEach(() => {
  for (const box of boxes) box.stop();
  vi.useRealTimers();
});

describe('add', () => {
  it('counts at once, is stored, and only then sent', async () => {
    const storage = gate();
    const add = store.add.getMockImplementation()!;
    store.add.mockImplementation(async (...args) => {
      await storage.opened;
      return add(...args);
    });
    const outbox = outboxOf();
    expect(outbox.getStatus()).toEqual(IDLE);
    outbox.add(S1, answer('a'));
    expect(outbox.getStatus().pending).toBe(1);
    expect(outbox.pendingOf('s1')).toBe(1);
    expect(outbox.pendingOf('s2')).toBe(0);
    await settled();
    expect(store.add).toHaveBeenCalledWith(ME, S1, answer('a'));
    expect(send).not.toHaveBeenCalled();

    storage.open();
    await settled();
    expect(send.mock.calls).toEqual([['s1', [answer('a')]]]);
    expect(savedKeys()).toEqual(['a']);
    expect(outbox.getStatus()).toEqual(IDLE);
    expect(outbox.pendingOf('s1')).toBe(0);
  });

  it('sends the answer as the store returned it, also when it is sent again', async () => {
    const repeated = { ...answer('a'), repeat: true };
    store.add.mockResolvedValue({ answer: repeated, kept: true });
    send.mockRejectedValueOnce(offline());
    outboxOf().add(S1, answer('a'));
    await after(1000);
    expect(send.mock.calls).toEqual([
      ['s1', [repeated]],
      ['s1', [repeated]],
    ]);
  });

  it('one request at a time: what came meanwhile goes together after it', async () => {
    const reply = gate();
    send.mockImplementationOnce(async (_id, batch) => {
      await reply.opened;
      return batch.map(recorded);
    });
    const outbox = outboxOf();
    outbox.add(S1, answer('a'));
    await settled();
    outbox.add(S1, answer('b'));
    outbox.add(S1, answer('c'));
    await settled();
    expect(keys(send)).toEqual([['a']]);
    expect(outbox.getStatus().pending).toBe(3);
    reply.open();
    await settled();
    expect(keys(send)).toEqual([['a'], ['b', 'c']]);
    expect(outbox.getStatus()).toEqual(IDLE);
  });

  it('keeps the order when the storage is slow with the first one', async () => {
    const storage = gate();
    const add = store.add.getMockImplementation()!;
    store.add.mockImplementationOnce(async (...args) => {
      await storage.opened;
      return add(...args);
    });
    const outbox = outboxOf();
    outbox.add(S1, answer('a'));
    outbox.add(S1, answer('b'));
    await settled();
    storage.open();
    await settled();
    expect(keys(send).flat()).toEqual(['a', 'b']);
  });

  it('`kept` is false while an answer is only on this page', async () => {
    store.add.mockImplementation(async (_user, _session, given) => ({
      answer: given,
      kept: given.idempotencyKey !== 'b',
    }));
    send.mockRejectedValue(offline());
    const outbox = outboxOf();
    outbox.add(S1, answer('a'));
    await settled();
    expect(outbox.getStatus()).toMatchObject({ pending: 1, kept: true });
    outbox.add(S1, answer('b'));
    await settled();
    expect(outbox.getStatus()).toMatchObject({ pending: 2, kept: false });
    send.mockImplementation(async (_id, batch) => batch.map(recorded));
    await outbox.flush();
    expect(keys(send).at(-1)).toEqual(['a', 'b']);
    expect(outbox.getStatus()).toEqual(IDLE);
  });
});

describe('trying again', () => {
  it('after 1, 2, 4, 8, 16, 30 and 30 seconds with the same keys, and from 1 again later', async () => {
    send.mockRejectedValue(offline());
    const outbox = outboxOf();
    outbox.add(S1, answer('a'));
    await settled();
    expect(outbox.getStatus()).toEqual({ ...IDLE, pending: 1, failing: true });
    let calls = 1;
    for (const seconds of [1, 2, 4, 8, 16, 30, 30]) {
      await after(seconds * 1000 - 1);
      expect(send).toHaveBeenCalledTimes(calls);
      await after(1);
      expect(send).toHaveBeenCalledTimes(++calls);
    }
    send.mockImplementation(async (_id, batch) => batch.map(recorded));
    await after(30_000);
    expect(keys(send)).toEqual(Array.from({ length: 9 }, () => ['a']));
    expect(outbox.getStatus()).toEqual(IDLE);

    send.mockClear();
    send.mockRejectedValueOnce(new ApiStatusError(503));
    outbox.add(S1, answer('b'));
    await settled();
    await after(999);
    expect(send).toHaveBeenCalledTimes(1);
    await after(1);
    expect(send).toHaveBeenCalledTimes(2);
    expect(outbox.getStatus()).toEqual(IDLE);
  });

  it('an answer given while waiting does not send by itself, but goes along', async () => {
    send.mockRejectedValueOnce(offline());
    const outbox = outboxOf();
    outbox.add(S1, answer('a'));
    await settled();
    outbox.add(S1, answer('b'));
    await after(999);
    expect(send).toHaveBeenCalledTimes(1);
    expect(await unsavedKeys()).toEqual(['a', 'b']);
    await after(1);
    expect(keys(send)).toEqual([['a'], ['a', 'b']]);
  });

  it('flush does not wait, and resolves when the round is over, also when it fails', async () => {
    send.mockRejectedValue(offline());
    const outbox = outboxOf();
    await outbox.flush();
    expect(send).not.toHaveBeenCalled();
    outbox.add(S1, answer('a'));
    await settled();
    await outbox.flush();
    expect(send).toHaveBeenCalledTimes(2);
    expect(outbox.getStatus()).toMatchObject({ pending: 1, failing: true });
    send.mockImplementation(async (_id, batch) => batch.map(recorded));
    await outbox.flush();
    expect(outbox.getStatus()).toEqual(IDLE);
    // The timers of the failed rounds are gone.
    await after(120_000);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('flush waits for an answer that is just being stored, and for the request on its way', async () => {
    const reply = gate();
    send.mockImplementationOnce(async (_id, batch) => {
      await reply.opened;
      return batch.map(recorded);
    });
    const outbox = outboxOf();
    outbox.add(S1, answer('a'));
    const done = vi.fn();
    void outbox.flush().then(done);
    await settled();
    expect(keys(send)).toEqual([['a']]);
    expect(done).not.toHaveBeenCalled();
    reply.open();
    await settled();
    expect(done).toHaveBeenCalledTimes(1);
    expect(outbox.getStatus().pending).toBe(0);
  });
});

describe('sync', () => {
  it('sends what an earlier visit left, of every session, one session per request', async () => {
    stored([S1, 'a'], [S2, 'b'], [S1, 'c']);
    const outbox = outboxOf();
    const outcomes: [string, string][] = [];
    outbox.onOutcome((id, outcome) => outcomes.push([id, outcome.idempotencyKey]));
    await outbox.sync();
    const requests = send.mock.calls.map(([id, batch]) => [id, batch.map((a) => a.idempotencyKey)]);
    expect(requests).toHaveLength(2);
    expect(requests).toEqual(
      expect.arrayContaining([
        ['s1', ['a', 'c']],
        ['s2', ['b']],
      ]),
    );
    expect(outcomes).toHaveLength(3);
    expect(outcomes).toEqual(
      expect.arrayContaining([
        ['s1', 'a'],
        ['s1', 'c'],
        ['s2', 'b'],
      ]),
    );
    expect(savedKeys()).toEqual(['a', 'b', 'c']);
    expect(outbox.getStatus()).toEqual(IDLE);
  });

  it('counts them per session while they wait', async () => {
    stored([S1, 'a'], [S2, 'b'], [S1, 'c']);
    send.mockRejectedValue(offline());
    const outbox = outboxOf();
    await outbox.sync();
    expect(outbox.getStatus()).toEqual({ ...IDLE, pending: 3, failing: true });
    expect([outbox.pendingOf('s1'), outbox.pendingOf('s2')]).toEqual([2, 1]);
  });

  it('sends at most 50 in one request, in order', async () => {
    const all = Array.from({ length: 120 }, (_, i) => `k${i}`);
    stored(...all.map((key): [SessionRef, string] => [S1, key]));
    let running = 0;
    let most = 0;
    send.mockImplementation(async (_id, batch) => {
      most = Math.max(most, ++running);
      await Promise.resolve();
      running--;
      return batch.map(recorded);
    });
    await outboxOf().sync();
    expect(keys(send).map((batch) => batch.length)).toEqual([50, 50, 20]);
    expect(keys(send).flat()).toEqual(all);
    expect(most).toBe(1);
  });

  it('takes nothing twice, neither what is on its way nor in two calls', async () => {
    const reply = gate();
    send.mockImplementationOnce(async (_id, batch) => {
      await reply.opened;
      return batch.map(recorded);
    });
    const outbox = outboxOf();
    outbox.add(S1, answer('a'));
    await settled();
    const calls = Promise.all([outbox.sync(), outbox.sync()]);
    await settled();
    expect(outbox.getStatus().pending).toBe(1);
    reply.open();
    await settled();
    await calls;
    expect(keys(send)).toEqual([['a']]);
    expect(outbox.getStatus()).toEqual(IDLE);
  });

  it('tries at once instead of waiting', async () => {
    send.mockRejectedValueOnce(offline());
    const outbox = outboxOf();
    outbox.add(S1, answer('a'));
    await settled();
    await outbox.sync();
    expect(keys(send)).toEqual([['a'], ['a']]);
    await after(60_000);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('a session that fails does not hold up another one', async () => {
    stored([S1, 'a'], [S2, 'b']);
    send.mockImplementation(async (id, batch) => {
      if (id === 's1') throw new ApiStatusError(500);
      return batch.map(recorded);
    });
    const outbox = outboxOf();
    await outbox.sync();
    expect(savedKeys()).toEqual(['b']);
    expect(outbox.getStatus()).toEqual({ ...IDLE, pending: 1, failing: true });
    send.mockImplementation(async (_id, batch) => batch.map(recorded));
    await after(1000);
    expect(keys(send).at(-1)).toEqual(['a']);
    expect(outbox.getStatus()).toEqual(IDLE);
  });
});

describe('refused for good', () => {
  it.each([400, 404, 410])('%i for one answer: dropped and told', async (status) => {
    send.mockRejectedValueOnce(new ApiStatusError(status));
    const outbox = outboxOf();
    outbox.add(S1, answer('a'));
    await after(60_000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(store.settle.mock.calls.flatMap(([, , change]) => change.dropped)).toEqual(['a']);
    expect(store.rows).toEqual([]);
    expect(outbox.getStatus()).toEqual({ ...IDLE, lost: 1 });
    outbox.dismissLost();
    expect(outbox.getStatus()).toEqual(IDLE);
  });

  it.each([404, 410])('%i for several: all of that session, no other', async (status) => {
    stored([S1, 'a'], [S1, 'b'], [S2, 'c']);
    send.mockImplementation(async (id, batch) => {
      if (id === 's1') throw new ApiStatusError(status);
      return batch.map(recorded);
    });
    const outbox = outboxOf();
    await outbox.sync();
    expect(send).toHaveBeenCalledTimes(2);
    expect(store.rows.map((row) => [row.answer.idempotencyKey, row.saved])).toEqual([['c', true]]);
    expect(outbox.getStatus()).toEqual({ ...IDLE, lost: 2 });
  });

  it('400 for several: they go one by one, and only the bad one is lost', async () => {
    stored([S1, 'a'], [S1, 'bad'], [S1, 'c']);
    send.mockImplementation(async (_id, batch) => {
      if (batch.some((a) => a.idempotencyKey === 'bad')) throw new ApiStatusError(400);
      return batch.map(recorded);
    });
    const outbox = outboxOf();
    await outbox.sync();
    expect(keys(send)).toEqual([['a', 'bad', 'c'], ['a'], ['bad'], ['c']]);
    expect(savedKeys()).toEqual(['a', 'c']);
    expect(store.rows).toHaveLength(2);
    expect(outbox.getStatus()).toEqual({ ...IDLE, lost: 1 });
  });

  it('a rejected outcome: dropped and told, and the listeners hear of it', async () => {
    stored([S1, 'a'], [S1, 'b']);
    const rejected: AnswerOutcome = {
      status: 'rejected',
      idempotencyKey: 'a',
      exerciseId: 'x-a',
      reason: 'unknown_exercise',
    };
    send.mockResolvedValueOnce([rejected, recorded(answer('b'))]);
    const outbox = outboxOf();
    const heard = vi.fn();
    const silent = vi.fn();
    outbox.onOutcome(heard);
    outbox.onOutcome(silent)();
    await outbox.sync();
    expect(heard.mock.calls).toEqual([
      ['s1', rejected],
      ['s1', recorded(answer('b'))],
    ]);
    expect(silent).not.toHaveBeenCalled();
    expect(store.rows.map((row) => [row.answer.idempotencyKey, row.saved])).toEqual([['b', true]]);
    expect(outbox.getStatus()).toEqual({ ...IDLE, lost: 1 });
  });
});

describe('signed out (AC 4)', () => {
  it('401 keeps the answers and waits for sync, which sends them with the same keys', async () => {
    stored([S1, 'a'], [S1, 'b']);
    send.mockRejectedValueOnce(new ApiStatusError(401));
    const outbox = outboxOf();
    await outbox.sync();
    expect(outbox.getStatus()).toMatchObject({ pending: 2, signedOut: true, lost: 0 });
    expect(await unsavedKeys()).toEqual(['a', 'b']);
    await after(600_000);
    expect(send).toHaveBeenCalledTimes(1);
    await outbox.sync();
    expect(keys(send)).toEqual([
      ['a', 'b'],
      ['a', 'b'],
    ]);
    expect(savedKeys()).toEqual(['a', 'b']);
    expect(outbox.getStatus()).toEqual(IDLE);
  });

  it('another learner never sends or counts them; the first one does when back', async () => {
    stored([S1, 'a']);
    const other = outboxOf('user-2');
    await other.sync();
    expect(send).not.toHaveBeenCalled();
    expect(other.getStatus()).toEqual(IDLE);
    other.add(S2, answer('b'));
    await settled();
    expect(keys(send)).toEqual([['b']]);
    other.stop();
    await outboxOf(ME).sync();
    expect(keys(send)).toEqual([['b'], ['a']]);
  });
});

describe('two tabs on one storage (AC 3)', () => {
  it('both may send the same answer, with the same key; nothing is lost or waits for ever', async () => {
    const reply = gate();
    const slow = vi.fn<Send>(async (_id, batch) => {
      await reply.opened;
      return batch.map((a) => ({ ...recorded(a), status: 'duplicate' }) as AnswerOutcome);
    });
    const one = outboxOf(ME, slow);
    const two = outboxOf();
    one.add(S1, answer('a'));
    await settled();
    await two.sync();
    expect(send.mock.calls).toEqual([['s1', [answer('a')]]]);
    reply.open();
    await settled();
    expect(slow.mock.calls).toEqual(send.mock.calls);
    expect(savedKeys()).toEqual(['a']);
    for (const box of [one, two]) expect(box.getStatus()).toEqual(IDLE);
  });

  it('what one tab cannot send the other one does, and then neither waits', async () => {
    const broken = vi.fn<Send>().mockRejectedValue(offline());
    const one = outboxOf(ME, broken);
    const two = outboxOf();
    one.add(S1, answer('a'));
    await settled();
    two.add(S1, answer('b'));
    await settled();
    await two.sync();
    expect(savedKeys().sort()).toEqual(['a', 'b']);
    expect(two.getStatus()).toEqual(IDLE);
    broken.mockImplementation(async (_id, batch) => batch.map(recorded));
    await one.sync();
    expect(one.getStatus()).toEqual(IDLE);
    expect(store.rows).toHaveLength(2);
  });
});

describe('the rest of the interface', () => {
  it('the status is the same object while nothing changes, and listeners hear of changes', async () => {
    send.mockRejectedValue(offline());
    const outbox = outboxOf();
    expect(outbox.getStatus()).toBe(outbox.getStatus());
    const seen: number[] = [];
    const stopListening = outbox.subscribe(() => seen.push(outbox.getStatus().pending));
    outbox.add(S1, answer('a'));
    await settled();
    expect(seen[0]).toBe(1);
    const waiting = outbox.getStatus();
    expect(outbox.getStatus()).toBe(waiting);
    stopListening();
    const heard = seen.length;
    outbox.add(S1, answer('b'));
    await settled();
    expect(seen).toHaveLength(heard);
    expect(outbox.getStatus()).not.toBe(waiting);
  });

  it('stop: no retry and no further request, and the answers stay stored', async () => {
    send.mockRejectedValueOnce(offline());
    const failing = outboxOf();
    failing.add(S1, answer('a'));
    await settled();
    failing.stop();
    await after(600_000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(await unsavedKeys()).toEqual(['a']);

    store = fakeStore();
    send.mockClear();
    const reply = gate();
    send.mockImplementationOnce(async (_id, batch) => {
      await reply.opened;
      return batch.map(recorded);
    });
    const busy = outboxOf();
    busy.add(S1, answer('b'));
    await settled();
    busy.add(S1, answer('c'));
    await settled();
    busy.stop();
    reply.open();
    await after(600_000);
    expect(keys(send)).toEqual([['b']]);
    expect(await unsavedKeys()).toContain('c');
  });
});
