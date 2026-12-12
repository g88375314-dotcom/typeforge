/** Tiny async key-value interface with two implementations: IndexedDB (browser) and memory (tests/fallback). */
export const STORES = ['meta', 'profiles', 'models', 'sessions'] as const;
export type StoreName = (typeof STORES)[number];

export interface KV {
  get<T>(store: StoreName, key: string): Promise<T | undefined>;
  put(store: StoreName, key: string, value: unknown): Promise<void>;
  delete(store: StoreName, key: string): Promise<void>;
  /** All [key, value] pairs whose key starts with `prefix` (empty prefix = everything), sorted by key. */
  entries<T>(store: StoreName, prefix?: string): Promise<[string, T][]>;
  clearAll(): Promise<void>;
}

export class MemoryKV implements KV {
  private data = new Map<StoreName, Map<string, unknown>>(STORES.map((s) => [s, new Map()]));
  async get<T>(store: StoreName, key: string) { return this.data.get(store)!.get(key) as T | undefined; }
  async put(store: StoreName, key: string, value: unknown) { this.data.get(store)!.set(key, structuredClone(value)); }
  async delete(store: StoreName, key: string) { this.data.get(store)!.delete(key); }
  async entries<T>(store: StoreName, prefix = ''): Promise<[string, T][]> {
    return [...this.data.get(store)!.entries()].filter(([k]) => k.startsWith(prefix)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, structuredClone(v) as T]);
  }
  async clearAll() { for (const m of this.data.values()) m.clear(); }
}

export class IndexedDbKV implements KV {
  private db: IDBDatabase;
  private constructor(db: IDBDatabase) { this.db = db; }

  static open(name = 'typeforge'): Promise<IndexedDbKV> {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(name, 1);
      req.onupgradeneeded = () => { for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s); };
      req.onsuccess = () => resolve(new IndexedDbKV(req.result));
      req.onerror = () => reject(req.error ?? new Error('IndexedDB unavailable'));
      req.onblocked = () => reject(new Error('IndexedDB blocked by another tab'));
    });
  }

  private run<T>(store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(store, mode);
      const req = fn(tx.objectStore(store));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'));
    });
  }
  get<T>(store: StoreName, key: string) { return this.run<T | undefined>(store, 'readonly', (s) => s.get(key)); }
  async put(store: StoreName, key: string, value: unknown) { await this.run(store, 'readwrite', (s) => s.put(value, key)); }
  async delete(store: StoreName, key: string) { await this.run(store, 'readwrite', (s) => s.delete(key)); }
  async entries<T>(store: StoreName, prefix = ''): Promise<[string, T][]> {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(store, 'readonly');
      const range = prefix ? IDBKeyRange.bound(prefix, prefix + '\uffff') : undefined;
      const out: [string, T][] = [];
      const req = tx.objectStore(store).openCursor(range);
      req.onsuccess = () => { const c = req.result; if (c) { out.push([String(c.key), c.value as T]); c.continue(); } };
      tx.oncomplete = () => resolve(out);
      tx.onerror = () => reject(tx.error);
    });
  }
  async clearAll() {
    await Promise.all(STORES.map((s) => this.run(s, 'readwrite', (st) => st.clear())));
  }
}
