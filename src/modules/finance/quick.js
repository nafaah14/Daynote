import { merchantKey, autoCategory, resolveCat } from './categories';
import { isOwn, mvrOf } from './money';

/**
 * What quick add offers, worked out from your own history: the places you use most for this
 * kind of payment, the category a place usually goes in, and whether one like it is there.
 */

/** How it was paid. `kind` is what matching an SMS or a statement row goes by. */
export const METHODS = [
  { id: 'card', label: 'Card', kind: 'card' },
  { id: 'online', label: 'Online', kind: 'card' },
  { id: 'transfer', label: 'Transfer', kind: 'transfer' },
  { id: 'cash', label: 'Cash', kind: 'cash' },
];

/** A transaction's method: the one you picked, else read from what the bank called it. */
export function methodOf(d) {
  if (d.method) return d.method;
  if (d.kind === 'cash') return 'cash';
  if (d.kind === 'transfer') return 'transfer';
  if (d.kind !== 'card') return null;
  return /e-?com|online/i.test(`${d.type || ''} ${d.sms || ''}`) || (d.cur && d.cur !== 'MVR') ? 'online' : 'card';
}

const DAY = 86400000;

/**
 * Places for money going `dir`, most used first: recent use counts more, and use with the
 * same method more still. [{ key, name }]
 */
export function placesFor(txns, dir, method, today) {
  const by = new Map();
  txns.forEach((t) => {
    const d = t.data;
    if (d.dir !== dir || isOwn(d) || d.unknown) return;
    const key = merchantKey(t.title);
    if (!key) return;
    const age = Math.max(0, (Date.parse(today) - Date.parse(d.date)) / DAY);
    const score = (age <= 90 ? 3 : age <= 365 ? 1 : 0.25) * (methodOf(d) === method ? 3 : 1);
    const p = by.get(key) || { key, name: t.title, score: 0, last: '' };
    p.score += score;
    if (d.date > p.last) { p.last = d.date; p.name = t.title; }
    by.set(key, p);
  });
  return [...by.values()].sort((a, b) => b.score - a.score || b.last.localeCompare(a.last));
}

/** The category a place usually goes in, this way; with no history, what the words and rules say. */
export function usualCat(txns, name, dir, rules, method) {
  const key = merchantKey(name);
  const by = new Map();
  txns.forEach((t) => {
    if (t.data.dir !== dir || isOwn(t.data) || merchantKey(t.title) !== key) return;
    const c = resolveCat(t.data.cat || 'other');
    by.set(c, (by.get(c) || 0) + 1);
  });
  const top = [...by.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  return top || autoCategory({ party: name, title: name, dir, kind: METHODS.find((m) => m.id === method)?.kind }, rules);
}

/** One already there for about the same day and the same money, so it isn't added twice. */
export function alreadyThere(txns, { dir, amount, cur, date }, settings) {
  if (!amount) return null;
  return txns.find((t) => {
    const d = t.data;
    if (d.dir !== dir || Math.abs(Date.parse(d.date) - Date.parse(date)) > DAY) return false;
    const has = cur === 'MVR' ? mvrOf(d, settings).value : d.cur === cur ? d.fx : null;
    return has != null && Math.abs(has - amount) < 0.01;
  }) || null;
}
