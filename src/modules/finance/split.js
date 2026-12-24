/**
 * Bills you split, and things you paid for someone else.
 *
 * The payment is marked `data.split` ('share': the rest is yours · 'theirs': none of it is),
 * and each transfer that pays it back carries `data.paysFor` (the payment's id, or a list of ids when
 * one transfer pays back several). What counts is
 * worked out here every time and never trusted from storage: `myMvr` on the payment is your
 * part of it, and on money back only what is beyond the payment still counts as money in.
 * Balances are not touched: the money did move.
 */
import { mvrOf } from './money';

const round2 = (n) => Math.round(n * 100) / 100;

/** The payments a transfer pays back. */
export const paysForOf = (d) => [].concat(d.paysFor || []);

export function applySplits(txns, settings) {
  const byId = new Map(txns.map((t) => [t.id, t]));
  const isPayment = (t) => !!t && !!t.data.split && t.data.dir === 'out';
  const payments = txns.filter(isPayment);
  const paid = new Map(payments.map((p) => [p.id, mvrOf(p.data, settings).value]));
  const left = new Map(paid); // what money back can still cover
  const back = new Map();
  const mine = new Map(); // id → { myMvr, backMvr? }
  const order = (a, b) => a.data.date.localeCompare(b.data.date) || a.id.localeCompare(b.id);
  const links = (t) => paysForOf(t.data).map((id) => byId.get(id)).filter(isPayment).sort(order);
  // Those paying back one thing first, so money covering several fills what is still open.
  txns.filter((t) => t.data.dir === 'in' && links(t).length)
    .sort((a, b) => links(a).length - links(b).length || order(a, b))
    .forEach((t) => {
      const of = links(t);
      let got = mvrOf(t.data, settings).value;
      of.forEach((p, i) => {
        const take = Math.min(got, left.get(p.id));
        left.set(p.id, left.get(p.id) - take);
        got -= take;
        // What is beyond them all is listed with the last one.
        back.set(p.id, (back.get(p.id) || 0) + take + (i === of.length - 1 ? got : 0));
      });
      mine.set(t.id, { myMvr: round2(got) });
    });
  payments.forEach((p) => {
    mine.set(p.id, { myMvr: p.data.split === 'theirs' ? 0 : round2(left.get(p.id)), backMvr: round2(back.get(p.id) || 0) });
  });

  return txns.map((t) => {
    const m = mine.get(t.id);
    if (!m && t.data.myMvr === undefined && t.data.backMvr === undefined) return t;
    const { myMvr: _mine, backMvr: _back, ...data } = t.data;
    return { ...t, data: { ...data, ...m } };
  });
}

/**
 * The records to write so that `payments` are split as `kind` (null: not split) and paid back by
 * `backIds`. `dropped`: payments taken out of the selection, which those transfers no longer pay.
 */
export function linkSplit(txns, payments, kind, backIds, dropped = []) {
  const ids = payments.map((p) => p.id);
  const back = new Set(backIds);
  const changed = new Map();
  txns.forEach((t) => {
    const was = paysForOf(t.data);
    const others = was.filter((id) => !ids.includes(id) && !(back.has(t.id) && dropped.includes(id)));
    const next = back.has(t.id) && kind ? [...others, ...ids] : others;
    const same = next.length === was.length && next.every((id) => was.includes(id));
    if (same && !back.has(t.id)) return;
    const paysFor = next.length > 1 ? next : next[0] || null;
    const own = back.has(t.id) && t.data.ownAuto ? false : t.data.own;
    changed.set(t.id, { ...t, data: { ...t.data, paysFor, own, checked: true } });
  });
  payments.forEach((p) => changed.set(p.id, { ...p, data: { ...p.data, split: kind, checked: true } }));
  // A dropped payment nothing pays back any more is no longer split.
  const after = txns.map((t) => changed.get(t.id) || t);
  after.forEach((t) => {
    if (dropped.includes(t.id) && t.data.split === 'share' && !after.some((x) => paysForOf(x.data).includes(t.id))) {
      changed.set(t.id, { ...t, data: { ...t.data, split: null } });
    }
  });
  return [...changed.values()];
}

/**
 * Money that came in around a payment and could be paying it back: 60 days either side — it can
 * come first (petty cash, an advance), with what you didn't use returned later.
 */
export function paybacksFor(txns, payment) {
  const from = shift(payment.data.date, -60);
  const to = shift(payment.data.date, 60);
  return txns.filter((t) => {
    const d = t.data;
    if (paysForOf(d).includes(payment.id)) return true;
    // Money already used elsewhere is offered while some of it is left over.
    return d.dir === 'in' && !d.owed && !d.payItem && (!d.paysFor || d.myMvr > 0) && (d.own ?? d.ownAuto) !== true && !d.skip && d.date >= from && d.date <= to;
  });
}

/** Payments that could be split: spending within 60 days of `until`, either side. */
export function splittable(txns, until) {
  const from = shift(until, -60);
  return txns.filter((t) => {
    const d = t.data;
    return d.dir === 'out' && !d.owed && (d.own ?? d.ownAuto) !== true && !d.skip && d.date >= from && d.date <= shift(until, 60);
  });
}

const shift = (iso, n) => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);
