import 'fake-indexeddb/auto';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SubmittedAnswer } from '../../shared/api';
import { createAnswerStore, OFFER_HOURS, type SessionRef } from './answer-store';

// W11-3 AC 1 to 5: the answers in the browser. Two stores on one IDBFactory are two tabs, or the
// same one before and after a reload.

const ME = 'user-1';
const OTHER = 'user-2';
const MORNING: SessionRef = { id: 'session-1', startedAt: '2027-01-01T08:00:00.000Z' };
const NOON: SessionRef = { id: 'session-2', startedAt: '2027-01-01T12:00:00.000Z' };
const SOON = new Date('2027-01-01T12:30:00.000Z');

const answer = (
  key: string,
  exerciseId = `x-${key}`,
  over: Partial<SubmittedAnswer> = {},
): SubmittedAnswer => ({
  idempotencyKey: key,
  exerciseId,
  occurredAt: '2027-01-01T08:01:00.000Z',
  response: { kind: 'text', text: 'sun' },
  attempt: 1,
  hints: 0,
  latencyMs: 900,
  repeat: false,
  ...over,
});
const keysOf = (list: readonly { readonly answer: SubmittedAnswer }[]) =>
  list.map((kept) => kept.answer.idempotencyKey);

/** Everything in the browser's storage as text, whatever its layout. */
async function onDevice(): Promise<string> {
  const done = <T>(request: IDBRequest<T>) =>
    new Promise<T>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('failed'));
    });
  const names = (await indexedDB.databases()).map((database) => database.name);
  if (!names.includes('kizuna-answers')) return '';
  const db = await done(indexedDB.open('kizuna-answers'));
  const all: unknown[] = [];
  for (const name of db.objectStoreNames) {
    const store = db.transaction(name).objectStore(name);
    all.push(await done(store.getAllKeys()), await done(store.getAll()));
  }
  db.close();
  return JSON.stringify(all);
}

beforeEach(() => void vi.stubGlobal('indexedDB', new IDBFactory()));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('kept answers', () => {
  it('are in the browser once `add` resolves, unsaved, and there after a reload', async () => {
    const store = createAnswerStore();
    await store.open(ME, MORNING, 5);
    const given = answer('a');
    expect(await store.add(ME, MORNING, given)).toEqual({ answer: given, kept: true });
    expect(await onDevice()).toContain('"a"');

    const reloaded = createAnswerStore();
    expect(await reloaded.answersOf(ME, MORNING.id)).toEqual([{ answer: given, saved: false }]);
    expect(await reloaded.unsaved(ME)).toEqual([{ session: MORNING, answer: given }]);
  });

  it('keep the order they were given in, also across two tabs', async () => {
    const [one, two] = [createAnswerStore(), createAnswerStore()];
    await one.open(ME, MORNING, 20);
    // Keys that sort in another way than they are given.
    await Promise.all(['z', 'y', 'x'].map((key) => one.add(ME, MORNING, answer(key))));
    await two.add(ME, MORNING, answer('m'));
    await one.add(ME, MORNING, answer('c'));
    await two.add(ME, MORNING, answer('b'));
    for (let i = 0; i < 6; i++) await one.add(ME, MORNING, answer(`a${9 - i}`));
    const order = ['z', 'y', 'x', 'm', 'c', 'b', 'a9', 'a8', 'a7', 'a6', 'a5', 'a4'];
    for (const store of [one, two, createAnswerStore()]) {
      expect(keysOf(await store.answersOf(ME, MORNING.id))).toEqual(order);
      expect(keysOf(await store.unsaved(ME))).toEqual(order);
    }
  });

  it('saved, dropped and the verdict', async () => {
    const store = createAnswerStore();
    await store.open(ME, MORNING, 5);
    for (const key of ['a', 'b', 'c', 'd']) await store.add(ME, MORNING, answer(key));
    await store.setVerdict(ME, MORNING.id, 'a', false);
    await store.settle(ME, MORNING.id, { saved: ['a', 'b'], dropped: ['c'] });
    await store.setVerdict(ME, MORNING.id, 'b', true);

    const reloaded = createAnswerStore();
    expect(await reloaded.answersOf(ME, MORNING.id)).toEqual([
      { answer: answer('a'), saved: true, verdict: false },
      { answer: answer('b'), saved: true, verdict: true },
      { answer: answer('d'), saved: false },
    ]);
    expect(keysOf(await reloaded.unsaved(ME))).toEqual(['d']);
    expect(await onDevice()).not.toContain('"c"');
  });

  it('of several sessions stay apart, and all unsaved ones are found', async () => {
    const store = createAnswerStore();
    await store.open(ME, MORNING, 5);
    await store.add(ME, MORNING, answer('a', 'x1'));
    await store.open(ME, NOON, 5);
    // The same exercise ID in another session is another question.
    expect((await store.add(ME, NOON, answer('b', 'x1'))).answer.repeat).toBe(false);
    await store.add(ME, MORNING, answer('c', 'x2'));
    expect(keysOf(await store.answersOf(ME, MORNING.id))).toEqual(['a', 'c']);
    expect(keysOf(await store.answersOf(ME, NOON.id))).toEqual(['b']);
    const unsaved = await createAnswerStore().unsaved(ME);
    const ofSession = (id: string) => unsaved.filter(({ session }) => session.id === id);
    expect(unsaved).toHaveLength(3);
    expect(keysOf(ofSession(MORNING.id))).toEqual(['a', 'c']);
    expect(ofSession(NOON.id)).toEqual([{ session: NOON, answer: answer('b', 'x1') }]);
  });
});

