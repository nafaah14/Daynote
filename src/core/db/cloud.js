/**
 * The cloud: Daybook's own API on Cloudflare (functions/api, D1). Replaced Firebase in v1.0.0.
 *
 * Sign-in is a session cookie the browser keeps (HttpOnly — scripts never see it). Every call
 * here is same-origin, so the cookie goes along by itself. A 401 from any call means this
 * device was signed out (password changed, ended from another device, expired), and everyone
 * listening through onAuthChange hears about it.
 */
import { getDeviceId, deviceLabel } from './deviceId';

const listeners = new Set();

/** Hear sign-in / sign-out: fn(user | null). Returns the unsubscribe. */
export function onAuthChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const emit = (user) => listeners.forEach((fn) => { try { fn(user); } catch { /* listener's own problem */ } });

export class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

/** True when the call never reached the server (offline, timed out) — worth retrying later. */
export const isOffline = (e) => !(e instanceof ApiError) || e.status === 0 || e.status >= 500;

/** Worth keeping a write for: offline, or signed out (it goes up after the next sign-in). */
const canWait = (e) => isOffline(e) || e.status === 401;

export async function api(path, { method = 'GET', body, quiet401 = false } = {}) {
  let res;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError("Can't reach the server — you may be offline.", 0);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && !quiet401) emit(null);
    throw new ApiError(data?.error || `Server said ${res.status}.`, res.status);
  }
  return data;
}

/* ------------------------------ account -------------------------------- */

/** Who's signed in on this device: the user, null when signed out; throws when offline. */
export async function me() {
  try {
    return await api('/api/auth/me', { quiet401: true });
  } catch (e) {
    if (e.status === 401) return null;
    throw e;
  }
}

export async function signIn(email, password) {
  const user = await api('/api/auth/login', {
    method: 'POST',
    body: { email, password, deviceId: getDeviceId(), label: deviceLabel() },
    quiet401: true,
  });
  emit(user);
  return user;
}

export async function signOut() {
  try { await api('/api/auth/logout', { method: 'POST', quiet401: true }); } catch { /* signed out either way */ }
  emit(null);
}

export const changePassword = (current, next) => api('/api/auth/password', { method: 'POST', body: { current, next } });

/** This account's signed-in devices: [{ id, deviceId, label, lastUsedAt, current }]. */
export const listSessions = async () => (await api('/api/auth/sessions')).sessions;

