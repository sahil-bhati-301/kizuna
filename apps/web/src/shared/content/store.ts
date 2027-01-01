import { createStorage, done } from '../storage';

// The browser's own storage (IndexedDB) for content files. Nothing here rejects: without storage,
// or when it is full or broken, reads find nothing and writes do nothing.

export interface FileStore {
  get(key: string): Promise<string | undefined>;
  put(key: string, text: string): Promise<void>;
  remove(key: string): Promise<void>;
  /** Removes every file not in `keys`. */
  keepOnly(keys: ReadonlySet<string>): Promise<void>;
}

export function createFileStore(): FileStore {
  const storage = createStorage('kizuna-content', 'files');
  const run = <T>(mode: IDBTransactionMode, use: (files: IDBObjectStore) => Promise<T>) =>
    storage.run(mode, use).catch(() => undefined);

  return {
    async get(key) {
      const text: unknown = await run('readonly', (files) => done(files.get(key)));
      return typeof text === 'string' ? text : undefined;
    },
    async put(key, text) {
      await run('readwrite', async (files) => done(files.put(text, key)));
    },
    async remove(key) {
      await run('readwrite', async (files) => done(files.delete(key)));
    },
    async keepOnly(keys) {
      await run('readwrite', async (files) => {
        for (const key of await done(files.getAllKeys()))
          if (!keys.has(String(key))) files.delete(key);
      });
    },
  };
}
