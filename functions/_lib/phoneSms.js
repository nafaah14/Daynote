/**
 * Finance → transaction SMS from the phone. An automation on the phone (MacroDroid, Tasker)
 * posts each bank message to /api/finance/sms with the account's phone key; the message is
 * kept only when Finance's own SMS reader sees a transaction in it (an OTP, a decline or any
 * other text is dropped, never stored). Import then lists what waits for review.
 *
 *   POST   /api/finance/sms            the phone: header X-Daybook-Key, body JSON {text, from?} or plain text
 *   GET    /api/finance/sms            waiting messages (signed in)
 *   POST   /api/finance/sms/taken      {ids} reviewed — added or set aside
 *   GET    /api/finance/phone-key      is there a key, when it was made and last used
 *   POST   /api/finance/phone-key      a new key (replaces the old one), shown once
 *   DELETE /api/finance/phone-key      turn it off
 */
import { readSms } from '../../src/modules/finance/parse.js';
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
  if (type.includes('form')) {
    const f = new URLSearchParams(raw);
    return { text: f.get('text') || f.get('message') || '', from: f.get('from') };
  }
  return { text: raw, from: null };
}

export function registerPhoneSms(app, needUser) {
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
    await db.prepare('UPDATE phone_keys SET last_used_at = ? WHERE user_id = ?').bind(now, uid).run();
    if (!t) return c.json({ kept: false, reason: 'No text.' });
    if (t.length > MAX_TEXT) return c.json({ kept: false, reason: 'Too long for a transaction SMS.' });
    // The same reader Import uses: not a transaction (OTP, decline, anything else) → dropped.
    if (!readSms(t)) return c.json({ kept: false, reason: 'Not a transaction — not kept.' });

    const hour = new Date(Date.now() - 3600e3).toISOString();
    const recent = await db.prepare('SELECT COUNT(*) AS n FROM phone_sms WHERE user_id = ? AND received_at > ?').bind(uid, hour).first();
    if ((recent?.n ?? 0) >= MAX_PER_HOUR) return c.json({ error: 'Too many messages this hour.' }, 429);

    const id = await sha256(t);
    const res = await db.prepare(
      'INSERT OR IGNORE INTO phone_sms (user_id, id, body, sender, received_at) VALUES (?, ?, ?, ?, ?)',
    ).bind(uid, id, t, from ? String(from).slice(0, 40) : null, now).run();
    await db.prepare('DELETE FROM phone_sms WHERE user_id = ? AND taken_at IS NOT NULL AND taken_at < ?')
      .bind(uid, new Date(Date.now() - KEEP_DAYS * 864e5).toISOString()).run();
    return c.json({ kept: true, duplicate: !res.meta?.changes });
  });

  app.get('/finance/sms', needUser, async (c) => {
    const u = c.get('user');
    const { results } = await c.env.DB.prepare(
      'SELECT id, body, sender, received_at FROM phone_sms WHERE user_id = ? AND taken_at IS NULL ORDER BY received_at LIMIT 500',
    ).bind(u.uid).all();
    return c.json({ messages: results.map((r) => ({ id: r.id, text: r.body, from: r.sender, receivedAt: r.received_at })) });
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
    const row = await c.env.DB.prepare('SELECT created_at, last_used_at FROM phone_keys WHERE user_id = ?').bind(u.uid).first();
    return c.json({ key: row ? { createdAt: row.created_at, lastUsedAt: row.last_used_at } : null });
  });

  app.post('/finance/phone-key', needUser, async (c) => {
    const u = c.get('user');
    const key = newKey();
    await c.env.DB.prepare(
      `INSERT INTO phone_keys (user_id, key_hash, created_at, last_used_at) VALUES (?, ?, ?, NULL)
       ON CONFLICT (user_id) DO UPDATE SET key_hash = excluded.key_hash, created_at = excluded.created_at, last_used_at = NULL`,
    ).bind(u.uid, await sha256(key), nowIso()).run();
    return c.json({ key });
  });

  app.delete('/finance/phone-key', needUser, async (c) => {
    const u = c.get('user');
    await c.env.DB.prepare('DELETE FROM phone_keys WHERE user_id = ?').bind(u.uid).run();
    return c.json({ ok: true });
  });
}
