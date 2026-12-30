import { amountKey, autoCategory, words, merchantKey, placeName } from './categories';
import { mvrOf, rateFor, scopeOf } from './money';
import { NO_ACCOUNTS, buildAccounts, keyOf, otherOf, isCardPayment, isCardReceipt, isOtherSide, transferRef, tiedPairs, keptApart, farKey } from './balance';
import { CARD_CENT } from './parse';

/**
 * Putting new rows in with what's already there, so nothing is counted twice:
 *
 *  1. Same key (the bank's reference, the SMS approval code) → already there, skipped.
 *  2. An SMS and a statement row for the same card payment → one transaction. They share no
 *     number and a statement often posts days late, so it goes by merchant, a date window
 *     and the amount — in MVR, or an SMS in USD / GBP against the MVR the bank charged.
 *     The SMS's day and time win (they're when you paid); the statement's MVR amount wins.
 *  3. One you added yourself on that account and its statement row (same amount, close by): one.
 *  4. A notification from BML's app and its statement row: same account and amount, at that time.
 *  5. Anything else → new.
 *
 * Then transfers between your own accounts are marked (both sides seen with your name on them,
 * or a name you gave in Settings or seen that way), and categories are worked out again for
 * everything you haven't set by hand.
 */

const DAY = 86400000;
const days = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / DAY);

/**
 * How far a statement row's day may be from the SMS's: up to ten days later (posting delays), and
 * a few days earlier (a bank that dates a card payment by when it was first held).
 */
export const WINDOW = { before: 5, after: 10 };

const STOP = new Set(['VISA', 'MASTERCARD', 'PVT', 'LTD', 'PTE', 'INC', 'LLC', 'COM', 'WWW', 'THE', 'AND', 'MALDIVES', 'MALE', 'PAY', 'POS', 'NET', 'APP', 'GB', 'US', 'MV', 'IN']);

/** The words that identify a merchant: 3+ letters, not numbers, not card-network noise. */
export const merchantTokens = (s) => new Set(words(s).trim().split(' ').filter((w) => w.length >= 3 && !/^\d+[A-Z]?$/.test(w) && !STOP.has(w)));

const sameMerchant = (a, b) => {
  const ta = merchantTokens(`${a.party} ${placeName(a.party)}`);
  const tb = merchantTokens(`${b.party} ${placeName(b.party)}`);
  for (const w of ta) if (tb.has(w)) return true;
  return false;
};

/** Do these two amounts describe the same charge? */
export function sameAmount(a, b, settings) {
  // A card's statement has the MVR worked back from USD cents.
  if (a.mvr != null && b.mvr != null) return Math.abs(a.mvr - b.mvr) <= (a.billed != null || b.billed != null ? CARD_CENT : 0.01);
  if (a.fx != null && b.fx != null) return a.cur === b.cur && Math.abs(a.fx - b.fx) <= 0.01;
  const foreign = a.fx != null ? a : b;
  const local = a.fx != null ? b : a;
  if (local.mvr == null || !foreign.fx) return false;
  const rate = local.mvr / foreign.fx;
  const ref = rateFor(foreign.cur, settings, scopeOf(foreign));
  // Card rates carry fees and markups; a wide band still never confuses a 9.99 with a 99.
  return ref ? rate >= ref * 0.6 && rate <= ref * 1.6 : rate >= 1 && rate <= 60;
}

/** Could this SMS row and this statement row be one card payment? */
export function couldMatch(sms, st, settings = {}) {
  if (sms.dir !== st.dir || st.kind !== 'card') return false;
  const bank = sms.card && settings.cards?.[sms.card];
  if (bank && st.bank && bank !== st.bank) return false;
  // A credit card's SMS is on that card's statement, and no other's.
  const known = settings.accounts?.byKey;
  if ((st.billed != null || known?.has(sms.account)) && sms.card && sms.account !== st.account) return false;
  // By the day the bank gave, also when you changed the day shown (`readDate`).
  const late = days(st.statementDate || st.date, sms.readDate || sms.date);
  if (late < -WINDOW.before || late > WINDOW.after) return false;
  return sameMerchant(sms, st) && sameAmount(sms, st, settings);
}

