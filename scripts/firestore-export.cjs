#!/usr/bin/env node
/**
 * Read-only export of the old Firestore data and Auth account list (v1.0.0 move to D1).
 *   node scripts/firestore-export.cjs <out-dir>
 * Uses the service account in workers/send-reminders/.dev.vars (FB_PROJECT_ID, FB_CLIENT_EMAIL,
 * FB_PRIVATE_KEY). Writes <out-dir>/firestore.json — personal data: keep it out of the repo.
 * Then: node scripts/firestore-to-d1.mjs <out-dir>/firestore.json <out-dir>/import.sql
 */
const path = require('path'), fs = require('fs');
const DB = path.resolve(__dirname, '..');
const req = require('module').createRequire(DB + '/package.json');
const env = {};
for (const line of fs.readFileSync(DB + '/workers/send-reminders/.dev.vars', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Z_]+)\s*=\s*(.*)$/);
  if (!m) continue;
  let v = m[2].trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  env[m[1]] = v;
}
const BS = String.fromCharCode(92);
const key = env.FB_PRIVATE_KEY.split(BS + 'n').join('\n');
const { initializeApp, cert } = req('firebase-admin/app');
const { getAuth } = req('firebase-admin/auth');
const { getFirestore } = req('firebase-admin/firestore');
initializeApp({ credential: cert({ projectId: env.FB_PROJECT_ID, clientEmail: env.FB_CLIENT_EMAIL, privateKey: key }) });
const out = path.resolve(process.argv[2] || '');
if (!process.argv[2]) { console.error('Usage: node scripts/firestore-export.cjs <out-dir>'); process.exit(1); }
fs.mkdirSync(out, { recursive: true });

const plain = (v) => {
  if (v && typeof v === 'object') {
    if (typeof v.toDate === 'function') return v.toDate().toISOString();
    if (Array.isArray(v)) return v.map(plain);
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  }
  return v;
};

(async () => {
  const users = (await getAuth().listUsers(1000)).users.map((u) => ({
    uid: u.uid, email: u.email, created: u.metadata.creationTime, lastSignIn: u.metadata.lastSignInTime, disabled: u.disabled,
  }));
  const db = getFirestore();
  const dump = { exportedAt: new Date().toISOString(), users, data: {} };
  const userDocs = await db.collection('users').listDocuments();
  const uids = new Set([...users.map((u) => u.uid), ...userDocs.map((d) => d.id)]);
  for (const uid of uids) {
    const cols = await db.collection('users').doc(uid).listCollections();
    dump.data[uid] = {};
    for (const c of cols) {
      const snap = await c.get();
      dump.data[uid][c.id] = snap.docs.map((d) => ({ __id: d.id, ...plain(d.data()) }));
    }
  }
  dump.topCollections = (await db.listCollections()).map((c) => c.id);
  fs.writeFileSync(path.join(out, 'firestore.json'), JSON.stringify(dump));
  console.log('users:', users.map((u) => `${u.uid.slice(0, 6)}… created ${u.created} last ${u.lastSignIn}`).join(' | '));
  console.log('top collections:', dump.topCollections.join(', '));
  for (const [uid, cols] of Object.entries(dump.data)) console.log(uid.slice(0, 6), Object.entries(cols).map(([k, v]) => `${k}:${v.length}`).join(' '));
  const recs = Object.values(dump.data).flatMap((c) => c.records || []);
  const byType = {};
  for (const r of recs) byType[r.type] = (byType[r.type] || 0) + 1;
  console.log('record types:', JSON.stringify(byType));
  console.log('bytes:', fs.statSync(path.join(out, 'firestore.json')).size);
  const keys = new Set();
  recs.forEach((r) => Object.keys(r).forEach((k) => keys.add(k)));
  console.log('record keys:', [...keys].join(','));
  console.log('id mismatches:', recs.filter((r) => r.id !== r.__id).length);
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
