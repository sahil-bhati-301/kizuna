import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createStorage, done } from './index';

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const put = (value: string) => async (store: IDBObjectStore) => done(store.put(value, 'k'));

it('opens again some time after it could not be opened', async () => {
  const works = indexedDB;
  const open = vi.fn(() => ({}));
  vi.stubGlobal('indexedDB', { open });
  const storage = createStorage('test', 'things');
  const first = expect(storage.run('readwrite', put('a'))).rejects.toThrow('does not answer');
  await vi.advanceTimersByTimeAsync(2_000);
  await first;
  vi.stubGlobal('indexedDB', works);
  await expect(storage.run('readwrite', put('a'))).rejects.toThrow('does not answer');
  expect(open).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(30_001);
  expect(await storage.run('readwrite', put('a'))).toBe('k');
});

it('gives up when another tab holds the storage, and works again afterwards', async () => {
  const [one, two] = [createStorage('test', 'things'), createStorage('test', 'things')];
  await one.run('readwrite', put('a'));
  await two.run('readonly', async (store) => done(store.get('k')));
  let held = true;
  const holding = one
    .run('readwrite', async (store) => {
      while (held) await done(store.get('k'));
    })
    .catch(() => undefined);
  const waiting = expect(two.run('readwrite', put('b'))).rejects.toBeTruthy();
  await vi.advanceTimersByTimeAsync(5_000);
  await waiting;
  held = false;
  await holding;
  expect(await two.run('readwrite', put('c'))).toBe('k');
});
