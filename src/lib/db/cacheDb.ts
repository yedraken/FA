// Disposable key-value cache (scan checkpoints, per-page figure scans, Vision verdicts).
// It lives in its own IndexedDB database so the main study database never needs a migration for it,
// it is never part of backups or sync, and clearing it can't lose study data. When IndexedDB is missing
// (tests, private windows that block it) it falls back to an in-memory map.

const DB_NAME = "mqb-cache";
const STORE = "kv";

interface Entry<T = unknown> {
  key: string;
  value: T;
  updatedAt: number;
}

const memory = new Map<string, Entry>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

function openCacheDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") return resolve(null);
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) {
          const os = req.result.createObjectStore(STORE, { keyPath: "key" });
          os.createIndex("updatedAt", "updatedAt", { unique: false });
        }
      };
      req.onsuccess = () => {
        req.result.onversionchange = () => {
          req.result.close();
          dbPromise = null;
        };
        resolve(req.result);
      };
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function done<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function cacheGet<T>(key: string, maxAgeMs?: number): Promise<T | undefined> {
  const db = await openCacheDb();
  let entry: Entry<T> | undefined;
  if (db) {
    try {
      entry = (await done(db.transaction(STORE).objectStore(STORE).get(key))) as Entry<T> | undefined;
    } catch {
      entry = undefined;
    }
  } else entry = memory.get(key) as Entry<T> | undefined;
  if (!entry) return undefined;
  if (maxAgeMs != null && Date.now() - entry.updatedAt > maxAgeMs) return undefined;
  return entry.value;
}

export async function cacheSet<T>(key: string, value: T): Promise<void> {
  const entry: Entry<T> = { key, value, updatedAt: Date.now() };
  const db = await openCacheDb();
  if (!db) {
    memory.set(key, entry);
    return;
  }
  try {
    await done(db.transaction(STORE, "readwrite").objectStore(STORE).put(entry));
  } catch {
    // Quota or a closed connection: drop it (a cache miss later is fine). Never fall back to RAM here, since
    // page scans hold large images and phones would run out of memory.
  }
}

export async function cacheDelete(key: string): Promise<void> {
  memory.delete(key);
  const db = await openCacheDb();
  if (!db) return;
  try {
    await done(db.transaction(STORE, "readwrite").objectStore(STORE).delete(key));
  } catch {
    /* ignore */
  }
}

/** Keys starting with `prefix` (IndexedDB key range, so it never loads values). */
export async function cacheKeys(prefix: string): Promise<string[]> {
  const db = await openCacheDb();
  if (!db) return [...memory.keys()].filter((k) => k.startsWith(prefix));
  try {
    const range = IDBKeyRange.bound(prefix, prefix + "\uffff");
    return ((await done(db.transaction(STORE).objectStore(STORE).getAllKeys(range))) as IDBValidKey[]).map(String);
  } catch {
    return [];
  }
}

export async function cacheDeletePrefix(prefix: string): Promise<number> {
  const keys = await cacheKeys(prefix);
  for (const k of keys) memory.delete(k);
  const db = await openCacheDb();
  if (db && keys.length) {
    try {
      await done(db.transaction(STORE, "readwrite").objectStore(STORE).delete(IDBKeyRange.bound(prefix, prefix + "\uffff")));
    } catch {
      /* ignore */
    }
  }
  return keys.length;
}

/** Saved on purpose for offline use, so age never removes them. */
export const KEEP_PREFIX = "keep:";

/** Drops entries older than `maxAgeMs` (all prefixes). Cheap enough to run once at start-up. */
export async function cachePrune(maxAgeMs: number): Promise<number> {
  const cutoff = Date.now() - maxAgeMs;
  let removed = 0;
  for (const [k, e] of memory) {
    if (e.updatedAt >= cutoff || k.startsWith(KEEP_PREFIX)) continue;
    memory.delete(k);
    removed++;
  }
  const db = await openCacheDb();
  if (!db) return removed;
  await new Promise<void>((resolve) => {
    try {
      // Key cursor on the updatedAt index: expired entries are deleted without loading their (large) values.
      const os = db.transaction(STORE, "readwrite").objectStore(STORE);
      const req = os.index("updatedAt").openKeyCursor(IDBKeyRange.upperBound(cutoff, true));
      req.onsuccess = () => {
        const cur = req.result;
        if (!cur) return resolve();
        if (!String(cur.primaryKey).startsWith(KEEP_PREFIX)) {
          os.delete(cur.primaryKey);
          removed++;
        }
        cur.continue();
      };
      req.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
  return removed;
}

/** FNV-1a, for short stable cache keys from long inputs. */
export function hashKey(...parts: (string | number | undefined)[]): string {
  let h = 0x811c9dc5;
  const s = parts.map((p) => String(p ?? "")).join("\u241f");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36) + s.length.toString(36);
}

/** Cheap fingerprint of a large data URL (length + sampled characters), never hashing megabytes. */
export function dataUrlFingerprint(dataUrl: string): string {
  const mid = Math.floor(dataUrl.length / 2);
  return hashKey(dataUrl.length, dataUrl.slice(0, 96), dataUrl.slice(mid, mid + 96), dataUrl.slice(-96));
}
