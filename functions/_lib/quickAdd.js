/**
 * The home screen's own "Add" (Glass Launcher): what to offer, and saving what was typed, the same
 * way as Finance's quick add.
 *
 *   GET  /api/finance/quick   { accounts, currencies, cats: { out, in }, places: { out: { card… }, in } }
 *   POST /api/finance/add     { dir: 'out'|'in', method, account, amount, cur, date, name, cat?, note?, force? }
 *                           | { dir: 'move', from, to, amount, date }
 *                             → { ok, added } or { twin } (one like it is there; send force to add anyway)
 */
import { planRecords, plan, TXN, ACCOUNT } from '../../src/modules/finance/load.js';
import { txnFields, moveFields, cashStart, CASH } from '../../src/modules/finance/entry.js';
import { METHODS, placesFor, usualCat, alreadyThere } from '../../src/modules/finance/quick.js';
import { CAT, pickableFor, displayName, placeName, merchantKey } from '../../src/modules/finance/categories.js';
import { CURRENCY_LIST } from '../../src/modules/finance/money.js';
import { makeRecord } from '../../src/core/db/schema.js';
import { load, save, saveFigures, maldives } from './phoneAdd.js';

const PLACES = 40;
const WAYS = { out: METHODS.map((m) => m.id), in: ['transfer', 'cash'] };

/** What the pop-up offers. */
export function quickOptions(fin, today) {
  const accounts = fin.settings.accounts.list.filter((a) => !a.closed)
    .map((a) => ({ key: a.key, name: a.name, kind: a.kind, currency: a.currency || 'MVR' }));
  const cats = {};
  const places = {};
  for (const dir of ['out', 'in']) {
    cats[dir] = pickableFor(dir).map((c) => ({ id: c.id, label: CAT[c.id].label }));
    places[dir] = Object.fromEntries(WAYS[dir].map((way) => [way, placesFor(fin.txns, dir, way, today).slice(0, PLACES)
      .map((p) => ({ name: p.name, cat: usualCat(fin.txns, p.name, dir, fin.rules, way) }))]));
  }
  return { accounts, currencies: CURRENCY_LIST, cats, places };
}

const day = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const text = (s, max) => (typeof s === 'string' ? s.trim().slice(0, max) : '');

/**
 * What to write for one typed entry: { records, move } to save, { twin } to ask first, or
 * { error }. `now` = { date, time } in Maldives.
 */
export function quickRecords(fin, body, now) {
  const { dir, date } = body || {};
  const amount = Math.round(Number(body?.amount) * 100) / 100;
  if (!(amount > 0 && amount < 1e10)) return { error: 'Put in an amount.' };
  if (!day(date) || date > now.date) return { error: 'Pick a day, not after today.' };
  const byKey = fin.settings.accounts.byKey;
  const open = (k) => byKey.has(k) && !byKey.get(k).closed;

  if (dir === 'move') {
    const { from, to } = body;
    if (!open(from) || byKey.get(from).kind === 'cash') return { error: 'Pick the account it came from.' };
    if (from === to || !(open(to) || to === CASH)) return { error: 'Pick the account it went to.' };
    const records = [];
    if (to === CASH && !byKey.has(CASH)) {
      records.push(makeRecord(ACCOUNT, { title: CASH, data: { key: CASH, bank: null, last4: null, currency: 'MVR', cards: [], ...cashStart(date) } }));
    }
    records.push(makeRecord(TXN, moveFields(fin, { from, to, amount, date })));
    return { records, move: true };
  }

  if (dir !== 'out' && dir !== 'in') return { error: 'Expense, Income or Move?' };
  const { method, cur } = body;
  if (!WAYS[dir].includes(method)) return { error: 'Pick how.' };
  if (!CURRENCY_LIST.includes(cur)) return { error: 'Unknown currency.' };
  const cash = method === 'cash';
  const account = cash ? CASH : body.account || null;
  if (!cash && account && !open(account)) return { error: 'That account is gone. Pick another.' };
  const typed = text(body.name, 80);
  if (!typed) return { error: dir === 'in' ? 'Who is it from?' : 'Where was it?' };
  const known = placesFor(fin.txns, dir, method, now.date).find((p) => merchantKey(p.name) === merchantKey(typed));
  const name = known?.name || placeName(displayName(typed), fin.settings);
  const cat = pickableFor(dir).some((c) => c.id === body.cat) ? body.cat : usualCat(fin.txns, name, dir, fin.rules, method);
  if (!body.force) {
    const twin = alreadyThere(fin.txns, { dir, amount, cur, date }, fin.settings);
    if (twin) return { twin: { name: twin.title, date: twin.data.date } };
  }
  return { records: [makeRecord(TXN, txnFields(fin, { dir, amount, cur, date, name, cat, method, account, note: text(body.note, 200) }, now))] };
}

export function registerQuickAdd(app, needUser) {
  app.get('/finance/quick', needUser, async (c) => {
    const fin = await load(c.env.DB, c.get('user').uid);
    return c.json(quickOptions(fin, maldives().slice(0, 10)));
  });

  app.post('/finance/add', needUser, async (c) => {
    const { uid } = c.get('user');
    const db = c.env.DB;
    const body = await c.req.json().catch(() => null);
    const now = { date: maldives().slice(0, 10), time: maldives().slice(11, 16) };
    const made = quickRecords(await load(db, uid), body, now);
    if (made.error) return c.json({ error: made.error }, 400);
    if (made.twin) return c.json({ twin: made.twin });
    await save(db, uid, made.records);
    try {
      // A move may settle what was waiting on it: worked out again, as Finance does.
      if (made.move) {
        const fin = await load(db, uid);
        await save(db, uid, planRecords(fin, plan(fin, []), null, makeRecord));
      }
      await saveFigures(db, uid);
    } catch (e) {
      // It is saved; only the tidying failed, and Finance does that again when opened.
      console.log(`quick add: ${e.stack || e.message}`);
    }
    return c.json({ ok: true, added: 1 });
  });
}
