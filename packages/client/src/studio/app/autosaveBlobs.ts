/** Where autosave keeps binary blobs next to its JSON slot; all calls are async and may reject. */
export interface BlobBackend {
  save(key: string, blobs: Record<string, Uint8Array>): Promise<void>;
  load(key: string): Promise<Record<string, Uint8Array> | null>;
  clear(key: string): Promise<void>;
}

const DB_NAME = 'astrolabe.autosave';
const STORE = 'blobs';

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

/** IndexedDB-backed blobs, or null when the runtime has no IndexedDB. */
export function indexedDbBlobBackend(): BlobBackend | null {
  let idb: IDBFactory | undefined;
  try {
    idb = typeof globalThis !== 'undefined' ? globalThis.indexedDB : undefined;
  } catch {
    idb = undefined;
  }
  if (!idb) return null;
  const factory = idb;
  const open = async (): Promise<IDBDatabase> => {
    const req = factory.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    return request(req);
  };
  const run = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const db = await open();
    try {
      const tx = db.transaction(STORE, mode, { durability: mode === 'readwrite' ? 'strict' : 'default' });
      // A write request can succeed before its transaction commits, or the commit can still fail.
      const committed = mode === 'readonly' ? undefined : new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
      });
      const [result] = await Promise.all([request(fn(tx.objectStore(STORE))), committed]);
      return result;
    } finally {
      db.close();
    }
  };
  return {
    save: async (key, blobs) => void (await run('readwrite', (s) => s.put(blobs, key))),
    load: async (key) => ((await run('readonly', (s) => s.get(key))) as Record<string, Uint8Array> | undefined) ?? null,
    clear: async (key) => void (await run('readwrite', (s) => s.delete(key))),
  };
}
