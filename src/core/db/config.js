/**
 * Cloud sync settings that live on the device. The cloud itself is Daybook's own API
 * (src/core/db/cloud.js → functions/api on Cloudflare, data in D1) — nothing to configure.
 */

export const SYNC_MODES = [
  {
    id: 'manual',
    label: 'Manual',
    hint: 'Only pulls when you tap Sync. Your edits still upload straight away.',
  },
  {
    id: 'open',
    label: 'When the app opens',
    hint: 'One small check per launch, asking only for what changed.',
  },
  {
    id: 'live',
    label: 'Live',
    hint: 'Checks for changes every 30 seconds while the app is on screen.',
  },
];

export const loadSyncMode = () => {
  try { return localStorage.getItem('daybook.syncMode') || 'open'; } catch { return 'open'; }
};
