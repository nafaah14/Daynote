/**
 * A local mirror of whatever is in the cloud.
 *
 * This is what makes the app cheap to run. Every record you've ever synced is
 * kept here, so:
 *
 *   - opening the app reads from disk, not from the server — zero reads;
 *   - search and every module query run against memory, so typing costs
 *     nothing no matter how large Directory gets;
 *   - syncing only has to ask for what changed since last time.
 *
 * Without this, the app would have to re-read the collection to know anything,
 * which is exactly the trap that makes per-read bills surprising.
 */

const key = (uid) => `daybook.mirror.${uid}`;
const metaKey = (uid) => `daybook.mirror.meta.${uid}`;
const LAST_UID_KEY = 'daybook.lastUid';

/**
 * Which account's mirror to read BEFORE auth has resolved.
 *
 * Confirming the session with the server takes a round trip (and may not
 * happen at all offline). None of that should block showing what's already
 * on disk. Remembering the uid from last time lets the very first
 * render read the right mirror instantly; auth resolving afterwards just
 * confirms it and syncs deltas in the background.
 */
export const loadLastUid = () => {
  try { return localStorage.getItem(LAST_UID_KEY); } catch { return null; }
};
export const saveLastUid = (uid) => {
  try { if (uid) localStorage.setItem(LAST_UID_KEY, uid); } catch { /* ignore */ }
};
export const clearLastUid = () => {
  try { localStorage.removeItem(LAST_UID_KEY); } catch { /* ignore */ }
};

/*
 * The mirror lives in IndexedDB, not localStorage. localStorage holds ~5 MB per site, and
 * Directory alone is ~4 MB: once the mirror outgrew it, saves failed silently — and so did the
 * outbox beside it, so new records (a whole Finance import, v1.14) never reached the server and
 * were gone on the next open. IndexedDB holds far more.
 *
 * Reads stay synchronous for the first paint: `preloadMirror` (awaited in main.jsx before the
 * first render) reads it into memory, and `loadMirror` answers from there. Writes update memory
 * at once and IndexedDB in the background, newest snapshot wins.
 */
const IDB_NAME = 'daybook-mirror';
const IDB_STORE = 'mirror';
const cache = new Map(); // uid → records[]

let dbPromise = null;
function openDb() {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('no indexedDB'));
  dbPromise ||= new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore(IDB_STORE); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { dbPromise = null; reject(req.error); };
  });
  return dbPromise;
}

async function idbGet(uid) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const req = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).get(uid);
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => reject(req.error);
  });
}

async function idbPut(uid, records) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(records, uid);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

const newest = (records) => records.reduce((m, r) => ((r.updatedAt || '') > m ? r.updatedAt : m), '');

/**
 * Read this account's mirror into memory. Moves an old localStorage mirror across (freeing
 * that space for the outbox), and if the stored copy is older than the sync watermark — a save
 * that didn't finish before the app closed — winds the watermark back so the next sync fetches
 * what's missing instead of skipping it.
 */
export async function preloadMirror(uid) {
  if (!uid || cache.has(uid)) return cache.get(uid) || null;
  let records = null;
  try { records = await idbGet(uid); } catch { /* no IndexedDB: fall back below */ }
  let legacy = null;
  try { legacy = localStorage.getItem(key(uid)); } catch { /* ignore */ }
  if (legacy) {
    let old = null;
    try { old = JSON.parse(legacy); } catch { /* ignore */ }
    if (old && (!records || newest(old) > newest(records))) records = old;
    try {
      if (records) await idbPut(uid, records);
      localStorage.removeItem(key(uid));
    } catch { /* keep the localStorage copy until IndexedDB works */ }
  }
  if (records) {
    cache.set(uid, records);
    const wm = loadMeta(uid).watermark || '';
    const top = newest(records);
    if (wm > top) saveMeta(uid, { watermark: top });
  }
  return records;
}

export function loadMirror(uid) {
  return cache.get(uid) || null;
}

let saving = Promise.resolve();
export function saveMirror(uid, records) {
  cache.set(uid, records);
  // Chained so snapshots land in order; each one is the whole mirror, so the last wins.
  saving = saving.then(() => idbPut(uid, records)).catch((e) => {
    console.warn('[mirror] could not save on this device:', e?.message || e);
  });
  return true;
}

/** Resolves once every mirror save so far has landed (tests, and before reloads). */
export const mirrorSaved = () => saving;

export function loadMeta(uid) {
  try {
    return JSON.parse(localStorage.getItem(metaKey(uid)) || '{}');
  } catch { return {}; }
}

export function saveMeta(uid, patch) {
  const next = { ...loadMeta(uid), ...patch };
  localStorage.setItem(metaKey(uid), JSON.stringify(next));
  return next;
}

export function clearMirror(uid) {
  cache.delete(uid);
  localStorage.removeItem(key(uid));
  localStorage.removeItem(metaKey(uid));
  openDb().then((db) => db.transaction(IDB_STORE, 'readwrite').objectStore(IDB_STORE).delete(uid)).catch(() => {});
}

/** Merge incoming records over the mirror, newest updatedAt wins. */
export function mergeRecords(existing, incoming) {
  const byId = new Map(existing.map((r) => [r.id, r]));
  let changed = 0;
  incoming.forEach((r) => {
    const cur = byId.get(r.id);
    if (!cur || (r.updatedAt || '') >= (cur.updatedAt || '')) {
      byId.set(r.id, r);
      changed++;
    }
  });
  return { records: [...byId.values()], changed };
}