/**
 * One you added by hand and this statement row: the same account and amount, close by. One you
 * typed in another currency has no MVR yet, so it goes by the rate.
 */
export function couldBeManual(m, st, settings = {}) {
  if (m.dir !== st.dir || m.account !== st.account) return false;
  if (m.mvr != null ? Math.abs(m.mvr - st.mvr) > (st.billed != null ? CARD_CENT : 0.01) : !sameAmount(m, st, settings)) return false;
  const late = days(st.statementDate || st.date, m.date);
  return late >= -WINDOW.before && late <= WINDOW.after;
}

/**
 * One you added by hand and this SMS: the same money within a day, and the SMS's card on that
 * account (or a card not known yet, when you said you paid by card).
 */
export function couldBeTyped(sms, m, settings = {}) {
  if (sms.dir !== m.dir || Math.abs(days(sms.date, m.date)) > 1 || m.kind === 'cash') return false;
  const key = settings.accounts ? keyOf(sms, settings.accounts) : null;
  if (key ? key !== m.account : m.kind !== 'card') return false;
  if (sms.fx != null && m.fx == null) return sameAmount(sms, m, settings);
  return sms.fx != null ? sms.cur === m.cur && Math.abs(sms.fx - m.fx) <= 0.01 : m.mvr != null && Math.abs(sms.mvr - m.mvr) <= 0.01;
}

const isManual = (d) => (d.sources || []).length === 1 && d.sources[0] === 'manual';
/** You added it: your name for it stays, whatever joins it. */
const typed = (d) => (d.sources || []).includes('manual');

/** The stored shape of a transaction (a record's `data`) from a freshly read row. */
export function fromRow(r) {
  const base = {
    date: r.date, time: r.time, dir: r.dir, mvr: r.mvr, cur: r.cur, fx: r.fx, kind: r.kind,
    party: r.party, note: r.note || '', type: r.type || '', bank: r.bank, account: r.account, card: r.card,
    balance: r.balance, seq: r.seq ?? 0, ref: r.ref || '',
    keys: [r.key], sources: [r.source],
    cat: null, catSet: false, own: null, ownAuto: false, skip: false,
  };
  if (r.billed != null) Object.assign(base, { billed: r.billed, stTo: r.stTo });
  if (r.bankRef) Object.assign(base, { bankRef: r.bankRef, unknown: !!r.unknown });
  if (r.notice) Object.assign(base, { notice: true, far: r.far, unknown: !!r.unknown });
  if (r.source === 'sms') base.sms = r.raw;
  else Object.assign(base, { raw: r.raw, statementDate: r.date, book: r.book });
  return base;
}

/** The bank's own number for a transfer, as its message and its statement both end it (parse.js). */
const bankRefOf = (d) => d.bankRef || (d.bank === 'MIB' && String(d.ref || '').match(/-(\d{6,})$/)?.[1]) || null;
/** A transfer's message and its statement row: the same number, account, way and amount. */
const sameTransfer = (d, r) => {
  const ref = bankRefOf(r);
  return !!ref && (!!r.bankRef || !!d.bankRef) && ref === bankRefOf(d) && d.account === r.account && (d.readDir || d.dir) === r.dir && Math.abs(d.mvr - r.mvr) <= 0.01;
};
/** How far a notification may come from the time on its statement row (minutes). */
const NOTICE_NEAR = 60;
/** How far the bank's rate may be from ours, for one in another currency. */
const NOTICE_RATE = 0.02;
/** Minutes between a bank notification (BML's app: no number in it) and a statement row that could be its own; null when it can't be. */
const noticeGap = (d, r, settings) => {
  if (!d.notice === !r.notice || d.account !== r.account || (d.readDir || d.dir) !== r.dir) return null;
  // One in USD says no MVR: what it comes to at the rate, near enough to what the bank took.
  const [note, row] = d.notice ? [d, r] : [r, d];
  if (row.mvr == null || Math.abs(mvrOf(note, settings).value - row.mvr) > (note.fx != null ? row.mvr * NOTICE_RATE : 0.01)) return null;
  if (r.source !== 'statement' && !(d.sources || []).includes('statement')) return null;
  const gap = days(d.statementDate || d.readDate || d.date, r.date);
  const a = minutes(d.time);
  const b = minutes(r.time);
  if (a == null || b == null) return Math.abs(gap) <= 1 ? 1440 * Math.abs(gap) + NOTICE_NEAR : null;
  const off = Math.abs(gap * 1440 + a - b);
  return off <= NOTICE_NEAR ? off : null;
};
/** What a notification adds to a transaction it joins. */
const noticeOf = (r) => (r.notice ? { notice: true, far: r.far } : {});
/** The message named nobody, and you haven't either. */
const nameless = (d) => !!d.unknown || d.party === d.type;