describe('`repeat`', () => {
  it('is set when another tab has answered the question, and that is what is kept', async () => {
    const [one, two] = [createAnswerStore(), createAnswerStore()];
    await one.open(ME, MORNING, 5);
    await two.open(ME, MORNING, 5);
    await one.add(ME, MORNING, answer('a', 'x1'));
    const second = answer('b', 'x1', { repeat: true });
    expect(await two.add(ME, MORNING, answer('b', 'x1'))).toEqual({ answer: second, kept: true });
    expect((await two.add(ME, MORNING, answer('c', 'x2'))).answer.repeat).toBe(false);
    expect((await one.unsaved(ME)).map((kept) => kept.answer.repeat)).toEqual([false, true, false]);
  });

  it('is also set when the answer of the other tab has been saved', async () => {
    const [one, two] = [createAnswerStore(), createAnswerStore()];
    await one.open(ME, MORNING, 5);
    await one.add(ME, MORNING, answer('a', 'x1'));
    await one.settle(ME, MORNING.id, { saved: ['a'], dropped: [] });
    expect((await two.add(ME, MORNING, answer('b', 'x1'))).answer.repeat).toBe(true);
  });

  it('two tabs at the same moment: only one answer is the first', async () => {
    const [one, two] = [createAnswerStore(), createAnswerStore()];
    await one.open(ME, MORNING, 5);
    const added = await Promise.all([
      one.add(ME, MORNING, answer('a', 'x1')),
      two.add(ME, MORNING, answer('b', 'x1')),
    ]);
    expect(added.map((a) => a.answer.repeat).sort()).toEqual([false, true]);
  });

  it('a second try stays as it is, and a repeat stays a repeat', async () => {
    const store = createAnswerStore();
    await store.open(ME, MORNING, 5);
    await store.add(ME, MORNING, answer('a', 'x1'));
    const second = answer('b', 'x1', { attempt: 2 });
    expect((await store.add(ME, MORNING, second)).answer).toEqual(second);
    const back = answer('c', 'x1', { repeat: true });
    expect((await store.add(ME, MORNING, back)).answer).toEqual(back);
  });

  it('after another tab has finished the session every answer is one, and goes once settled', async () => {
    const [one, two] = [createAnswerStore(), createAnswerStore()];
    await one.open(ME, MORNING, 1);
    await two.open(ME, MORNING, 1);
    await one.add(ME, MORNING, answer('a', 'x1'));
    await one.settle(ME, MORNING.id, { saved: ['a'], dropped: [] });
    await one.finish(ME, MORNING.id);

    const late = answer('late', 'x2', { repeat: true });
    expect(await two.add(ME, MORNING, answer('late', 'x2'))).toEqual({ answer: late, kept: true });
    const secondTry = answer('later', 'x2', { attempt: 2 });
    expect((await two.add(ME, MORNING, secondTry)).answer).toEqual(secondTry);
    expect(keysOf(await createAnswerStore().unsaved(ME))).toEqual(['late', 'later']);
    expect(await two.openSession(ME, SOON)).toBeNull();

    await two.settle(ME, MORNING.id, { saved: ['late', 'later'], dropped: [] });
    expect(await createAnswerStore().unsaved(ME)).toEqual([]);
    expect(await createAnswerStore().answersOf(ME, MORNING.id)).toEqual([]);
    expect(await onDevice()).not.toContain('"late');
  });
});

