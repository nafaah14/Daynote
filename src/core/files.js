/**
 * Files kept on the server (R2, functions/_lib/files.js): pictures and PDFs that belong to a
 * record (`owner` = the record's id). Too big for the record itself, so the record keeps only
 * the file ids. Deleting the record (to the trash) is enough — the server removes its files
 * once it has been in the trash past its days (`sweepFiles`).
 */
import { api, ApiError } from './db/cloud';

const enc = encodeURIComponent;

export const fileUrl = (owner, file, { download } = {}) =>
  `/api/files/${enc(owner)}/${enc(file)}${download ? `?download=${enc(download)}` : ''}`;

export async function putFile(owner, file, blob) {
  let res;
  try {
    res = await fetch(`/api/files/${enc(owner)}/${enc(file)}`, {
      method: 'PUT', credentials: 'same-origin', body: blob,
      headers: { 'content-type': blob.type || 'application/octet-stream' },
    });
  } catch {
    throw new ApiError("Can't reach the server — you may be offline.", 0);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(data?.error || `Server said ${res.status}.`, res.status);
  return data;
}

export async function getFile(owner, file) {
  let res;
  try {
    res = await fetch(fileUrl(owner, file), { credentials: 'same-origin' });
  } catch {
    throw new ApiError("Can't reach the server — you may be offline.", 0);
  }
  if (!res.ok) throw new ApiError(res.status === 404 ? 'File not found.' : `Server said ${res.status}.`, res.status);
  return res.blob();
}

/** Remove an owner's files that aren't in `keep` (pictures taken off a board). */
export const pruneFiles = (owner, keep) => api('/api/files/prune', { method: 'POST', body: { owner, keep } });

export const fileUsage = () => api('/api/files/usage');

const SWEEP_KEY = 'daybook.filesSweptAt';
const SWEEP_EVERY_MS = 12 * 3600e3;

/** Remove files of records deleted past the trash's days. At most twice a day per device. */
export async function sweepFiles() {
  const last = Number(localStorage.getItem(SWEEP_KEY) || 0);
  if (Date.now() - last < SWEEP_EVERY_MS) return null;
  try {
    const res = await api('/api/files/sweep', { method: 'POST', body: {} });
    localStorage.setItem(SWEEP_KEY, String(Date.now()));
    return res;
  } catch {
    return null;
  }
}

export function formatBytes(n) {
  if (!n) return '0 KB';
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}
