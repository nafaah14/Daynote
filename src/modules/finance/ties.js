/**
 * What each transaction belongs with, and changing it. No screen code.
 *
 *  - 'move':    the other side of money moved between your accounts (balance.js movesOf). Matched
 *               on its own, or tied by you: `data.moveWith` on both sides, which always wins.
 *               `data.apart` lists the ones you said it isn't, so they aren't matched again.
 *  - 'pays' / 'paidBy': money back and the payment it covers (split.js `paysFor`).
 *  - 'cancels': the same amount in and out (money.js passPairs).
 *
 * Undoing or taking over a tie never hides money: a side left alone stays a move without its other
 * account, so settle.js keeps it pinned until you say what it is.
 */
import { movesOf, transferRef, keyOf, daysBetween } from './balance';
import { isPassed, mvrOf } from './money';
import { paysForOf } from './split';

/* ------------------------------ numbers --------------------------------- */

// No I, L, O or U: nothing to misread.
const ABC = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** A record's short number ("7K3QF"): always the same for the same record, on every device. */
export function refOf(id, length = 5) {
  let a = 0x811c9dc5;
  let b = 0x1000193;
  for (let i = 0; i < id.length; i++) {
    a = Math.imul(a ^ id.charCodeAt(i), 0x01000193) >>> 0;
    b = Math.imul(b ^ id.charCodeAt(i), 0x85ebca6b) >>> 0;
    b = (b ^ (b >>> 13)) >>> 0;
  }
  let out = '';
  for (let i = 0; i < length; i++) out += ABC[((i % 2 ? b : a) >>> (5 * (i >> 1))) & 31];
  return out;
}

/** id → number. Should two ever share one, the later gets a longer one. */
export function refsOf(recs) {
  const used = new Set();
  const refs = new Map();
  [...recs].sort((x, y) => (x.createdAt || '').localeCompare(y.createdAt || '') || x.id.localeCompare(y.id)).forEach((r) => {
    let n = 5;
    while (used.has(refOf(r.id, n)) && n < 12) n++;
    used.add(refOf(r.id, n));
    refs.set(r.id, refOf(r.id, n));
  });
  return refs;
}

