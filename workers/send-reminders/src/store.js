/**
 * The reminder sender's reads and writes, on the app's D1 database (binding DB, the same
 * `daynote` database the Pages app uses). Replaced firestore.js in v1.0.0 — same calls, same
 * meaning, minus the service-account token dance.
 */

const parse = (rows) => rows.map((r) => JSON.parse(r.body));

/** Every account. */
export async function listUserIds(db) {
  const { results } = await db.prepare('SELECT id FROM users').all();
  return results.map((r) => r.id);
}

/** Records of one account whose dueAt is within [from, now]. */
export async function queryDue(db, uid, from, now) {
  const { results } = await db.prepare(
    'SELECT body FROM records WHERE user_id = ? AND due_at >= ? AND due_at <= ?',
  ).bind(uid, from, now).all();
  return parse(results);
}

/** Alarm reminders whose snooze ended within [from, now]. */
export async function querySnoozed(db, uid, from, now) {
  const { results } = await db.prepare(
    'SELECT body FROM records WHERE user_id = ? AND snooze_until >= ? AND snooze_until <= ?',
  ).bind(uid, from, now).all();
  return parse(results);
}

/** Records of the given type (used for the push-subscription lookup). */
export async function queryByType(db, uid, type) {
  const { results } = await db.prepare('SELECT body FROM records WHERE user_id = ? AND type = ?').bind(uid, type).all();
  return parse(results);
}

/** Soft-delete a dead push subscription (and bump updatedAt so devices hear about it). */
export async function patchDeletedAt(db, uid, recordId, deletedAtIso) {
  await db.prepare(
    `UPDATE records SET body = json_set(body, '$.deletedAt', ?1, '$.updatedAt', ?1), updated_at = ?1
      WHERE user_id = ?2 AND id = ?3`,
  ).bind(deletedAtIso, uid, recordId).run();
}

/** Replace data (with pushedAt / alarmSnoozePushed) and bump updatedAt — marks a record as sent. */
export async function patchPushed(db, uid, recordId, dataObj, updatedAtIso) {
  const data = JSON.stringify(dataObj);
  const snooze = typeof dataObj?.alarmSnoozeUntil === 'string' ? dataObj.alarmSnoozeUntil : null;
  await db.prepare(
    `UPDATE records SET body = json_set(body, '$.data', json(?1), '$.updatedAt', ?2), updated_at = ?2, snooze_until = ?3
      WHERE user_id = ?4 AND id = ?5`,
  ).bind(data, updatedAtIso, snooze, uid, recordId).run();
}

/** Bank messages the phone sent that Finance hasn't reviewed yet (functions/_lib/phoneSms.js). */
export async function waitingSms(db, uid) {
  const { results } = await db.prepare(
    'SELECT body FROM phone_sms WHERE user_id = ? AND taken_at IS NULL ORDER BY received_at DESC LIMIT 200',
  ).bind(uid).all();
  return results.map((r) => r.body);
}

/** Add or replace a whole record that only this Worker writes. */
export async function saveRecord(db, uid, rec) {
  await db.prepare(
    `INSERT INTO records (user_id, id, type, updated_at, due_at, snooze_until, body) VALUES (?1, ?2, ?3, ?4, NULL, NULL, ?5)
     ON CONFLICT (user_id, id) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at`,
  ).bind(uid, rec.id, rec.type, rec.updatedAt, JSON.stringify(rec)).run();
}

/** When a finance record last changed, leaving out the Worker's own note of `except`. */
export async function financeChanged(db, uid, except) {
  const row = await db.prepare(
    "SELECT MAX(updated_at) AS at FROM records WHERE user_id = ? AND type >= 'finance.' AND type < 'finance/' AND type NOT IN (?, 'finance.limitsTold')",
  ).bind(uid, except).first();
  return row?.at || null;
}

/** Every finance record of one account. */
export async function financeRecords(db, uid) {
  const { results } = await db.prepare("SELECT body FROM records WHERE user_id = ? AND type >= 'finance.' AND type < 'finance/'").bind(uid).all();
  return parse(results);
}
