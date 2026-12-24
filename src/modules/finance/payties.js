/**
 * Finance and Payments: the bank's transfers log themselves against a monthly payment (rent) once
 * you connect it. No screen code.
 *
 * A `payments.item` you connected has `data.match` = { names: [{ key, name }], any }: who the money comes
 * from or goes to. `any`: whatever they send is for it, in any amount and as many parts as they like;
 * else only the exact monthly amount, while a month is unpaid. An entry (`payments.tx`) keeps the
 * transactions it stands for in `data.txns`; `auto` = made here, not typed by you. The transaction has
 * `data.payItem`, so it's never cancelled out against the same amount the other way (money.js).
 *
 * Entries you typed are never changed or doubled: a transfer joins the one it matches, also when
 * you wrote several parts as one amount.
 */
import { monthlyAging, addMonths } from '../../core/paymentsLedger';
import { isOwn, mvrOf } from './money';
import { merchantKey, displayName } from './categories';
import { paysForOf } from './split';

const DAY = 86400000;
const cents = (n) => Math.round((Number(n) || 0) * 100);
const gap = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / DAY);
/** A typed entry's day may be this far from the bank's. */
const NEAR = 5;
/** Parts written as one entry: from a few days before it to two weeks after. */
const PARTS = { before: 3, after: 14, most: 5, from: 8 };
/** Paid this many days before a month ends can be for the next one. */
const EARLY = 5;

export const dirOf = (item) => (item.data.kind === 'pay' ? 'out' : 'in');
export const payKeys = (t) => [merchantKey(t.title), merchantKey(displayName(t.data.party || ''))].filter(Boolean);
const named = (t, names) => payKeys(t).some((k) => names.some((n) => n.key === k));
const entriesOf = (fin, item) => fin.payTx.filter((p) => p.data.itemId === item.id);

/** Transaction id → its entry. */
export function entryOf(fin) {
  const by = new Map();
  fin.payTx.forEach((p) => (p.data.txns || []).forEach((id) => by.set(id, p)));
  return by;
}

/** Could it be for this payment? One in a split only joins an entry you typed. */
const fits = (fin, item, t, used) => t.data.dir === dirOf(item) && t.data.mvr > 0 && !isOwn(t.data) && !used.has(t.id) && !fin.debtOf.has(t.id)
  && (!t.data.payItem || t.data.payItem === item.id) && !(t.data.notPay || []).includes(item.id);
const whole = (t) => !t.data.split && !paysForOf(t.data).length && !t.data.skip;

/** Typed entries and the transfers they stand for: [{ entry, txns }]. */
export function joinTyped(entries, pool) {
  const free = new Set(pool);
  const open = new Set(entries.filter((p) => !(p.data.txns || []).length && !p.data.auto));
  const out = [];
  const take = (entry, txns) => { open.delete(entry); txns.forEach((t) => free.delete(t)); out.push({ entry, txns }); };
  const pairs = [...open].flatMap((p) => pool.filter((t) => cents(t.data.mvr) === cents(p.data.amount) && Math.abs(gap(t.data.date, p.data.date)) <= NEAR)
    .map((t) => ({ p, t, g: Math.abs(gap(t.data.date, p.data.date)) })));
  pairs.sort((a, b) => a.g - b.g).forEach(({ p, t }) => { if (open.has(p) && free.has(t)) take(p, [t]); });
  // Parts you wrote down as one amount: the ones closest to it that add up exactly.
  [...open].sort((a, b) => a.data.date.localeCompare(b.data.date)).forEach((p) => {
    const near = [...free].filter((t) => { const g = gap(t.data.date, p.data.date); return g >= -PARTS.before && g <= PARTS.after; })
      .sort((a, b) => Math.abs(gap(a.data.date, p.data.date)) - Math.abs(gap(b.data.date, p.data.date))).slice(0, PARTS.from);
    const want = cents(p.data.amount);
    let best = null;
    const far = (l) => Math.max(...l.map((t) => Math.abs(gap(t.data.date, p.data.date))));
    const search = (i, picked, sum) => {
      if (sum === want && picked.length > 1) { if (!best || far(picked) < far(best)) best = [...picked]; return; }
      if (sum >= want || picked.length === PARTS.most) return;
      for (let j = i; j < near.length; j++) search(j + 1, [...picked, near[j]], sum + cents(near[j].data.mvr));
    };
    search(0, [], 0);
    if (best) take(p, best);
  });
  return out;
}

