/**
 * Where a board's drawing lives. Not in the record: every device keeps all records whole in
 * local storage (about 5 MB for everything), and one busy drawing could fill that. So the
 * record holds the title, page setup and a small thumbnail, and the drawing is
 *   - a copy on this device (IndexedDB), written on every save — opens at once, works offline;
 *   - the file `scene` on the server (core/files), uploaded after it — what other devices open.
 * The record's `data.sceneAt` is the time of the last upload, so a device can tell whether
 * the server's copy is newer than its own.
 */
import { getFile, putFile } from '../../core/files';

const DB_NAME = 'daybook-canvas';
const STORE = 'scenes';
const PICS = 'pictures';
export const SCENE_FILE = 'scene';

let dbp = null;
function db() {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore(STORE);
        req.result.createObjectStore(PICS);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbp;
}

async function tx(mode, fn, store = STORE) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(store, mode);
    const req = fn(t.objectStore(store));
    t.oncomplete = () => resolve(req?.result);
    t.onerror = () => reject(t.error);
  });
}

export const localScene = (id) => tx('readonly', (s) => s.get(id)).catch(() => null);
const keepLocal = (id, scene) => tx('readwrite', (s) => s.put(scene, id)).catch(() => {});
export const dropLocal = async (id) => {
  await tx('readwrite', (s) => s.delete(id)).catch(() => {});
  await tx('readwrite', (s) => s.delete(IDBKeyRange.bound(`${id}/`, `${id}/\uffff`)), PICS).catch(() => {});
};

/** Pictures are kept on the device too: a board opens offline, and one added offline survives a reload. */
export const keepPicture = (board, file, blob) => tx('readwrite', (s) => s.put(blob, `${board}/${file}`), PICS).catch(() => {});

/** A board's picture: this device's copy, else the server's (then kept here). */
export async function loadPicture(board, file) {
  const local = await tx('readonly', (s) => s.get(`${board}/${file}`), PICS).catch(() => null);
  if (local) return local;
  const blob = await getFile(board, file);
  await keepPicture(board, file, blob);
  return blob;
}

export const EMPTY_SCENE = { v: 1, savedAt: null, elements: [], bg: '#ffffff' };

/**
 * The newest copy of the drawing: this device's, unless the server has a newer one.
 * `{ scene, from: 'device' | 'server' | 'new', offline }`.
 */
export async function loadScene(id, record) {
  const local = await localScene(id);
  const serverAt = record?.data?.sceneAt || null;
  const localAt = local?.savedAt || null;
  if (serverAt && (!localAt || serverAt > localAt)) {
    try {
      const blob = await getFile(id, SCENE_FILE);
      const scene = JSON.parse(await blob.text());
      await keepLocal(id, { ...scene, synced: true });
      return { scene, from: 'server' };
    } catch {
      if (local) return { scene: local, from: 'device', offline: true };
      return { scene: EMPTY_SCENE, from: 'new', offline: true };
    }
  }
  if (local) return { scene: local, from: 'device' };
  return { scene: EMPTY_SCENE, from: 'new' };
}

/** Save on this device, then upload. Resolves to the upload time, or null if it is waiting. */
export async function saveScene(id, elements, bg) {
  const savedAt = new Date().toISOString();
  const scene = { v: 1, savedAt, elements, bg };
  await keepLocal(id, { ...scene, synced: false });
  try {
    await putFile(id, SCENE_FILE, new Blob([JSON.stringify(scene)], { type: 'application/json' }));
    await keepLocal(id, { ...scene, synced: true });
    return savedAt;
  } catch (e) {
    if (e?.status && e.status !== 0 && e.status < 500 && e.status !== 401) throw e;
    return null;
  }
}

/** This device's copy waits to go up (saved offline). */
export async function unsyncedScene(id) {
  const local = await localScene(id);
  return local && local.synced === false ? local : null;
}

/** Upload a copy saved while offline. Resolves to its time, or null if still offline. */
export async function pushLocal(id) {
  const local = await unsyncedScene(id);
  if (!local) return null;
  const { synced: _s, ...scene } = local;
  try {
    await putFile(id, SCENE_FILE, new Blob([JSON.stringify(scene)], { type: 'application/json' }));
    await keepLocal(id, { ...scene, synced: true });
    return scene.savedAt;
  } catch {
    return null;
  }
}
