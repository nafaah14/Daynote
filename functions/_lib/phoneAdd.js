/**
 * The home screen's "To add" widget (Glass Launcher): the phone's waiting bank messages, ready
 * to show, and one of them added to Finance or set aside. The same code as Import does the
 * matching, so approving here is the same as approving in the app.
 *
 *   GET  /api/finance/sms/pending   { items: [{ id, title, amount, cur, account, date, time, cat, out, known }], more }
 *   POST /api/finance/sms/decide    { id, add } → add it (or join the statement row it is), or set it aside
 */
import { readSms } from '../../src/modules/finance/parse.js';
import { financeFrom, planRecords, plan, TXN, WIDGET } from '../../src/modules/finance/load.js';
import { widgetFigures } from '../../src/modules/finance/figures.js';
import { keyOf } from '../../src/modules/finance/balance.js';
import { CAT } from '../../src/modules/finance/categories.js';
import { makeRecord } from '../../src/core/db/schema.js';
import { nowIso } from './session.js';

const SHOWN = 6;

export async function load(db, uid) {
  const { results } = await db.prepare("SELECT body FROM records WHERE user_id = ? AND type >= 'finance.' AND type < 'finance/'").bind(uid).all();
  return financeFrom(results.map((r) => JSON.parse(r.body)));
}

export async function save(db, uid, records) {
  const stmts = records.map((rec) => db.prepare(
    `INSERT INTO records (user_id, id, type, updated_at, due_at, snooze_until, body) VALUES (?, ?, ?, ?, NULL, NULL, ?)
     ON CONFLICT (user_id, id) DO UPDATE SET updated_at = excluded.updated_at, body = excluded.body`,
  ).bind(uid, rec.id, rec.type, rec.updatedAt, JSON.stringify(rec)));
  for (let i = 0; i < stmts.length; i += 100) await db.batch(stmts.slice(i, i + 100));
}

/** Today and this month in Maldives time (the server runs on UTC). */
export const maldives = () => new Date(Date.now() + 5 * 3600e3).toISOString();

/** The home screen's figures worked out again and saved, so the balance there moves too. */
export async function saveFigures(db, uid) {
  const after = await load(db, uid);
  const data = widgetFigures(after, maldives().slice(0, 10), maldives().slice(0, 7));
  const now = nowIso();
  const rec = after.widgetRec
    ? { ...after.widgetRec, data, updatedAt: now }
    : makeRecord(WIDGET, { title: 'Finance figures for the home screen', data });
  await save(db, uid, [rec]);
}

/** One waiting message as the widget shows it. */
export function pendingItem(fin, id, text) {
  const row = readSms(text);
  if (!row) return null;
  const p = plan(fin, [row]);
  // New, or the transaction it joins (a statement row, one you typed), or one already there.
  const made = p.create[0] || p.update[0];
  const d = made?.data || row;
  const own = d.own ?? d.ownAuto;
  const key = keyOf(d, fin.settings.accounts);
  const account = fin.settings.accounts.byKey.get(key)?.name || (row.card ? `Card ··${row.card}` : row.bank || '');
  return {
    id, title: (own && fin.settings.accounts.byKey.get(d.other)?.name) || made?.title || row.party, amount: row.fx ?? row.mvr, cur: row.cur || 'MVR', account,
    date: row.date, time: row.time || null, cat: CAT[own ? 'own' : d.cat]?.label || null, out: row.dir === 'out',
    // Already in Finance: approving only clears it from the list.
    known: !p.create.length,
  };
}

export function registerPhoneAdd(app, needUser) {
  app.get('/finance/sms/pending', needUser, async (c) => {
    const u = c.get('user');
    const { results } = await c.env.DB.prepare(
      'SELECT id, body FROM phone_sms WHERE user_id = ? AND taken_at IS NULL ORDER BY received_at DESC LIMIT 200',
    ).bind(u.uid).all();
    if (!results.length) return c.json({ items: [], more: 0 });
    const fin = await load(c.env.DB, u.uid);
    const items = results.slice(0, SHOWN).map((r) => pendingItem(fin, r.id, r.body)).filter(Boolean);
    return c.json({ items, more: results.length - Math.min(results.length, SHOWN) });
  });

  app.post('/finance/sms/decide', needUser, async (c) => {
    const u = c.get('user');
    const db = c.env.DB;
    const { id, add } = await c.req.json().catch(() => ({}));
    if (typeof id !== 'string' || !id || id.length > 80 || typeof add !== 'boolean') return c.json({ error: 'Nothing to do.' }, 400);
    const sms = await db.prepare('SELECT body FROM phone_sms WHERE user_id = ? AND id = ? AND taken_at IS NULL').bind(u.uid, id).first();
    if (!sms) return c.json({ ok: true, gone: true });
    // Claimed first, so two taps can't add it twice; let go again if saving fails.
    const claim = await db.prepare('UPDATE phone_sms SET taken_at = ? WHERE user_id = ? AND id = ? AND taken_at IS NULL').bind(nowIso(), u.uid, id).run();
    if (!claim.meta?.changes) return c.json({ ok: true, gone: true });
    const row = readSms(sms.body);
    if (!add || !row) return c.json({ ok: true, added: 0 });
    try {
      const fin = await load(db, u.uid);
      const p = plan(fin, [row]);
      const records = planRecords(fin, p, { files: [], sms: 1, revive: true }, makeRecord);
      await save(db, u.uid, records);
      await saveFigures(db, u.uid);
      return c.json({ ok: true, added: records.filter((r) => r.type === TXN).length });
    } catch (e) {
      await db.prepare('UPDATE phone_sms SET taken_at = NULL WHERE user_id = ? AND id = ?').bind(u.uid, id).run();
      console.log(`sms decide: ${e.stack || e.message}`);
      return c.json({ error: "Couldn't add it. Try again." }, 500);
    }
  });
}