/** Fold a row into the transaction it matched. */
function mergeInto(d, r, settings) {
  if (sameTransfer(d, r) || noticeGap(d, r, settings) != null) {
    const both = { ...d, keys: [...new Set([...(d.keys || []), r.key])], sources: [...new Set([...(d.sources || []), r.source])], bankRef: bankRefOf(r) || d.bankRef || null, ...noticeOf(r) };
    if (r.source === 'sms') return { ...both, sms: r.raw, ...(r.fx != null ? { cur: r.cur, fx: r.fx } : {}) };
    return {
      ...both, mvr: r.mvr, ...(nameless(d) ? { party: r.party, unknown: false } : {}), ...(d.dateSet ? {} : { date: r.date, time: r.time ?? d.time }),
      kind: r.kind, type: r.type, bank: r.bank, balance: r.balance, seq: r.seq ?? 0, ref: r.ref || d.ref, raw: r.raw, statementDate: r.date, book: r.book,
      ...(d.readDir ? { readDir: null, turnedAt: null, turnOk: false } : {}),
    };
  }
  const next = { ...d, keys: [...new Set([...(d.keys || []), r.key])], sources: [...new Set([...(d.sources || []), r.source])] };
  if (r.source === 'sms') {
    // A day you set stays; the bank's is kept beside it.
    Object.assign(next, d.dateSet ? { readDate: r.date } : { date: r.date, time: r.time }, { card: r.card, sms: r.raw });
    Object.assign(next, noticeOf(r));
    if (typed(d) && r.mvr != null) next.mvr = r.mvr;
    if (r.fx != null) Object.assign(next, { cur: r.cur, fx: r.fx });
    else if (d.billed != null && r.mvr != null) next.mvr = r.mvr;
  } else if (typed(d)) {
    // Your day, name, category and account at the other end stay; the bank's own details come in.
    Object.assign(next, {
      mvr: r.billed != null && d.mvr != null ? d.mvr : r.mvr, time: d.time && d.date === r.date ? d.time : r.time, party: d.unknown ? r.party : d.party, unknown: false,
      date: d.unknown ? r.date : d.date, type: r.type || d.type, bank: r.bank, balance: r.balance, seq: r.seq ?? 0,
      ref: r.ref || d.ref, raw: r.raw, statementDate: r.date, book: r.book, kind: r.kind,
    });
  } else {
    Object.assign(next, {
      mvr: r.billed != null && d.mvr != null ? d.mvr : r.mvr, bank: r.bank, account: r.account, balance: r.balance, seq: r.seq ?? 0,
      ref: r.ref || d.ref, raw: r.raw, statementDate: r.date, book: r.book, kind: 'card',
    });
  }
  if (r.billed != null) Object.assign(next, { billed: r.billed, stTo: r.stTo });
  // You had turned it round, and the bank's statement says the same as you.
  if (r.source === 'statement' && d.readDir) Object.assign(next, { readDir: null, turnedAt: null, turnOk: false });
  return next;
}

const normName = (s) => String(s || '').toLowerCase().replace(/[^a-z]/g, '');
const minutes = (t) => (t ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) : null);
const instant = (t) => /favara|ips/i.test(t.data.type || '');

/** A person's name as words, without numbers: "A.NAFAAH 7712" → ['A', 'NAFAAH']. */
const nameWords = (s) => words(s).trim().split(' ').filter((w) => w && !/\d/.test(w));