describe('two learners in one browser (AC 4)', () => {
  it('never see or change each other’s', async () => {
    const [mine, theirs] = [createAnswerStore(), createAnswerStore()];
    await mine.open(ME, MORNING, 5);
    await mine.add(ME, MORNING, answer('a', 'x1'));
    await mine.add(ME, MORNING, answer('b', 'x2'));
    await mine.settle(ME, MORNING.id, { saved: ['a'], dropped: [] });
    const before = await mine.answersOf(ME, MORNING.id);
    expect(before).toHaveLength(2);

    for (const store of [mine, theirs]) {
      expect(await store.answersOf(OTHER, MORNING.id)).toEqual([]);
      expect(await store.unsaved(OTHER)).toEqual([]);
      expect(await store.openSession(OTHER, SOON)).toBeNull();
    }
    await theirs.setVerdict(OTHER, MORNING.id, 'a', false);
    await theirs.settle(OTHER, MORNING.id, { saved: ['b'], dropped: ['a'] });
    await theirs.finish(OTHER, MORNING.id);
    await theirs.forgetSaved(OTHER);
    await theirs.open(OTHER, NOON, 7);
    await theirs.add(OTHER, NOON, answer('c', 'x1'));

    expect(await mine.answersOf(ME, MORNING.id)).toEqual(before);
    expect(keysOf(await mine.unsaved(ME))).toEqual(['b']);
    expect(await mine.openSession(ME, SOON)).toEqual({ id: MORNING.id, left: 5 });
    expect(keysOf(await mine.unsaved(OTHER))).toEqual(['c']);
    expect(await mine.openSession(OTHER, SOON)).toEqual({ id: NOON.id, left: 7 });
  });
});

describe('openSession (AC 5)', () => {
  const at = (ms: number) => new Date(Date.parse(MORNING.startedAt) + ms);
  const LIMIT = 12 * 60 * 60 * 1000;

  it('gives the session with the number left that was told last', async () => {
    const store = createAnswerStore();
    expect(await store.openSession(ME, SOON)).toBeNull();
    await store.open(ME, MORNING, 5);
    await store.open(ME, MORNING, 4);
    expect(await createAnswerStore().openSession(ME, SOON)).toEqual({ id: MORNING.id, left: 4 });
  });

  it('for 12 hours after its start', async () => {
    expect(OFFER_HOURS).toBe(12);
    const store = createAnswerStore();
    await store.open(ME, MORNING, 5);
    expect(await store.openSession(ME, at(LIMIT - 1))).toEqual({ id: MORNING.id, left: 5 });
    expect(await store.openSession(ME, at(LIMIT + 1))).toBeNull();
  });

  it('only the latest, in whatever order they were opened', async () => {
    const first = createAnswerStore();
    await first.open(ME, MORNING, 5);
    await first.open(ME, NOON, 9);
    expect(await first.openSession(ME, SOON)).toEqual({ id: NOON.id, left: 9 });
    // The older one is opened again, by its link.
    await first.open(ME, MORNING, 3);
    expect(await createAnswerStore().openSession(ME, SOON)).toEqual({ id: NOON.id, left: 9 });
  });

  it('none after it is finished, not even if another tab still shows it', async () => {
    const [one, two] = [createAnswerStore(), createAnswerStore()];
    await one.open(ME, MORNING, 2);
    await one.finish(ME, MORNING.id);
    expect(await two.openSession(ME, SOON)).toBeNull();
    await two.open(ME, MORNING, 1);
    expect(await one.openSession(ME, SOON)).toBeNull();
  });

  it('a session replaced by a newer one does not come back when that is finished', async () => {
    const store = createAnswerStore();
    await store.open(ME, MORNING, 5);
    await store.open(ME, NOON, 9);
    await store.finish(ME, NOON.id);
    expect(await store.openSession(ME, SOON)).toBeNull();
    expect(await createAnswerStore().openSession(ME, SOON)).toBeNull();
  });
});

describe('what is deleted', () => {
  it('finish: the saved answers at once, the unsaved ones when they are settled', async () => {
    const store = createAnswerStore();
    await store.open(ME, MORNING, 3);
    for (const key of ['a', 'b', 'c']) await store.add(ME, MORNING, answer(key));
    await store.settle(ME, MORNING.id, { saved: ['a'], dropped: [] });
    await store.finish(ME, MORNING.id);
    expect(await onDevice()).not.toContain('"a"');
    expect(await createAnswerStore().unsaved(ME)).toEqual([
      { session: MORNING, answer: answer('b') },
      { session: MORNING, answer: answer('c') },
    ]);

    await store.settle(ME, MORNING.id, { saved: ['b'], dropped: ['c'] });
    expect(await store.unsaved(ME)).toEqual([]);
    expect(await store.answersOf(ME, MORNING.id)).toEqual([]);
    const text = await onDevice();
    expect(text).not.toContain('"b"');
    expect(text).not.toContain('"c"');
  });

  it('forgetSaved: the saved answers of all sessions, nothing else', async () => {
    const store = createAnswerStore();
    await store.open(ME, MORNING, 3);
    for (const key of ['a', 'b']) await store.add(ME, MORNING, answer(key));
    await store.open(ME, NOON, 8);
    for (const key of ['c', 'd']) await store.add(ME, NOON, answer(key));
    await store.settle(ME, MORNING.id, { saved: ['a'], dropped: [] });
    await store.settle(ME, NOON.id, { saved: ['c'], dropped: [] });
    await store.forgetSaved(ME);

    const text = await onDevice();
    expect(text).not.toContain('"a"');
    expect(text).not.toContain('"c"');
    const reloaded = createAnswerStore();
    expect(keysOf(await reloaded.unsaved(ME)).sort()).toEqual(['b', 'd']);
    expect(keysOf(await reloaded.answersOf(ME, NOON.id))).toEqual(['d']);
    expect(await reloaded.openSession(ME, SOON)).toEqual({ id: NOON.id, left: 8 });
  });
});