/** The months an amount is for: the month it came in, then the oldest unpaid; what's over goes on the next. */
export function allocate(item, entries, date, amount, now) {
  const { months, credit } = monthlyAging(item.data, entries, now);
  const due = months.map((m) => ({ month: m.month, left: cents(m.pending) }));
  // Paid ahead already covers part of what's open, oldest first.
  let ahead = cents(credit);
  due.forEach((m) => { const c = Math.min(ahead, Math.max(m.left, 0)); m.left -= c; ahead -= c; });
  const own = date.slice(0, 7);
  let left = cents(amount);
  const out = [];
  [...due.filter((m) => m.month === own), ...due.filter((m) => m.month !== own)].forEach((m) => {
    const n = Math.min(left, Math.max(m.left, 0));
    if (n > 0) { out.push({ month: m.month, amount: n / 100, note: '' }); left -= n; }
  });
  const next = due.length ? addMonths(due[due.length - 1].month, 1) : item.data.startMonth;
  if (left > 0) out.push({ month: next, amount: left / 100, note: '' });
  return out;
}

/** For an exact-amount payment: is a month open for it on that day? */
function monthOpen(item, entries, t, now) {
  const { months, credit } = monthlyAging(item.data, entries, now);
  const need = cents(item.data.amount);
  const own = t.data.date.slice(0, 7);
  const open = months.filter((m) => cents(m.pending) >= need && m.month <= own).length - Math.floor(cents(credit) / need);
  if (open > 0) return open;
  // The next month, paid a few days early.
  const next = addMonths(own, 1);
  const early = gap(`${next}-01`, t.data.date) <= EARLY;
  const m = months.find((x) => x.month === next);
  return early && (m ? cents(m.pending) >= need : cents(credit) < need) && !(item.data.endMonth && next > item.data.endMonth) ? 1 : 0;
}

const draftEntry = (item, txns, allocations, amount) => ({
  title: item.title,
  data: { itemId: item.id, amount, date: txns[0].data.date, note: '', allocations, txns: txns.map((t) => t.id), auto: true },
});

/**
 * What connecting `item` to these names does: { joined: [{ entry, txns }], add: [txn], ask: [txn], typed: entries with
 * no transfer }. Nothing is written.
 */
export function planItem(fin, item, match, now = new Date()) {
  const used = new Set(entryOf(fin).keys());
  const entries = entriesOf(fin, item);
  const all = fin.txns.filter((t) => fits(fin, item, t, used) && named(t, match.names));
  const joined = joinTyped(entries, all);
  const taken = new Set(joined.flatMap((j) => j.txns.map((t) => t.id)));
  // Entries made on the way count as paid for the next one.
  const made = [...entries];
  const add = [];
  const ask = [];
  all.filter((t) => !taken.has(t.id) && whole(t) && t.data.date.slice(0, 7) >= item.data.startMonth
    && (!item.data.endMonth || t.data.date.slice(0, 7) <= addMonths(item.data.endMonth, 1)))
    .sort((a, b) => a.data.date.localeCompare(b.data.date) || a.id.localeCompare(b.id))
    .forEach((t) => {
      const need = cents(item.data.amount);
      const times = cents(t.data.mvr) / need;
      if (!match.any && !Number.isInteger(times)) return;
      const open = match.any ? 1 : monthOpen(item, made, t, now);
      if (!match.any && times > 1) { if (open >= times) ask.push(t); return; }
      if (!open) { ask.push(t); return; }
      const allocations = allocate(item, made, t.data.date, t.data.mvr, now);
      made.push({ id: `n${t.id}`, createdAt: t.data.date, ...draftEntry(item, [t], allocations, t.data.mvr) });
      add.push({ t, allocations });
    });
  return { joined, add, ask, typed: entries.filter((p) => !(p.data.txns || []).length && !joined.some((j) => j.entry === p)) };
}