/**
 * Do two names written by banks belong to one person? Word for word, in any order: the same
 * word, an initial for it (A. for Ahmed) or a cut-off end (MOHA for MOHAMED). "Ahmed Ali" and
 * "Ahmed Ali Moosa" are not the same — a relative's account isn't yours.
 */
export function sameName(a, b) {
  const x = nameWords(a);
  const y = nameWords(b);
  if (!x.length || x.length !== y.length || normName(a).length < 4) return false;
  const left = [...y];
  return x.every((w) => {
    const i = left.findIndex((v) => v === w
      || (w.length === 1 && v[0] === w) || (v.length === 1 && w[0] === v)
      || (Math.min(v.length, w.length) >= 3 && (v.startsWith(w) || w.startsWith(v))));
    if (i < 0) return false;
    left.splice(i, 1);
    return true;
  });
}

/**
 * Two transfers are one move between your accounts when the same amount leaves one account
 * and reaches another at the same moment: within 30 minutes when both sides have a time, else
 * the same day with an instant (Favara / IPS) transfer on either side. Same amount on the same
 * day alone isn't enough — paying 200 to one friend and getting 200 from another isn't a move.
 */
function isPair(o, i) {
  if (keptApart(o, i) || o.data.account === i.data.account || Math.abs(o.data.mvr - i.data.mvr) > 0.01) return false;
  const gap = days(o.data.date, i.data.date);
  const a = minutes(o.data.time);
  const b = minutes(i.data.time);
  if (a != null && b != null) return Math.abs(gap * 1440 + a - b) <= 30;
  return gap === 0 && (instant(o) || instant(i));
}

/**
 * Which transfers move money between your own accounts — marked, never asked:
 *  - a pair (left one of your accounts, reached another at that moment) whose two sides carry
 *    the same name — yours, sending to yourself;
 *  - a transfer to or from a name you gave in Settings, or a name seen on such a pair (your
 *    account at another bank, whose statement you didn't import).
 *  - paying a credit card you've added, and the other side of a move whose accounts you picked;
 *  - the same transfer number leaving one of your accounts and reaching another.
 * A pair whose names differ isn't marked here; it's the same amount in and out, so money.js's
 * passPairs leaves it out anyway. `notOwn` names are never marked. Returns id → reason, and the
 * names learned from pairs (`learned`).
 */