/** Ends a device's session for real — its next call gets a 401 and it signs itself out. */
export async function endSession(id) {
  await api(`/api/auth/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

/* ------------------------- small documents ----------------------------- */

/** One document (security/main, mvNetwork/network, …) or null. */
export const getDocument = async (col, id) => (await api(`/api/docs/${col}/${encodeURIComponent(id)}`)).doc;

/** Every document in one of this account's small collections. */
export const listDocuments = async (col) => (await api(`/api/docs/${col}`)).docs;

/** Several writes at once: [{ op: 'set' | 'merge' | 'delete', col, id, body }]. */
export const writeDocuments = (ops) => api('/api/docs/batch', { method: 'POST', body: { ops } });

export const setDocument = (col, id, body, { merge = false } = {}) =>
  writeDocuments([{ op: merge ? 'merge' : 'set', col, id, body }]);

/* ------------------------------ records -------------------------------- */

const LIVE_EVERY_MS = 30_000;
const WRITE_CHUNK = 400;
const outboxKey = (uid) => `daybook.outbox.${uid}`;

// The outbox is kept in memory as well as on the device. Saving it on the device can fail
// (storage full), and it did: the writes were then never sent at all (lost Finance imports,
// v1.14). From memory they still go up now; the device copy only covers closing the app offline.
const memBox = new Map(); // uid → { id: record }

function loadOutbox(uid) {
  // Within a session memory is the truth (the device copy may be stale if a save failed).
  if (memBox.has(uid)) return { ...memBox.get(uid) };
  try { return JSON.parse(localStorage.getItem(outboxKey(uid)) || '{}'); } catch { return {}; }
}
function saveOutbox(uid, box) {
  memBox.set(uid, { ...box });
  try {
    if (Object.keys(box).length) localStorage.setItem(outboxKey(uid), JSON.stringify(box));
    else localStorage.removeItem(outboxKey(uid));
  } catch (e) {
    console.warn('[cloud] outbox not saved on this device (it is still sent from memory):', e?.message || e);
  }
}

/**
 * The records adapter (same shape as adapter-local.js and the old Firestore one).
 *
 * Writes go through an outbox kept on the device: a write made offline waits there and goes
 * up with the next sync, when the app comes back online or into view. A record is always
 * written whole — never merged — so a key deleted from a map really goes (the reason the
 * Firestore adapter didn't merge either).
 */
export function createCloudAdapter(uid) {
  let flushing = null;

  async function flush() {
    if (flushing) return flushing;
    flushing = (async () => {
      const box = loadOutbox(uid);
      const list = Object.values(box);
      for (let i = 0; i < list.length; i += WRITE_CHUNK) {
        const chunk = list.slice(i, i + WRITE_CHUNK);
        try {
          await api('/api/records', { method: 'PUT', body: { records: chunk } });
        } catch (e) {
          if (canWait(e)) throw e;
          // Refused for good (malformed): drop it from the outbox rather than retry forever.
          console.warn('[cloud] write refused:', e.message);
        }
        const cur = loadOutbox(uid);
        // Only clear what went up unchanged — an edit made meanwhile stays queued.
        chunk.forEach((r) => { if (cur[r.id]?.updatedAt === r.updatedAt) delete cur[r.id]; });
        saveOutbox(uid, cur);
      }
    })();
    try { await flushing; } finally { flushing = null; }
  }

  const queue = (records) => {
    const box = loadOutbox(uid);
    records.forEach((r) => { box[r.id] = r; });
    saveOutbox(uid, box);
  };

  async function pullPages(since) {
    const out = [];
    let page = { at: null, after: null };
    for (;;) {
      const q = new URLSearchParams({ since: since || '' });
      if (page.at != null) { q.set('at', page.at); q.set('after', page.after); }
      const res = await api(`/api/records?${q}`);
      out.push(...res.records);
      if (!res.next) break;
      page = res.next;
    }
    return { records: out, reads: out.length };
  }

  return {
    uid,
    pending: () => Object.keys(loadOutbox(uid)).length,
    flush,

    async put(record) {
      queue([record]);
      try { await flush(); } catch (e) { if (!canWait(e)) throw e; /* waits in the outbox */ }
      return record;
    },

    async bulkPut(records) {
      queue(records);
      try { await flush(); } catch (e) { if (!canWait(e)) throw e; }
      return records.length;
    },

    async remove(id) {
      await api(`/api/records/${encodeURIComponent(id)}`, { method: 'DELETE' });
    },

    /** Full read: first connect on a device, and the monthly reconcile. */
    async all() {
      await flush().catch(() => {});
      return pullPages('');
    },

    /** Everything changed since `sinceIso` — the day-to-day call, usually empty. */
    async pullSince(sinceIso) {
      await flush().catch((e) => { if (!canWait(e)) throw e; });
      return pullPages(sinceIso || '');
    },

    /**
     * "Live" mode: ask for changes every 30 s while the app is on screen, and at once when it
     * comes back into view or online. Each check is one indexed query that usually finds nothing.
     */
    subscribeSince(sinceIso, onChange, onError) {
      let since = sinceIso || '';
      let stopped = false;
      const tick = async () => {
        if (stopped || document.visibilityState !== 'visible') return;
        try {
          const { records } = await this.pullSince(since);
          if (records.length) {
            since = records.reduce((m, r) => ((r.updatedAt || '') > m ? r.updatedAt : m), since);
            onChange(records, records.length);
          }
        } catch (e) {
          if (!canWait(e)) onError?.(e);
        }
      };
      const timer = setInterval(tick, LIVE_EVERY_MS);
      document.addEventListener('visibilitychange', tick);
      window.addEventListener('online', tick);
      return () => {
        stopped = true;
        clearInterval(timer);
        document.removeEventListener('visibilitychange', tick);
        window.removeEventListener('online', tick);
      };
    },
  };
}
