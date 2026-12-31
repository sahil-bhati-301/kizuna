// The browser's own storage (IndexedDB) for content files. Nothing here rejects: without storage,
// or when it is full or broken, reads find nothing and writes do nothing.

const DB_NAME = 'kizuna-content';
const FILES = 'files';
/** Some browsers never answer an open request; study must not wait for them. */
const OPEN_TIMEOUT_MS = 2_000;

export interface FileStore {
  get(key: string): Promise<string | undefined>;
  put(key: string, text: string): Promise<void>;
  remove(key: string): Promise<void>;
  /** Removes every file not in `keys`. */
  keepOnly(keys: ReadonlySet<string>): Promise<void>;
}

const done = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    // Throws at once where storage is switched off.
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(FILES);
    done(request).then(resolve, reject);
    setTimeout(() => reject(new Error('storage does not answer')), OPEN_TIMEOUT_MS);
  });
}

export function createFileStore(): FileStore {
  let db: Promise<IDBDatabase> | undefined;

  const connect = async () => {
    const opened = await openDb();
    // The browser may close it, for example after a long time in the background.
    opened.onclose = () => (db = undefined);
    return opened;
  };

  /** Runs `use` in one transaction and waits until it is saved; undefined on any failure. */
  async function run<T>(
    mode: IDBTransactionMode,
    use: (files: IDBObjectStore) => Promise<T>,
  ): Promise<T | undefined> {
    try {
      const tx = (await (db ??= connect())).transaction(FILES, mode);
      const saved = new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        // A full disk shows up here, not at the request.
        tx.onabort = () => reject(tx.error);
      });
      const [result] = await Promise.all([use(tx.objectStore(FILES)), saved]);
      return result;
    } catch {
      return undefined;
    }
  }

  return {
    async get(key) {
      const text: unknown = await run('readonly', (files) => done(files.get(key)));
      return typeof text === 'string' ? text : undefined;
    },
    async put(key, text) {
      await run('readwrite', (files) => done(files.put(text, key)));
    },
    async remove(key) {
      await run('readwrite', (files) => done(files.delete(key)));
    },
    async keepOnly(keys) {
      await run('readwrite', async (files) => {
        for (const key of await done(files.getAllKeys()))
          if (!keys.has(String(key))) files.delete(key);
      });
    },
  };
}