export function ownTransfers(items, settings = {}) {
  const own = new Map();
  const transfers = items.filter((t) => t.data.kind === 'transfer');
  const outs = transfers.filter((t) => t.data.dir === 'out');
  // The ones you tied yourself (ties.js) come first, and are never matched with anything else.
  const tied = tiedPairs(items);
  const used = new Set(tied.keys());
  const learned = new Set();
  // A bank message without a name says nothing about whose it is.
  const nameOf = (t) => (t.data.unknown ? '' : t.data.party);
  const never = (settings.notOwn || []);
  const isNever = (p) => never.some((n) => normName(n) === normName(p) || sameName(n, p));
  const mine = (p) => p && !isNever(p) && (settings.ownNames || []).some((n) => sameName(n, p));
  tied.forEach((o, id) => own.set(id, 'tied'));
  tied.forEach((o) => {
    const t = tied.get(o.id);
    const names = [nameOf(o), nameOf(t)];
    if (!names.some((p) => !p || isNever(p)) && (sameName(...names) || names.some(mine))) names.forEach((p) => learned.add(p));
  });
  transfers.filter((t) => t.data.dir === 'in' && !tied.has(t.id)).forEach((tin) => {
    const pair = outs.find((o) => !used.has(o.id) && isPair(o, tin));
    if (!pair) return;
    const names = [nameOf(pair), nameOf(tin)];
    if (names.some((p) => p && isNever(p))) return;
    if (!(sameName(names[0], names[1]) || names.some(mine))) return;
    used.add(pair.id);
    [pair, tin].forEach((t) => own.set(t.id, 'pair'));
    names.forEach((p) => p && learned.add(p));
  });
  transfers.forEach((t) => {
    if (own.has(t.id)) return;
    const p = nameOf(t);
    if (!p || isNever(p)) return;
    if (mine(p)) own.set(t.id, 'name');
    else if ([...learned].some((n) => sameName(n, p))) own.set(t.id, 'learned');
  });
  // Paying your credit card, once it's one of your accounts; then the other side of every move
  // whose other account is known (the card's own statement shows the payment coming in).
  const ctx = settings.accounts || NO_ACCOUNTS;
  items.forEach((t) => {
    const d = t.data;
    if (!own.has(t.id) && d.own == null && (isCardReceipt(d) || (isCardPayment(d) && otherOf(d, ctx)))) own.set(t.id, 'card');
    if (!own.has(t.id) && d.own == null && d.far && d.other && d.other === farKey(d, ctx)) own.set(t.id, 'move');
  });
  // One transfer number on two of your accounts: proven, whatever the names or days.
  const taken = new Set(tied.keys());
  const byRef = new Map();
  items.forEach((t) => {
    const ref = transferRef(t.data);
    if (ref && !taken.has(t.id) && keyOf(t.data, ctx)) byRef.set(ref, [...(byRef.get(ref) || []), t]);
  });
  byRef.forEach((list) => {
    const out = list.find((t) => t.data.dir === 'out');
    const tin = out && list.find((t) => t.data.dir === 'in' && keyOf(t.data, ctx) !== keyOf(out.data, ctx));
    if (!tin || keptApart(out, tin) || [out, tin].some((t) => t.data.own === false)) return;
    [out, tin].forEach((t) => { if (!own.has(t.id)) own.set(t.id, 'move'); taken.add(t.id); });
  });
  items.forEach((t) => {
    if (taken.has(t.id)) return;
    const other = (own.has(t.id) || t.data.own) && t.data.own !== false ? otherOf(t.data, ctx) : null;
    if (!other) return;
    const side = items.find((x) => !taken.has(x.id) && x.id !== t.id && !keptApart(t, x) && keyOf(x.data, ctx) === other && isOtherSide(t.data, x.data));
    if (!side) return;
    taken.add(side.id);
    if (!own.has(side.id)) own.set(side.id, 'move');
  });
  // Money with another person's name on it is theirs, not the missing side of your move.
  const yours = [...(settings.ownNames || []), ...learned];
  const stranger = ({ data: d }) => nameWords(d.party).length > 0 && normName(d.party) !== normName(d.type) && !yours.some((n) => sameName(n, d.party));
  otherSides(items, own, ctx, stranger, taken);
  own.learned = [...learned];
  return own;
}

/**
 * A transfer known to be yours has two sides. Banks don't always write your name on both, so the
 * side that's missing is the same amount going the other way on another of your accounts, the
 * same or the next day. Without this it left one account as a move and reached the other as
 * money in.
 */
function otherSides(items, own, ctx, stranger, proven) {
  const mine = (t) => t.data.own !== false && (own.has(t.id) || t.data.own === true);
  const taken = new Set(proven);
  const opposite = (t, x) => !taken.has(x.id) && !keptApart(t, x) && isOtherSide(t.data, x.data) && x.data.kind === 'transfer'
    && x.data.mvr != null && Math.abs(x.data.mvr - t.data.mvr) <= 0.01 && Math.abs(days(x.data.date, t.data.date)) <= 1
    && keyOf(x.data, ctx) && keyOf(x.data, ctx) !== keyOf(t.data, ctx);
  const closest = (t, list) => list.filter((x) => opposite(t, x)).sort((a, b) => Math.abs(days(a.data.date, t.data.date)) - Math.abs(days(b.data.date, t.data.date))
    || Math.abs((minutes(a.data.time) ?? 0) - (minutes(t.data.time) ?? 0)) - Math.abs((minutes(b.data.time) ?? 0) - (minutes(t.data.time) ?? 0)))[0];
  const outs = items.filter((t) => t.data.dir === 'out' && t.data.mvr != null && mine(t));
  const ins = items.filter((t) => t.data.dir === 'in' && t.data.mvr != null && mine(t));
  // Sides already both known first, so neither is given away.
  const alone = outs.filter((t) => {
    if (taken.has(t.id)) return false;
    const side = closest(t, ins);
    if (side) taken.add(side.id).add(t.id);
    return !side;
  }).concat(ins);
  alone.forEach((t) => {
    if (taken.has(t.id) || t.data.kind !== 'transfer' || t.data.other || !keyOf(t.data, ctx)) return;
    const side = closest(t, items.filter((x) => x.data.own == null && !own.has(x.id) && !stranger(x)));
    if (!side) return;
    taken.add(side.id).add(t.id);
    own.set(side.id, 'move');
  });
}

