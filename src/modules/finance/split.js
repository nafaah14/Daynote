/**
 * Bills you split, and things you paid for someone else.
 *
 * The payment is marked `data.split` ('share': the rest is yours · 'theirs': none of it is),
 * and each transfer that pays it back carries `data.paysFor` (the payment's id). What counts is
 * worked out here every time and never trusted from storage: `myMvr` on the payment is your
 * part of it, and on money back only what is beyond the payment still counts as money in.
 * Balances are not touched: the money did move.
 */
import { mvrOf } from './money';

const round2 = (n) => Math.round(n * 100) / 100;

export function applySplits(txns, settings) {
  const byId = new Map(txns.map((t) => [t.id, t]));
  const isPayment = (t) => !!t && !!t.data.split && t.data.dir === 'out';
  const backs = new Map();
  txns.forEach((t) => {
    if (t.data.dir !== 'in' || !isPayment(byId.get(t.data.paysFor))) return;
    backs.set(t.data.paysFor, [...(backs.get(t.data.paysFor) || []), t]);
  });

  const mine = new Map(); // id → { myMvr, backMvr? }
  txns.filter(isPayment).forEach((p) => {
    const paid = mvrOf(p.data, settings).value;
    let left = paid; // what money back can still cover
    let back = 0;
    (backs.get(p.id) || []).sort((a, b) => a.data.date.localeCompare(b.data.date) || a.id.localeCompare(b.id)).forEach((t) => {
      const got = mvrOf(t.data, settings).value;
      back += got;
      mine.set(t.id, { myMvr: round2(Math.max(0, got - left)) });
      left = Math.max(0, left - got);
    });
    mine.set(p.id, { myMvr: p.data.split === 'theirs' ? 0 : round2(left), backMvr: round2(back) });
  });

  return txns.map((t) => {
    const m = mine.get(t.id);
    if (!m && t.data.myMvr === undefined && t.data.backMvr === undefined) return t;
    const { myMvr: _mine, backMvr: _back, ...data } = t.data;
    return { ...t, data: { ...data, ...m } };
  });
}

/** Money that came in around a payment and could be paying it back: 3 days before to 60 after. */
export function paybacksFor(txns, payment) {
  const from = shift(payment.data.date, -3);
  const to = shift(payment.data.date, 60);
  return txns.filter((t) => {
    const d = t.data;
    if (d.paysFor === payment.id) return true;
    return d.dir === 'in' && !d.paysFor && (d.own ?? d.ownAuto) !== true && !d.skip && d.date >= from && d.date <= to;
  });
}

/** Payments that could be split: spending of the last 60 days up to `until`, newest first. */
export function splittable(txns, until) {
  const from = shift(until, -60);
  return txns.filter((t) => {
    const d = t.data;
    return d.dir === 'out' && (d.own ?? d.ownAuto) !== true && !d.skip && d.date >= from && d.date <= shift(until, 3);
  });
}

const shift = (iso, n) => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);
