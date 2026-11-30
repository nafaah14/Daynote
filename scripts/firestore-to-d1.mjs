#!/usr/bin/env node
/**
 * One-off move from Firestore to D1 (v1.0.0): turns an export made by firestore-export.cjs
 * into SQL for `wrangler d1 execute daynote --file <out.sql> [--remote]`.
 *
 *   node scripts/firestore-to-d1.mjs <export.json> <out.sql>
 *
 * Accounts keep their Firebase uid (so every device's local copy carries over) and no
 * password: the first sign-in checks it with Firebase once (functions/api, checkWithFirebase).
 * Sessions aren't moved — everyone signs in once. Drive refresh tokens aren't either —
 * File Organizer's Drive is connected again from the app.
 */
import fs from 'node:fs';

const [, , src, out] = process.argv;
if (!src || !out) {
  console.error('Usage: node scripts/firestore-to-d1.mjs <export.json> <out.sql>');
  process.exit(1);
}

const dump = JSON.parse(fs.readFileSync(src, 'utf8'));
const q = (v) => (v == null ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`);
const lines = [];
const now = new Date().toISOString();
const counts = { users: 0, records: 0, docs: 0 };

// Run twice by mistake? Start clean for every account being moved.
for (const u of dump.users) {
  lines.push(`DELETE FROM records WHERE user_id = ${q(u.uid)};`);
  lines.push(`DELETE FROM user_docs WHERE user_id = ${q(u.uid)};`);
  lines.push(`INSERT INTO users (id, email, password_hash, created_at, updated_at) VALUES (${q(u.uid)}, ${q(String(u.email).toLowerCase())}, NULL, ${q(new Date(u.created).toISOString())}, ${q(now)})
  ON CONFLICT (id) DO UPDATE SET email = excluded.email;`);
  counts.users++;
}

const DOC_COLS = ['security', 'mvNetwork', 'fileOrganizerFolders', 'fileOrganizerFiles', 'fileOrganizerMeta'];

for (const [uid, cols] of Object.entries(dump.data)) {
  if (!dump.users.some((u) => u.uid === uid)) {
    console.warn(`Skipping data of ${uid.slice(0, 6)}… — no account for it.`);
    continue;
  }
  for (const { __id, ...rec } of cols.records || []) {
    if (rec.id !== __id) throw new Error(`Record ${__id} has id ${rec.id}`);
    const dueAt = typeof rec.dueAt === 'string' && rec.dueAt ? rec.dueAt : null;
    const snooze = typeof rec.data?.alarmSnoozeUntil === 'string' ? rec.data.alarmSnoozeUntil : null;
    lines.push(`INSERT INTO records (user_id, id, type, updated_at, due_at, snooze_until, body) VALUES (${[
      uid, rec.id, rec.type, rec.updatedAt, dueAt, snooze, JSON.stringify(rec),
    ].map(q).join(', ')});`);
    counts.records++;
  }
  for (const col of DOC_COLS) {
    for (const { __id, ...body } of cols[col] || []) {
      lines.push(`INSERT INTO user_docs (user_id, col, id, body, updated_at) VALUES (${[uid, col, __id, JSON.stringify(body), now].map(q).join(', ')});`);
      counts.docs++;
    }
  }
  const skipped = Object.keys(cols).filter((c) => c !== 'records' && c !== 'sessions' && !DOC_COLS.includes(c));
  if (skipped.length) console.warn(`Not moved (unknown collections): ${skipped.join(', ')}`);
}

fs.writeFileSync(out, lines.join('\n') + '\n');
console.log(`Wrote ${out}: ${counts.users} account(s), ${counts.records} records, ${counts.docs} documents.`);