/** Who has sent (or been paid) what you typed for this payment: [{ key, name, hits, count }], the likeliest first. */
export function likelyNames(fin, item) {
  const used = new Set(entryOf(fin).keys());
  const pool = fin.txns.filter((t) => fits(fin, item, t, used));
  const by = new Map();
  pool.forEach((t) => {
    const key = merchantKey(t.title);
    if (!key) return;
    const g = by.get(key) || { key, name: t.title, hits: 0, count: 0, txns: [] };
    g.count++;
    g.txns.push(t);
    by.set(key, g);
  });
  const entries = entriesOf(fin, item);
  by.forEach((g) => { g.hits = joinTyped(entries, g.txns).length; });
  return [...by.values()].map(({ txns: _t, ...g }) => g).sort((a, b) => b.hits - a.hits || a.count - b.count || a.name.localeCompare(b.name));
}

/**
 * The names to start with: the likeliest (or `first`, from a transaction), and anyone else whose
 * transfers explain entries the others don't, when nearly all they send is for it.
 */
export function startNames(fin, item, likely, first = null) {
  const top = first ? likely.find((x) => x.key === merchantKey(first.title)) : likely[0]?.hits > 1 && likely[0];
  if (!top) return [];
  const names = [{ key: top.key, name: top.name }];
  let best = planItem(fin, item, { names, any: true }).joined.length;
  likely.filter((x) => x !== top && x.hits && x.count <= x.hits + 1).forEach(({ key, name }) => {
    const n = planItem(fin, item, { names: [...names, { key, name }], any: true }).joined.length;
    if (n > best) { names.push({ key, name }); best = n; }
  });
  return names;
}

/** `txns` stop standing for anything in Payments. `gone`: they were deleted, so they may come back. */
function dropFrom(entry, keep, now, gone) {
  if (keep.length) return { ...entry, data: { ...entry.data, txns: keep } };
  if (entry.data.auto) return { ...entry, deletedAt: now, data: { ...entry.data, gone } };
  return { ...entry, data: { ...entry.data, txns: [] } };
}

/**
 * Everything to write so Payments follows the bank: { write: records, draft: new entries [{ title, data }], asks: [{ t, item }] }.
 * Running it again on the result changes nothing.
 */