/** The transaction a typed number means ("#7K3QF" or "7k3qf"), or null. */
export function byRef(fin, text) {
  const want = String(text || '').trim().replace(/^#/, '').toUpperCase();
  return (want.length >= 5 && fin.txns.find((t) => fin.refs.get(t.id) === want)) || null;
}

/* ------------------------------- reading -------------------------------- */

const cache = new WeakMap();

/** id → [{ kind, t (the other one), by: 'you' | 'number' | 'match' }]. */
export function tiesOf(fin) {
  if (cache.has(fin)) return cache.get(fin);
  const by = new Map();
  const add = (id, tie) => by.set(id, [...(by.get(id) || []), tie]);
  const byId = new Map(fin.txns.map((t) => [t.id, t]));
  movesOf(fin.settings.accounts, fin.txns, fin.settings).filter((m) => m.both).forEach(({ t, tin, tied }) => {
    const how = tied ? 'you' : transferRef(t.data) && transferRef(t.data) === transferRef(tin.data) ? 'number' : 'match';
    add(t.id, { kind: 'move', t: tin, by: how });
    add(tin.id, { kind: 'move', t, by: how });
  });
  fin.txns.forEach((t) => {
    paysForOf(t.data).forEach((id) => {
      const p = byId.get(id);
      if (!p?.data.split) return;
      add(t.id, { kind: 'pays', t: p, by: 'you' });
      add(p.id, { kind: 'paidBy', t, by: 'you' });
    });
    const o = isPassed(t.data) && byId.get(t.data.passWith);
    if (o) add(t.id, { kind: 'cancels', t: o, by: 'match' });
  });
  cache.set(fin, by);
  return by;
}

/** The other side of a move, or null. */
export const moveSide = (fin, id) => (tiesOf(fin).get(id) || []).find((x) => x.kind === 'move')?.t || null;

/** What could be the other side: the other way, on another account, the closest amount and day first. */
export function sidesFor(fin, t, q = '') {
  const ctx = fin.settings.accounts;
  const key = keyOf(t.data, ctx);
  const value = (x) => mvrOf(x.data, fin.settings).value;
  const mine = value(t);
  const want = q.trim().toLowerCase().replace(/^#/, '');
  const text = (x) => `${x.title} ${value(x).toFixed(2)} ${fin.refs.get(x.id)} ${x.data.account || ''} ${x.data.note || ''}`.toLowerCase();
  const off = (x) => Math.abs(value(x) - mine);
  const gap = (x) => Math.abs(daysBetween(x.data.date, t.data.date));
  return fin.txns
    .filter((x) => x.id !== t.id && x.data.dir !== t.data.dir && !(key && keyOf(x.data, ctx) === key)
      && (want ? text(x).includes(want.replace(/,/g, '')) : gap(x) <= 14))
    .sort((a, b) => off(a) - off(b) || gap(a) - gap(b));
}

/* ------------------------------- changing ------------------------------- */

/** Alone again: still a move, its other account not known, so it's pinned until settled. */
const ALONE = { own: true, other: null, moveWith: null, settled: false, unpinned: false };
const without = (list, id) => (list || []).filter((x) => x !== id);

/** Collects changes to records by id. */
function editor(txns) {
  const byId = new Map(txns.map((t) => [t.id, t]));
  const changed = new Map();
  const get = (id) => changed.get(id) || byId.get(id);
  return {
    get,
    set: (id, patch) => { const t = get(id); if (t) changed.set(id, { ...t, data: { ...t.data, ...patch } }); },
    list: () => [...changed.values()],
  };
}

/** These two are one move. Whoever either was matched with before is left alone (and pinned). */
export function tieMove(fin, aId, bId) {
  const e = editor(fin.txns);
  [aId, bId].forEach((id) => {
    const was = moveSide(fin, id);
    if (was && was.id !== aId && was.id !== bId) e.set(was.id, ALONE);
  });
  [[aId, bId], [bId, aId]].forEach(([id, other]) => {
    e.set(id, { ...ALONE, moveWith: other, apart: without(e.get(id).data.apart, other), checked: true });
  });
  return e.list();
}

/** These two aren't one move: never matched with each other again. */
export function untieMove(fin, aId, bId) {
  const e = editor(fin.txns);
  [[aId, bId], [bId, aId]].forEach(([id, other]) => {
    if (e.get(id)) e.set(id, { ...ALONE, apart: [...without(e.get(id).data.apart, other), other] });
  });
  return e.list();
}

/** Lets go of a tie you made, for a transaction that stops being this move. */
function letGo(e, id) {
  const other = e.get(id).data.moveWith;
  if (!other) return;
  if (e.get(other)?.data.moveWith === id) e.set(other, ALONE);
  e.set(id, { moveWith: null });
}
export function release(txns, id) {
  const e = editor(txns);
  letGo(e, id);
  return e.list();
}

/** Takes it out of every split: what it paid back, and what paid it back. */
function unsplit(e, txns, id) {
  txns.forEach((t) => {
    if (!paysForOf(t.data).includes(id)) return;
    const left = without(paysForOf(t.data), id);
    e.set(t.id, { paysFor: left.length > 1 ? left : left[0] || null });
  });
  e.set(id, { split: null, paysFor: null });
}

/** In two things at once: keep it as the 'move', the 'split', or in Owed ('owed': neither of the others). */
export function keepOne(txns, id, keep) {
  const e = editor(txns);
  if (keep !== 'split') unsplit(e, txns, id);
  if (keep !== 'move') {
    letGo(e, id);
    e.set(id, { own: false, other: null });
  }
  return e.list();
}

/** Drops ties to transactions that are no longer there. */
export function dropGone(txns, id) {
  const e = editor(txns);
  const d = e.get(id).data;
  const live = paysForOf(d).filter((x) => e.get(x)?.data.split);
  if (live.length !== paysForOf(d).length) e.set(id, { paysFor: live.length > 1 ? live : live[0] || null });
  if (d.moveWith && e.get(d.moveWith)?.data.moveWith !== id) e.set(id, ALONE);
  return e.list();
}

/**
 * The money went the other way than it was read. Its ties no longer hold, so they go. What the bank
 * said is kept in `readDir`, and `turnedAt` says when you changed it.
 */
export function turnRound(txns, id, { cat, at }) {
  const e = editor(txns);
  const d = e.get(id).data;
  const dir = d.dir === 'in' ? 'out' : 'in';
  const back = d.readDir === dir;
  letGo(e, id);
  unsplit(e, txns, id);
  e.set(id, {
    dir, cat, catSet: false, own: null, other: null, ownAuto: false, ownWhy: null, passOk: null, settled: false, unpinned: false,
    readDir: back ? null : d.readDir || d.dir, turnedAt: back ? null : at, turnOk: false, checked: true,
  });
  return e.list();
}