/** From now on the disk is full: writing throws, or the transaction fails afterwards. */
const fullDisk = {
  throws: () => {
    for (const method of ['put', 'add'] as const)
      vi.spyOn(IDBObjectStore.prototype, method).mockImplementation(() => {
        throw new DOMException('full', 'QuotaExceededError');
      });
  },
  aborts: () => {
    for (const method of ['put', 'add'] as const) {
      const write = IDBObjectStore.prototype[method];
      vi.spyOn(IDBObjectStore.prototype, method).mockImplementation(function (
        this: IDBObjectStore,
        ...args: Parameters<typeof write>
      ) {
        const request = write.apply(this, args);
        this.transaction.abort();
        return request;
      });
    }
  },
};

describe('without storage (AC 6)', () => {
  it.each([
    ['no indexedDB', () => void vi.stubGlobal('indexedDB', undefined)],
    [
      'indexedDB refuses to open',
      () =>
        void vi.spyOn(IDBFactory.prototype, 'open').mockImplementation(() => {
          throw new DOMException('no', 'SecurityError');
        }),
    ],
    ['a full disk', fullDisk.throws],
    ['a full disk, noticed late', fullDisk.aborts],
  ])('%s: everything works for this page, and `kept` is false', async (_name, breakStorage) => {
    breakStorage();
    const store = createAnswerStore();
    await store.open(ME, MORNING, 4);
    expect(await store.openSession(ME, SOON)).toEqual({ id: MORNING.id, left: 4 });
    expect(await store.add(ME, MORNING, answer('a', 'x1'))).toEqual({
      answer: answer('a', 'x1'),
      kept: false,
    });
    const again = answer('b', 'x1', { repeat: true });
    expect(await store.add(ME, MORNING, answer('b', 'x1'))).toEqual({ answer: again, kept: false });
    await store.add(ME, MORNING, answer('c'));
    await store.setVerdict(ME, MORNING.id, 'a', true);
    await store.settle(ME, MORNING.id, { saved: ['a'], dropped: ['c'] });
    expect(await store.answersOf(ME, MORNING.id)).toEqual([
      { answer: answer('a', 'x1'), saved: true, verdict: true },
      { answer: again, saved: false },
    ]);
    expect(await store.unsaved(ME)).toEqual([
      { session: MORNING, answer: again, onlyOnPage: true },
    ]);
    expect(await store.unsaved(OTHER)).toEqual([]);

    await store.forgetSaved(ME);
    expect(keysOf(await store.answersOf(ME, MORNING.id))).toEqual(['b']);
    await store.finish(ME, MORNING.id);
    expect(await store.openSession(ME, SOON)).toBeNull();
    expect(keysOf(await store.unsaved(ME))).toEqual(['b']);
    await store.settle(ME, MORNING.id, { saved: ['b'], dropped: [] });
    expect(await store.unsaved(ME)).toEqual([]);
    expect(await store.answersOf(ME, MORNING.id)).toEqual([]);
  });

  it.each(Object.entries(fullDisk))(
    'a disk that fills up in the middle (%s): nothing on this page is lost or sent again',
    async (_name, fill) => {
      const store = createAnswerStore();
      await store.open(ME, MORNING, 4);
      expect((await store.add(ME, MORNING, answer('a', 'x1'))).kept).toBe(true);
      fill();
      expect(await store.add(ME, MORNING, answer('b', 'x1'))).toEqual({
        answer: answer('b', 'x1', { repeat: true }),
        kept: false,
      });
      expect(keysOf(await store.answersOf(ME, MORNING.id))).toEqual(['a', 'b']);
      expect(keysOf(await store.unsaved(ME))).toEqual(['a', 'b']);
      await store.settle(ME, MORNING.id, { saved: ['a', 'b'], dropped: [] });
      expect(await store.unsaved(ME)).toEqual([]);
      expect((await store.answersOf(ME, MORNING.id)).map((kept) => kept.saved)).toEqual([
        true,
        true,
      ]);
    },
  );
});