/**
 * Rules you made from a transaction: merchant key → category, or for one amount only
 * ("key@12000" — rent and the electricity bill both paid to STELCO).
 */
export const ruleKeyOf = (r) => (r.data.amount != null ? amountKey(merchantKey(r.data.key), r.data.amount) : merchantKey(r.data.key));
export const rulesFrom = (ruleRecords) => Object.fromEntries(ruleRecords.map((r) => [ruleKeyOf(r), r.data.cat]));

/**
 * What has already been seen, by key. A bank gives both sides of a transfer between your
 * accounts the same reference, so a statement key only repeats a row of the same account,
 * direction and amount. (An account without its number, from a renamed file, fits any.)
 */
export function keyIndex(records, value = () => true) {
  const by = new Map();
  records.forEach((t) => (t.data?.keys || []).forEach((k) => by.set(k, [...(by.get(k) || []), { d: t.data, v: value(t) }])));
  return by;
}

/** The direction as the bank's row was read: you may have corrected `dir` since (`readDir`). */
const read = (d) => d.readDir || d.dir;
const sameRow = (a, b) => read(a) === read(b) && (a.billed ?? a.mvr) === (b.billed ?? b.mvr)
  && (a.account === b.account || !a.account?.includes('··') || !b.account?.includes('··'));
const seenAs = (index, key, d) => (index.get(key) || []).find((s) => !key.startsWith('st:') || sameRow(s.d, d));

/**
 * The plan for an import, without writing anything.
 * `existing` are finance.txn records; `rows` come from parse.js; `deleted` is the keyIndex
 * of the deleted transactions, giving their ids. Returns { create: [{ title, data }], update: [{ id, title, data }],
 * dup, merged, fresh, notes, revive: ids of deleted ones this import has again }.
 * `decided`: what you said about new ones before adding them (a row's key → a patch: a category, or
 * own / other), put in before own transfers are matched, so the other side of a move follows.
 */