export function syncPay(fin, now = new Date()) {
  const iso = now.toISOString();
  const byId = new Map(fin.txns.map((t) => [t.id, t]));
  const items = new Map(fin.payItems.map((i) => [i.id, i]));
  const txn = new Map();
  const entry = new Map();
  const setTxn = (t, patch) => { const cur = txn.get(t.id) || t; txn.set(t.id, { ...cur, data: { ...cur.data, ...patch } }); };

  // An entry you deleted in Payments: its transfer isn't for it, and isn't logged again.
  const refused = new Map();
  fin.payGone.forEach((p) => { if (!p.data.gone && items.has(p.data.itemId)) (p.data.txns || []).forEach((id) => refused.set(id, p.data.itemId)); });
  const linked = entryOf(fin);
  // Entries whose transfers are gone, or changed amount or day since.
  fin.payTx.forEach((p) => {
    const ids = p.data.txns || [];
    const item = items.get(p.data.itemId);
    if (!ids.length || !item) return;
    const live = ids.filter((id) => byId.has(id) && !isOwn(byId.get(id).data) && byId.get(id).data.dir === dirOf(item));
    let next = live.length === ids.length ? p : dropFrom(p, live, iso, true);
    const sum = live.reduce((n, id) => n + cents(mvrOf(byId.get(id).data, fin.settings).value), 0) / 100;
    const date = live.length ? byId.get(live[0]).data.date : p.data.date;
    if (!next.deletedAt && p.data.auto && !p.data.edited && live.length && (cents(sum) !== cents(p.data.amount) || date !== p.data.date)) {
      next = { ...next, data: { ...next.data, date, amount: sum, allocations: allocate(item, entriesOf(fin, item).filter((x) => x.id !== p.id), date, sum, now) } };
    }
    if (next !== p) entry.set(p.id, next);
    live.forEach((id) => { if (byId.get(id).data.payItem !== item.id) setTxn(byId.get(id), { payItem: item.id }); });
    ids.filter((id) => byId.has(id) && !live.includes(id)).forEach((id) => setTxn(byId.get(id), { payItem: null }));
  });
  fin.txns.forEach((t) => {
    if (!t.data.payItem || linked.has(t.id)) return;
    const no = refused.get(t.id);
    if (no) setTxn(t, { payItem: null, notPay: [...new Set([...(t.data.notPay || []), no])] });
    else if (!items.has(t.data.payItem)) setTxn(t, { payItem: null });
  });

  const work = { ...fin, txns: fin.txns.map((t) => txn.get(t.id) || t), payTx: fin.payTx.map((p) => entry.get(p.id) || p).filter((p) => !p.deletedAt) };
  const drafts = [];
  const asks = [];
  work.payItems.filter((i) => i.data.match?.names?.length && i.data.active !== false).forEach((item) => {
    const p = planItem(work, item, item.data.match, now);
    p.joined.forEach(({ entry: e, txns }) => {
      entry.set(e.id, { ...e, data: { ...e.data, txns: txns.map((t) => t.id) } });
      txns.forEach((t) => setTxn(t, { payItem: item.id }));
    });
    p.add.forEach(({ t, allocations }) => {
      drafts.push(draftEntry(item, [t], allocations, t.data.mvr));
      setTxn(t, { payItem: item.id });
    });
    p.ask.forEach((t) => asks.push({ t, item }));
  });
  return { write: [...txn.values(), ...entry.values()], drafts, asks };
}

/** One transfer put on a payment by you: joins the entry it matches, else makes one. */
export function payWith(fin, t, item, now = new Date()) {
  const flagged = { ...t, data: { ...t.data, payItem: item.id, notPay: (t.data.notPay || []).filter((x) => x !== item.id), own: isOwn(t.data) ? false : t.data.own } };
  const [j] = joinTyped(entriesOf(fin, item), [t]);
  if (j) return { write: [flagged, { ...j.entry, data: { ...j.entry.data, txns: [t.id] } }], drafts: [] };
  const amount = mvrOf(t.data, fin.settings).value;
  return { write: [flagged], drafts: [draftEntry(item, [t], allocate(item, entriesOf(fin, item), t.data.date, amount, now), amount)] };
}

/** It isn't for this payment: out of its entry, and not logged again. */
export function unpay(fin, t, itemId, now = new Date()) {
  const entry = entryOf(fin).get(t.id);
  const flagged = { ...t, data: { ...t.data, payItem: null, notPay: [...new Set([...(t.data.notPay || []), itemId])] } };
  if (!entry) return { write: [flagged], drafts: [] };
  const keep = entry.data.txns.filter((id) => id !== t.id);
  let next = dropFrom(entry, keep, now.toISOString(), true);
  if (keep.length && entry.data.auto) {
    const item = fin.payItems.find((i) => i.id === entry.data.itemId);
    const sum = keep.reduce((n, id) => n + (fin.txns.find((x) => x.id === id)?.data.mvr || 0), 0);
    next = { ...next, data: { ...next.data, amount: sum, allocations: allocate(item, entriesOf(fin, item).filter((x) => x.id !== entry.id), entry.data.date, sum, now) } };
  }
  return { write: [flagged, next], drafts: [] };
}
