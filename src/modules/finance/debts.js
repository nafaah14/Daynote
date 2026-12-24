/**
 * Owed: money you should get back ('get') and money you have to return ('give'), as `finance.debt`
 * records: { dir, person, amount, date, txnId (the transaction it began with, or null), paid: [{ txnId } |
 * { id, date, amount }] (a transfer, or typed by hand), off (written off), due, monthly, note, not: [] }.
 *
 * What counts is worked out here every time, like split.js: what you lent isn't spending and what
 * you borrowed isn't income; paying it back is neither, except what goes beyond the amount (interest).
 * What's written off counts again on the first transaction. Balances aren't touched. No screen code.
 */
import { mvrOf, isOwn } from './money';
import { paysForOf } from './split';
import { merchantKey } from './categories';

const cents = (n) => Math.round((Number(n) || 0) * 100);

/** Every transaction any debt uses: id → the debt. */
export function debtTxns(debts) {
  const by = new Map();
  debts.forEach((d) => {
    if (d.data.txnId) by.set(d.data.txnId, d);
    (d.data.paid || []).forEach((p) => p.txnId && by.set(p.txnId, d));
  });
  return by;
}

/** In as a move or a split too: that comes first until you settle it (settle.js 'twice'). */
export const clashes = (d) => isOwn(d) || !!d.split || paysForOf(d).length > 0;

/**
 * { txns, debts }: the transactions with `myMvr` (what counts) and `owed`, and each debt with
 * `sum` = { got (paid so far), left, off, parts: [{ txn | null, id, date, amount, take }], source, gone }.
 */
export function applyDebts(txns, debts, settings) {
  const byId = new Map(txns.map((t) => [t.id, t]));
  const mine = new Map();
  const list = debts.map((r) => {
    const d = r.data;
    const source = byId.get(d.txnId) || null;
    const off = cents(d.off);
    let gone = d.txnId && !source ? 1 : 0;
    const parts = (d.paid || []).map((p) => {
      if (!p.txnId) return { id: p.id, txn: null, date: p.date, value: cents(p.amount) };
      const txn = byId.get(p.txnId);
      if (!txn) { gone++; return null; }
      return { id: txn.id, txn, date: txn.data.date, value: cents(mvrOf(txn.data, settings).value) };
    }).filter(Boolean).sort((a, b) => a.date.localeCompare(b.date));
    let left = cents(d.amount);
    parts.forEach((p) => {
      p.take = Math.min(p.value, left);
      left -= p.take;
      if (p.txn && !clashes(p.txn.data)) mine.set(p.id, { myMvr: (p.value - p.take) / 100, owed: d.dir === 'get' ? 'gotback' : 'gaveback' });
    });
    left = Math.max(left - off, 0);
    if (source && !clashes(source.data)) {
      mine.set(source.id, { myMvr: Math.max(cents(mvrOf(source.data, settings).value) - cents(d.amount) + off, 0) / 100, owed: d.dir });
    }
    return {
      ...r,
      sum: {
        got: parts.reduce((n, p) => n + p.take, 0) / 100, left: left / 100, off: off / 100, source, gone,
        parts: parts.map((p) => ({ ...p, amount: p.value / 100, take: p.take / 100 })),
      },
    };
  });
  return {
    debts: list,
    txns: txns.map((t) => {
      const m = mine.get(t.id);
      if (!m && t.data.owed === undefined) return t;
      const { owed: _owed, ...data } = t.data;
      return { ...t, data: { ...data, ...m } };
    }),
  };
}

export const isOpen = (debt) => debt.sum.left > 0.004;
export const totalOwed = (debts, dir) => debts.filter((d) => d.data.dir === dir).reduce((n, d) => n + d.sum.left, 0);
/** Its next due day: the one you set, else the next monthly installment not yet covered. */
export function dueOf(debt) {
  const d = debt.data;
  if (!isOpen(debt)) return null;
  if (!d.monthly) return d.due || null;
  // One installment a month from the first due day (or a month after it began).
  const start = d.due || addMonth(d.date, 1);
  return addMonth(start, Math.floor((debt.sum.got + 0.004) / d.monthly));
}
/** The same day n months on, or that month's last. */
export function addMonth(iso, n) {
  const [y, m, day] = iso.split('-').map(Number);
  const last = new Date(Date.UTC(y, m + n, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(day, last))).toISOString().slice(0, 10);
}

const nameKey = (s) => merchantKey(s);

/** Free to be part of one: nothing else uses it. */
export const isFree = (fin, t) => !clashes(t.data) && !t.data.payItem && !fin.debtOf.has(t.id) && !t.data.skip;

/** Transfers that could be paying a debt back: the other way, from its person first, newest first. */
export function repaymentsFor(fin, debt, q = '') {
  const back = debt.data.dir === 'get' ? 'in' : 'out';
  const want = q.trim().toLowerCase().replace(/^#/, '').replace(/,/g, '');
  const who = nameKey(debt.data.person);
  const same = (t) => nameKey(t.title) === who;
  return fin.txns
    .filter((t) => t.data.dir === back && isFree(fin, t)
      && (want ? `${t.title} ${mvrOf(t.data, fin.settings).value.toFixed(2)} ${fin.refs.get(t.id)} ${t.data.note || ''}`.toLowerCase().includes(want) : t.data.date >= debt.data.date))
    .sort((a, b) => same(b) - same(a) || b.data.date.localeCompare(a.data.date));
}

/** Transfers from (or to) the person of an open one, not used or refused yet: asked about, never tied alone. */
export function repaymentAsks(fin) {
  const asked = new Set();
  return fin.debts.filter(isOpen).flatMap((debt) => {
    const who = nameKey(debt.data.person);
    return repaymentsFor(fin, debt)
      .filter((t) => nameKey(t.title) === who && !(debt.data.not || []).includes(t.id) && !asked.has(t.id) && asked.add(t.id))
      .map((t) => ({ t, debt }));
  });
}
