import { useCallback, useEffect, useRef, useState } from 'react';
import { getDocument, setDocument } from '../../../core/db/cloud';
import { migrate } from '../lib/electricalModel';

const LAST_BACKUP_KEY = 'daybook.mvNetwork.lastBackupAt';

/** Cables travel as one JSON string field (`cablesJson`) — a cable's
 *  `points` is `[[lat,lng], ...]`, which Firestore couldn't store, and the
 *  backup kept that shape when it moved to D1 so old backups still restore. */
function toPayload(net) {
  const { cables, ...rest } = net;
  return { ...rest, cablesJson: JSON.stringify(cables || []), updatedAt: new Date().toISOString() };
}
function fromPayload(data) {
  const { cablesJson, ...rest } = data;
  return migrate({ ...rest, cables: JSON.parse(cablesJson || '[]') });
}

const isEmptyNetwork = (net) => !net.nodes.length && !net.cables.length && !net.feeders.length;

/**
 * Local-first, backup-on-demand cloud sync for the network document.
 * No listeners, no live sync: writes happen only on explicit "Backup now"
 * or ~60s after the last change (debounced, collapsed into one write), and
 * reads happen only on explicit "Restore latest" — or once, automatically,
 * when this device's local network is still empty (the "opening on a
 * different device" case). Cost is a flat 1 read / 1 write per save no
 * matter how large the network gets, since it's a single document.
 */
export function useCloudBackup(net, { cloud, uid }, onRestore) {
  const [lastBackupAt, setLastBackupAt] = useState(() => localStorage.getItem(LAST_BACKUP_KEY));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const netRef = useRef(net);
  netRef.current = net;
  const debounceRef = useRef(null);
  const mountedOnceRef = useRef(false);
  const autoRestoreTriedRef = useRef(false);

  const backupNow = useCallback(async () => {
    if (!cloud || !uid) throw new Error('Sign in to the cloud first (Settings → Cloud sync).');
    setBusy(true); setError(null);
    try {
      await setDocument('mvNetwork', 'network', toPayload(netRef.current));
      const now = new Date().toISOString();
      localStorage.setItem(LAST_BACKUP_KEY, now);
      setLastBackupAt(now);
    } catch (e) {
      setError(e?.message || 'Backup failed');
      throw e;
    } finally {
      setBusy(false);
    }
  }, [cloud, uid]);

  const restoreLatest = useCallback(async () => {
    if (!cloud || !uid) throw new Error('Sign in to the cloud first (Settings → Cloud sync).');
    setBusy(true); setError(null);
    try {
      const doc = await getDocument('mvNetwork', 'network');
      return doc ? fromPayload(doc) : null;
    } catch (e) {
      setError(e?.message || 'Restore failed');
      throw e;
    } finally {
      setBusy(false);
    }
  }, [cloud, uid]);

  // Debounced auto-backup — skips the very first mount so just opening the
  // app doesn't itself count as a change worth backing up.
  useEffect(() => {
    if (!cloud || !uid) return undefined;
    if (!mountedOnceRef.current) { mountedOnceRef.current = true; return undefined; }
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => { backupNow().catch(() => {}); }, 60_000);
    return () => clearTimeout(debounceRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [net, cloud, uid]);

  // Auto-restore, once, only when this device's local network is empty.
  useEffect(() => {
    if (!cloud || !uid || autoRestoreTriedRef.current || !isEmptyNetwork(netRef.current)) return;
    autoRestoreTriedRef.current = true;
    restoreLatest().then((incoming) => { if (incoming) onRestore(incoming); }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cloud, uid]);

  return { lastBackupAt, busy, error, backupNow, restoreLatest };
}
