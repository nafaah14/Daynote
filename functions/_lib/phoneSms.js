/**
 * Finance → transaction SMS from the phone. An automation on the phone (MacroDroid, Tasker)
 * posts each bank message to /api/finance/sms with the account's phone key; the message is
 * kept only when Finance's own SMS reader sees a transaction in it (an OTP, a decline or any
 * other text is dropped, never stored). Import then lists what waits for review.
 *
 *   POST   /api/finance/sms            the phone: header X-Daybook-Key, body JSON {text, from?} or plain text
 *   POST   /api/finance/notices        BML app notifications from Glass Launcher (signed in): {items: [{text, at}]}
 *   GET    /api/finance/sms            waiting messages (signed in)
 *   POST   /api/finance/sms/taken      {ids} reviewed — added or set aside
 *   GET    /api/finance/sms/log        History: every message sent and what happened (dropped ones digit-masked)
 *   DELETE /api/finance/sms/log        clear History (waiting messages stay)
 *   GET    /api/finance/phone-key      is there a key, when it was made and last used
 *   POST   /api/finance/phone-key      a new key (replaces the old one), shown once
 *   DELETE /api/finance/phone-key      turn it off
 */
import { readSms, readNotice, noticeText } from '../../src/modules/finance/parse.js';
import { nowIso, sha256 } from './session.js';

const MAX_TEXT = 2000;
const MAX_PER_HOUR = 120;
const KEEP_DAYS = 30;

const keyOf = (c) => {
  const h = c.req.header('x-daybook-key') || (c.req.header('authorization') || '').replace(/^Bearer\s+/i, '');
  return h.trim();
};