export function planImport(existing, rows, { settings = {}, rules = {}, deleted = new Map(), decided = new Map() } = {}) {
  const keys = keyIndex(existing);
  // Rows you deleted before: not added again, but offered back (deleted id by key).
  const revive = new Set();
  // Everything a row can merge into: stored ones (by id) and ones made in this import.
  const pool = existing.map((t) => ({ id: t.id, title: t.title, data: t.data, stored: true, changed: false }));
  let dup = 0;
  let merged = 0;
  let fresh = 0;
  const notes = [];

  // One statement row is also known by where it left the balance, so the same month as CSV and
  // as PDF can't go in twice. Stored rows a key already names are not available to another.
  const spot = (d) => (d.balance == null || d.billed != null || !(d.sources || [d.source]).includes('statement')
    ? null : `${d.account}|${d.book}|${read(d)}|${d.mvr}|${d.balance}`);
  const named = keyIndex(rows.map((r) => ({ data: { ...r, keys: [r.key] } })));
  const spots = new Map();
  existing.forEach((t) => {
    const s = spot(t.data);
    if (s && !(t.data.keys || []).some((k) => seenAs(named, k, t.data))) spots.set(s, (spots.get(s) || 0) + 1);
  });

  rows.forEach((r) => {
    if (seenAs(keys, r.key, r)) { dup++; return; }
    const at = spot(r);
    if (spots.get(at) > 0) { spots.set(at, spots.get(at) - 1); dup++; return; }
    const gone = seenAs(deleted, r.key, r);
    if (gone) { revive.add(gone.v); return; }
    keys.set(r.key, [...(keys.get(r.key) || []), { d: r }]);
    // A transfer's message and its statement row carry the same number.
    const free = pool.filter((p) => !(p.data.sources || []).includes(r.source));
    const same = free.find((p) => sameTransfer(p.data, r))
      // A notification and its statement row: the nearest in time.
      || free.map((p) => ({ p, gap: noticeGap(p.data, r, settings) })).filter((x) => x.gap != null).sort((a, b) => a.gap - b.gap)[0]?.p;
    if (same) {
      if (r.source === 'statement' && nameless(same.data)) same.title = placeName(r.party, settings);
      same.data = mergeInto(same.data, r, settings);
      same.changed = true;
      merged++;
      notes.push({ row: r, into: same });
      return;
    }
    // One you added yourself: this SMS or statement row is it.
    const mine = pool.filter((p) => typed(p.data) && !(p.data.sources || []).includes(r.source)
      && (r.source === 'sms' ? couldBeTyped(r, p.data, settings) : couldBeManual(p.data, r, settings)))
      .sort((a, b) => (sameMerchant(b.data, r) - sameMerchant(a.data, r)) || (Math.abs(days(a.data.date, r.date)) - Math.abs(days(b.data.date, r.date))))[0];
    if (mine) {
      if (mine.data.unknown) mine.title = placeName(r.party, settings);
      mine.data = mergeInto(mine.data, r, settings);
      mine.changed = true;
      merged++;
      notes.push({ row: r, into: mine });
      return;
    }
    if (r.kind === 'card') {
      const candidates = pool.filter((p) => {
        if ((p.data.sources || []).includes(r.source) || isManual(p.data)) return false;
        return r.source === 'sms' ? couldMatch(r, p.data, settings) : couldMatch(p.data, r, settings);
      });
      if (candidates.length) {
        const best = candidates.sort((a, b) => Math.abs(days(a.data.date, r.date)) - Math.abs(days(b.data.date, r.date)))[0];
        best.data = mergeInto(best.data, r, settings);
        best.changed = true;
        merged++;
        notes.push({ row: r, into: best });
        return;
      }
    }
    pool.push({ id: null, title: placeName(r.party, settings), data: fromRow(r), stored: false, changed: true });
    fresh++;
  });

  // Own transfers and categories, across everything (a new row can pair with an old one), with
  // the accounts this import brings (a card's first statement makes its past payments moves).
  pool.forEach((p) => {
    const key = !p.stored && (p.data.keys || []).find((k) => decided.has(k));
    if (key) p.data = { ...p.data, ...decided.get(key) };
  });
  pool.forEach((p) => {
    // The notification names the other account too, and it's one of yours: both sides at once.
    const far = settings.accounts && farKey(p.data, settings.accounts);
    if (!far || p.data.other || p.data.own === false || far === p.data.account) return;
    p.data = { ...p.data, other: far };
    p.changed = true;
  });
  const items = pool.map((p, i) => ({ id: p.id || `new${i}`, data: p.data }));
  const own = ownTransfers(items, { ...settings, accounts: buildAccounts(settings.accounts?.recs || [], items, settings) });
  pool.forEach((p, i) => {
    const id = p.id || `new${i}`;
    const ownAuto = own.has(id);
    const ownWhy = own.get(id) || null;
    const title = p.stored && p.title ? p.title : placeName(p.data.party, settings);
    const cat = p.data.catSet ? p.data.cat : autoCategory({ ...p.data, title }, rules);
    if (ownAuto !== !!p.data.ownAuto || ownWhy !== (p.data.ownWhy ?? null) || cat !== p.data.cat) {
      p.data = { ...p.data, ownAuto, ownWhy, cat };
      p.changed = true;
    }
    p.title = title;
  });

  return {
    create: pool.filter((p) => !p.stored).map((p) => ({ title: p.title, data: p.data })),
    update: pool.filter((p) => p.stored && p.changed).map((p) => ({ id: p.id, title: p.title, data: p.data })),
    dup, merged, fresh, notes, revive: [...revive],
  };
}

/** Categories again after a rule changed: the records whose category moves. */
export function recategorise(existing, rules) {
  return existing
    .filter((t) => !t.data.catSet)
    .map((t) => ({ t, cat: autoCategory({ ...t.data, title: t.title }, rules) }))
    .filter(({ t, cat }) => cat !== t.data.cat)
    .map(({ t, cat }) => ({ id: t.id, data: { ...t.data, cat } }));
}

export { merchantKey };
