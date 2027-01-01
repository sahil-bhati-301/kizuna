// The browser's own storage (IndexedDB). Without it, or when it is full or broken, `run` rejects;
// the callers decide what to do then.

/** Some browsers never answer an open request; study must not wait for them. */
const OPEN_TIMEOUT_MS = 2_000;

export interface Storage {
  /** Runs `use` in one transaction and resolves once it is saved. `use` waits for requests only. */
  run<T>(mode: IDBTransactionMode, use: (store: IDBObjectStore) => Promise<T>): Promise<T>;
}

export const done = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

function openDb(
  name: string,
  storeName: string,
  options?: IDBObjectStoreParameters,
): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    // Throws at once where storage is switched off.
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName, options);
    done(request).then(resolve, reject);
    setTimeout(() => reject(new Error('storage does not answer')), OPEN_TIMEOUT_MS);
  });
}

/** A database with one object store, opened at the first use. */
export function createStorage(
  name: string,
  storeName: string,
  options?: IDBObjectStoreParameters,
): Storage {
  let db: Promise<IDBDatabase> | undefined;

  const connect = async () => {
    const opened = await openDb(name, storeName, options);
    // The browser may close it, for example after a long time in the background.
    opened.onclose = () => (db = undefined);
    return opened;
  };

  return {
    async run(mode, use) {
      const tx = (await (db ??= connect())).transaction(storeName, mode);
      const saved = new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        // A full disk shows up here, not at the request.
        tx.onabort = () => reject(tx.error ?? new Error('not saved'));
      });
      const used = use(tx.objectStore(storeName)).catch((error: unknown) => {
        // All or nothing, also when a request could not even be made.
        try {
          tx.abort();
        } catch {
          // It has ended already.
        }
        throw error;
      });
      const [result] = await Promise.all([used, saved]);
      return result;
    },
  };
}