/** 32 random bytes, base64url. */
function newKey() {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return `dbk_${btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
}

async function bodyOf(c) {
  const type = c.req.header('content-type') || '';
  const raw = await c.req.text().catch(() => '');
  if (type.includes('json') || /^\s*\{/.test(raw)) {
    try {
      const j = JSON.parse(raw);
      return { text: String(j.text ?? j.message ?? j.body ?? ''), from: j.from ?? j.sender ?? null };
    } catch { /* fall through: treat it as the text */ }
  }
  // A form with a text / message field; otherwise the body is the message, whatever the
  // content type says (MacroDroid's default is a form type around plain text).
  if (/^[\w.-]+=/.test(raw)) {
    const f = new URLSearchParams(raw);
    const text = f.get('text') || f.get('message') || f.get('body');
    if (text) return { text, from: f.get('from') };
  }
  // The whole body URL-encoded ("Transaction+from+4699…").
  if (type.includes('form') && !/\s/.test(raw) && /[+%]/.test(raw)) {
    try { return { text: decodeURIComponent(raw.replace(/\+/g, ' ')), from: null }; } catch { /* keep it as sent */ }
  }
  return { text: raw, from: null };
}

const MAX_NOTICES = 50;
const hideDigits = (t) => t.replace(/\d/g, '•').slice(0, 400);

/**
 * Notifications as the messages they become: [{ text, ok, masked }]. Each gets its own time in its
 * text, so the same payment twice is two, and the same notification sent twice is one.
 */
export function noticesOf(items, now = Date.now()) {
  return items.map((i) => {
    const at = Number(i?.at);
    const raw = String(i?.text || '').replace(/\s+/g, ' ').trim().slice(0, 400);
    if (!raw || !(at > now - KEEP_DAYS * 864e5) || at > now + 10 * 60e3) return null;
    const text = noticeText(raw, new Date(at).toISOString());
    return { text, ok: !!readNotice(text) };
  }).filter(Boolean);
}

export function registerPhoneSms(app, needUser) {
  app.post('/finance/notices', needUser, async (c) => {
    const db = c.env.DB;
    const { uid } = c.get('user');
    const { items } = await c.req.json().catch(() => ({}));
    if (!Array.isArray(items) || !items.length || items.length > MAX_NOTICES) return c.json({ error: 'Nothing to add.' }, 400);
    const now = nowIso();
    let kept = 0;
    for (const n of noticesOf(items)) {
      const id = n.ok ? await sha256(n.text) : null;
      const log = (result) => db.prepare('INSERT INTO phone_log (user_id, at, result, sms_id, masked, content_type, length) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(uid, now, result, id, n.ok ? null : hideDigits(n.text), 'notification', n.text.length).run();
      if (!n.ok) { await log('not_transaction'); continue; }
      const res = await db.prepare('INSERT OR IGNORE INTO phone_sms (user_id, id, body, sender, received_at) VALUES (?, ?, ?, ?, ?)')
        .bind(uid, id, n.text, 'BML app', now).run();
      // Sent again (the answer got lost): nothing to say.
      if (!res.meta?.changes) continue;
      kept++;
      await log('kept');
    }
    return c.json({ ok: true, kept });
  });

  app.post('/finance/sms', async (c) => {
    const db = c.env.DB;
    const key = keyOf(c);
    if (!key) return c.json({ error: 'Phone key missing.' }, 401);
    const row = await db.prepare('SELECT user_id FROM phone_keys WHERE key_hash = ?').bind(await sha256(key)).first();
    if (!row) return c.json({ error: 'Wrong phone key.' }, 401);
    const uid = row.user_id;

    const { text, from } = await bodyOf(c);
    const t = String(text || '').replace(/\s+/g, ' ').trim();
    const now = nowIso();
    const type = (c.req.header('content-type') || 'none').slice(0, 60);
    const old = new Date(Date.now() - KEEP_DAYS * 864e5).toISOString();
    /**
     * What happened: on the key for the setup panel, and a History row. A dropped message's text
     * is kept only with every digit hidden — the wording shows, an OTP never does.
     */
    const note = (summary, result, { smsId = null, masked = null } = {}) => db.batch([
      db.prepare('UPDATE phone_keys SET last_used_at = ?, last_result = ? WHERE user_id = ?').bind(now, summary, uid),
      db.prepare('INSERT INTO phone_log (user_id, at, result, sms_id, masked, content_type, length) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(uid, now, result, smsId, masked, type, t.length),
      db.prepare('DELETE FROM phone_log WHERE user_id = ? AND at < ?').bind(uid, old),
    ]);
    const hide = () => hideDigits(t);
    if (!t) {
      await note(`empty — the request had no message text (content type ${type})`, 'empty');
      return c.json({ kept: false, reason: 'No text.' });
    }
    if (t.length > MAX_TEXT) {
      await note('too long for a transaction SMS', 'too_long', { masked: hide() });
      return c.json({ kept: false, reason: 'Too long for a transaction SMS.' });
    }
    // The same reader Import uses: not a transaction (OTP, decline, anything else) → dropped.
    if (!readSms(t)) {
      await note(`not read as a transaction (${t.length} characters) — dropped`, 'not_transaction', { masked: hide() });
      return c.json({ kept: false, reason: 'Not a transaction — not kept.' });
    }

    const hour = new Date(Date.now() - 3600e3).toISOString();
    const recent = await db.prepare('SELECT COUNT(*) AS n FROM phone_sms WHERE user_id = ? AND received_at > ?').bind(uid, hour).first();
    if ((recent?.n ?? 0) >= MAX_PER_HOUR) {
      await note('refused — too many this hour', 'limited', { masked: hide() });
      return c.json({ error: 'Too many messages this hour.' }, 429);
    }

    const id = await sha256(t);
    const res = await db.prepare(
      'INSERT OR IGNORE INTO phone_sms (user_id, id, body, sender, received_at) VALUES (?, ?, ?, ?, ?)',
    ).bind(uid, id, t, from ? String(from).slice(0, 40) : null, now).run();
    const duplicate = !res.meta?.changes;
    await note(duplicate ? 'a repeat — already received' : 'kept for review', duplicate ? 'repeat' : 'kept', { smsId: id });
    await db.prepare('DELETE FROM phone_sms WHERE user_id = ? AND taken_at IS NOT NULL AND taken_at < ?').bind(uid, old).run();
    return c.json({ kept: true, duplicate });
  });

  app.get('/finance/sms', needUser, async (c) => {
    const u = c.get('user');
    const { results } = await c.env.DB.prepare(
      'SELECT id, body, sender, received_at FROM phone_sms WHERE user_id = ? AND taken_at IS NULL ORDER BY received_at LIMIT 500',
    ).bind(u.uid).all();
    return c.json({ messages: results.map((r) => ({ id: r.id, text: r.body, from: r.sender, receivedAt: r.received_at })) });
  });

  /** History: the last 30 days, newest first, with the text of kept ones and whether they were reviewed. */
  app.get('/finance/sms/log', needUser, async (c) => {
    const u = c.get('user');
    const { results } = await c.env.DB.prepare(
      `SELECT l.at, l.result, l.masked, l.content_type, l.length, s.body, s.received_at, s.taken_at
         FROM phone_log l LEFT JOIN phone_sms s ON s.user_id = l.user_id AND s.id = l.sms_id
        WHERE l.user_id = ? ORDER BY l.at DESC LIMIT 300`,
    ).bind(u.uid).all();
    return c.json({
      log: results.map((r) => ({
        at: r.at, result: r.result, text: r.body ?? r.masked ?? null, masked: !r.body && !!r.masked,
        contentType: r.content_type, length: r.length,
        firstAt: r.received_at, reviewedAt: r.taken_at,
      })),
    });
  });

  /** Clear History. Messages waiting for review stay waiting; only the log goes. */
  app.delete('/finance/sms/log', needUser, async (c) => {
    const u = c.get('user');
    await c.env.DB.prepare('DELETE FROM phone_log WHERE user_id = ?').bind(u.uid).run();
    return c.json({ ok: true });
  });

  app.post('/finance/sms/taken', needUser, async (c) => {
    const u = c.get('user');
    const { ids } = await c.req.json().catch(() => ({}));
    if (!Array.isArray(ids) || !ids.length || ids.length > 500) return c.json({ error: 'Nothing to mark.' }, 400);
    const now = nowIso();
    const db = c.env.DB;
    const stmts = ids.filter((id) => typeof id === 'string' && id.length <= 80)
      .map((id) => db.prepare('UPDATE phone_sms SET taken_at = ? WHERE user_id = ? AND id = ? AND taken_at IS NULL').bind(now, u.uid, id));
    for (let i = 0; i < stmts.length; i += 100) await db.batch(stmts.slice(i, i + 100));
    return c.json({ ok: true });
  });

  app.get('/finance/phone-key', needUser, async (c) => {
    const u = c.get('user');
    const row = await c.env.DB.prepare('SELECT created_at, last_used_at, last_result FROM phone_keys WHERE user_id = ?').bind(u.uid).first();
    return c.json({ key: row ? { createdAt: row.created_at, lastUsedAt: row.last_used_at, lastResult: row.last_result } : null });
  });

  app.post('/finance/phone-key', needUser, async (c) => {
    const u = c.get('user');
    const key = newKey();
    await c.env.DB.prepare(
      `INSERT INTO phone_keys (user_id, key_hash, created_at, last_used_at) VALUES (?, ?, ?, NULL)
       ON CONFLICT (user_id) DO UPDATE SET key_hash = excluded.key_hash, created_at = excluded.created_at, last_used_at = NULL, last_result = NULL`,
    ).bind(u.uid, await sha256(key), nowIso()).run();
    return c.json({ key });
  });

  app.delete('/finance/phone-key', needUser, async (c) => {
    const u = c.get('user');
    await c.env.DB.prepare('DELETE FROM phone_keys WHERE user_id = ?').bind(u.uid).run();
    return c.json({ ok: true });
  });
}
