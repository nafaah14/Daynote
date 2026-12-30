import { addDays, movements, positions, nowParts, keyOf } from './balance';

/**
 * Credit cards: what is still to pay, purchase by purchase. A card doesn't run by the month: a
 * statement goes from one statement day to the next (10 Nov – 10 Dec) and is to be paid before
 * the month it closes in ends. A payment clears the oldest purchases first, whatever its amount,
 * so what you owe now is always the newest purchases that add up to it. Worked out that way
 * round it holds with old statements missing, and never disagrees with the balance.
 */

const DAY_OF = 10;
const round2 = (n) => Math.round(n * 100) / 100;
const pad = (n) => String(n).padStart(2, '0');
const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
/** The statement day of a month (1–12), kept inside it. */
const closing = (y, m, day) => { const d = new Date(Date.UTC(y, m - 1, 1)); const [yy, mm] = [d.getUTCFullYear(), d.getUTCMonth() + 1]; return `${yy}-${pad(mm)}-${pad(Math.min(day, lastDay(yy, mm)))}`; };

/** The day the statement with this date on it closes. */
export function closeOf(date, day) {
  const [y, m] = date.split('-').map(Number);
  const c = closing(y, m, day);
  return date <= c ? c : closing(y, m + 1, day);
}
/** The statement closing that day: { close, from, due }: due is the last day of its month. */
export function statementOf(close, day) {
  const [y, m] = close.split('-').map(Number);
  return { close, from: addDays(closing(y, m - 1, day), 1), due: `${close.slice(0, 8)}${pad(lastDay(y, m))}` };
}

/** The day of the month a card's statement closes: yours, its last statement's, else the 10th. */
export function statementDay(acc, txns) {
  if (acc.stDay) return acc.stDay;
  const to = txns.reduce((l, { data: d }) => (d.account === acc.key && d.stTo > l ? d.stTo : l), '');
  return to ? Number(to.slice(8)) : DAY_OF;
}

const cache = new WeakMap();

/**
 * A card now: { acc, day, owed (in its currency; minus = paid ahead), pending: [{ t, amount, left,
 * close, due }] newest first, older (owed from before what's here), bills: the statement running,
 * the last one closed and any with something left, newest first: { close, from, due, spent, left,
 * open, late } , known: the first day its own purchases are here }. Null without a balance.
 */
export function cardStatus(fin, key, today = nowParts().date) {
  const seen = cache.get(fin) || new Map();
  cache.set(fin, seen);
  if (!seen.has(`${key}|${today}`)) seen.set(`${key}|${today}`, work(fin, key, today));
  return seen.get(`${key}|${today}`);
}

function work(fin, key, today) {
  const ctx = fin.settings.accounts;
  if (ctx.byKey.get(key)?.kind !== 'card') return null;
  const acc = positions(ctx, fin.txns, fin.settings, null, today).accounts.find((a) => a.key === key);
  if (!acc || acc.balance == null) return null;
  const day = statementDay(acc, fin.txns);
  const since = new Set(acc.since.map((r) => r.t.id));
  // Bought before the statement's end but not on it: it comes on the next one.
  const closes = (r) => {
    if (r.t.data.stTo) return r.t.data.stTo;
    const c = closeOf(r.date, day);
    return acc.statementTo && c <= acc.statementTo && since.has(r.t.id) ? closeOf(addDays(acc.statementTo, 1), day) : c;
  };
  const rows = movements(ctx, fin.txns, fin.settings).get(key);
  const at = (r) => `${r.date}${r.time || '99:99'}`;
  const bought = rows
    // One before the balance that no statement has isn't in the balance either.
    .filter((r) => r.delta < 0 && (r.statement || since.has(r.t.id) || acc.anchorUsed?.kind === 'typed'))
    .sort((a, b) => at(b).localeCompare(at(a)) || (b.t.data.seq ?? 0) - (a.t.data.seq ?? 0));

  const owed = round2(-acc.balance) || 0;
  let rest = Math.max(owed, 0);
  const pending = [];
  const bills = new Map();
  const closesOn = new Map();
  const bill = (close) => {
    if (!bills.has(close)) bills.set(close, { ...statementOf(close, day), spent: 0, left: 0 });
    return bills.get(close);
  };
  bought.forEach((r) => {
    const amount = round2(-r.delta);
    const b = bill(closes(r));
    closesOn.set(r.t.id, b.close);
    b.spent = round2(b.spent + amount);
    const left = Math.min(rest, amount);
    if (left <= 0) return;
    rest = round2(rest - left);
    b.left = round2(b.left + left);
    pending.push({ t: r.t, amount, left: round2(left), close: b.close, due: b.due });
  });
  const now = closeOf(today, day);
  const last = closeOf(addDays(statementOf(now, day).from, -1), day);
  bill(now);
  bill(last);
  const list = [...bills.values()].filter((b) => b.left > 0 || b.close === now || b.close === last)
    .map((b) => ({ ...b, open: b.close >= today, late: b.left > 0 && b.due < today }))
    .sort((a, b) => b.close.localeCompare(a.close));
  return { acc, day, owed, pending, older: rest, bills: list, known: bought.length ? bought[bought.length - 1].date : null,
    // The statement a row is on: a payment's goes by its day.
    closeFor: (t) => closesOn.get(t.id) || t.data.stTo || closeOf(t.data.date, day) };
}

/** What a purchase on a card still has to pay (null: not on a card, or not a purchase). */
export function clearedOf(fin, t) {
  const key = keyOf(t.data, fin.settings.accounts);
  const s = t.data.dir === 'out' && key ? cardStatus(fin, key) : null;
  return s ? { s, p: s.pending.find((p) => p.t.id === t.id) || null } : null;
}
