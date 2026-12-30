import { countedOf, mvrOf, isOwn, fmt, CARD_RATE, counts, inPeriod, periodEnd, shiftMonth } from './money';

/**
 * Your accounts and what each holds now.
 *
 * An account is known by its `key`, the name its transactions carry ("MIB ··1000", "Card ··3456",
 * "Cash"). Any account a statement was imported for is there on its own; a `finance.account`
 * record is made once you name it, add a credit card or cash, or correct a balance.
 *
 * The balance is an anchor — a balance known for sure — plus what happened after it:
 *  - a statement's last running balance: plus what isn't on it yet (SMS, added by you, moves);
 *  - a balance you typed (`data.anchor` { date, time, at, balance }): plus everything after it.
 * The later anchor wins. A credit card's balance is negative: what you owe. One billed in USD
 * is kept in USD (`currency`), and counted in your total at the rate you pay it at.
 */

export const KINDS = [
  { id: 'bank', label: 'Bank' },
  { id: 'savings', label: 'Savings' },
  { id: 'card', label: 'Credit card' },
  { id: 'cash', label: 'Cash' },
];
export const CASH = 'Cash';
/** The other end of a move you said is an account that isn't here. */
export const OUTSIDE = 'outside';

/** A statement older than this (days) is called old; a credit card's comes once a month. */
export const OLD_DAYS = 10;
const OLD_CARD_DAYS = 35;
/** A card payment can reach the statement this many days after it was made. */
const PENDING_DAYS = 10;
/** The two sides of a move between accounts are at most this far apart (days). */
const MOVE_DAYS = 3;
/** How far before the first known balance one is still worked out backwards. */
const BACK_DAYS = 31;

const DAY = 86400000;
export const addDays = (iso, n) => new Date(Date.parse(iso) + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
const cents = (n) => Math.round((Number(n) || 0) * 100);
const round2 = (n) => Math.round(n * 100) / 100;

export const nowParts = (d = new Date()) => ({
  date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
  time: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
  at: d.toISOString(),
});

/** The key of an account from its bank and last four digits. */
export const keyFor = (kind, bank, last4) => (kind === 'cash' ? CASH : kind === 'card' ? `Card ··${last4}` : `${bank} ··${last4}`);

const fromStatement = (d) => (d.sources || []).includes('statement');
const stDay = (d) => d.book || d.statementDate || d.date;
/** The last day a row's statement covers: its own date when it says, else the row's day. */
const coveredTo = (d) => d.stTo || stDay(d);

export const inMvr = (n, currency) => (currency === 'USD' ? round2(n * CARD_RATE) : n);
/** A transaction's amount in an account's currency: what the card billed, else its MVR at the card's rate. */
const amountIn = (d, mvr, currency) => (currency !== 'USD' ? mvr
  : d.billed ?? (d.cur === 'USD' && d.fx != null ? d.fx : round2(mvr / CARD_RATE)));

/** Cash taken out of a bank account: spent, unless you put it in Cash. */
export const isWithdrawal = (d) => d.dir === 'out' && d.kind !== 'cash'
  && /\bATM\b|cash\s*(withdraw|wd\b|advance)|withdrawal/i.test(`${d.type || ''} ${d.raw || ''} ${d.party || ''}`);

/** The payment on the card's own statement. */
export const isCardReceipt = (d) => d.dir === 'in' && d.billed != null && /payment received/i.test(d.type || '');

/** Paying a credit card's bill from a bank account, as the bank words it. */
export const isCardPayment = (d) => d.dir === 'out' && d.billed == null && /credit\s*card/i.test(`${d.type || ''} ${d.party || ''}`);

/**
 * The accounts, and which one each transaction belongs to.
 * `cardOwner`: a card number in an SMS → the account it's charged to: the one you said, a credit
 * card of that number, the account its earlier SMS joined on a statement, or the only account
 * of the bank you gave that card in Settings.
 */
export function buildAccounts(recs, txns, settings = {}) {
  const byKey = new Map();
  recs.forEach((r) => {
    const { key, kind, bank, last4 } = r.data;
    if (!key || byKey.has(key)) return;
    byKey.set(key, {
      key, id: r.id, name: r.title || key, kind: kind || 'bank', bank: bank || null, last4: last4 || null,
      currency: r.data.currency || 'MVR', cards: r.data.cards || [], stDay: r.data.stDay || null, anchor: r.data.anchor || null, checkedAt: r.data.checkedAt || null, closed: !!r.data.closed,
    });
  });
  txns.forEach((t) => {
    const d = t.data;
    if (!fromStatement(d) || !d.account || byKey.has(d.account)) return;
    byKey.set(d.account, {
      key: d.account, id: null, name: d.account, kind: d.billed != null ? 'card' : 'bank', bank: d.bank || null, currency: d.billed != null ? 'USD' : 'MVR',
      last4: (d.account.match(/··(\d{4})$/) || [])[1] || null, cards: [], anchor: null, checkedAt: null, closed: false,
    });
  });
  const list = [...byKey.values()].sort((a, b) => KINDS.findIndex((k) => k.id === a.kind) - KINDS.findIndex((k) => k.id === b.kind)
    || a.key.localeCompare(b.key));

  const cardOwner = new Map();
  const seen = new Map();
  txns.forEach(({ data: d }) => {
    if (d.card && byKey.has(d.account) && !(seen.get(d.card) > d.date)) {
      seen.set(d.card, d.date);
      cardOwner.set(d.card, d.account);
    }
  });
  Object.entries(settings.cards || {}).forEach(([no, bank]) => {
    const at = list.filter((a) => a.bank === bank && a.kind === 'bank' && !a.closed);
    if (!cardOwner.has(no) && at.length === 1) cardOwner.set(no, at[0].key);
  });
  list.forEach((a) => {
    if (a.kind === 'card' && a.last4) cardOwner.set(a.last4, a.key);
    a.cards.forEach((no) => cardOwner.set(no, a.key));
  });
  return { list, byKey, cardOwner, recs };
}

export const NO_ACCOUNTS = { list: [], byKey: new Map(), cardOwner: new Map(), recs: [] };

/** The account a transaction belongs to (null when it isn't known). */
export function keyOf(d, ctx) {
  if (ctx.byKey.has(d.account)) return d.account;
  return (d.card && ctx.cardOwner.get(d.card)) || null;
}

/** The credit card a bill payment went to: the one named in it, the only one, or the bank's only one. */
function paidCard(d, ctx) {
  const cards = ctx.list.filter((a) => a.kind === 'card' && !a.closed);
  const text = `${d.raw || ''} ${d.party || ''} ${d.note || ''}`;
  const named = cards.filter((a) => a.last4 && text.includes(a.last4));
  if (named.length === 1) return named[0].key;
  if (cards.length === 1) return cards[0].key;
  const same = cards.filter((a) => a.bank && a.bank === d.bank);
  return same.length === 1 ? same[0].key : null;
}

/** The account at the other end of a move: the one you picked, or the credit card a bill paid. */
export function otherOf(d, ctx) {
  if (d.other) return ctx.byKey.has(d.other) ? d.other : null;
  return isCardPayment(d) ? paidCard(d, ctx) : null;
}

/** The account of yours a bank's message names at the other end: by its key, or a credit card by its number. */
export function farKey(d, ctx) {
  if (!d.far) return null;
  if (ctx.byKey.has(d.far)) return d.far;
  const last4 = (d.far.match(/··(\d{4})$/) || [])[1];
  return ctx.list.find((a) => a.kind === 'card' && last4 && a.last4 === last4)?.key || null;
}

export const isCardKey = (ctx, key) => ctx.byKey.get(key)?.kind === 'card';

/**
 * Marks both sides of money paid to a credit card (`toCard`): shown as Credit card payment
 * (catOf), still never spending. Worked out on every load, like myMvr.
 */
export function markCardPayments(ctx, txns, settings) {
  const paid = new Set();
  movesOf(ctx, txns, settings).forEach((m) => { if (isCardKey(ctx, m.to)) paid.add(m.t.id).add((m.tin || m.t).id); });
  return txns.map((t) => (!!t.data.toCard === paid.has(t.id) ? t : { ...t, data: { ...t.data, toCard: paid.has(t.id) } }));
}

/**
 * What reached (or left) an account that has no row of its own for it yet: the known side of the
 * move, seen from here. `virtual`; its id is the real transaction's, so opening it opens that.
 */
export function arrivals(ctx, txns, settings, key) {
  return movesOf(ctx, txns, settings).filter((m) => !m.both).flatMap((m) => {
    const out = m.t.data.dir === 'out';
    const from = keyOf(m.t.data, ctx);
    if ((out ? m.to : m.from) !== key || from === key) return [];
    return [{ ...m.t, virtual: true, data: { ...m.t.data, dir: out ? 'in' : 'out', account: key, other: from } }];
  });
}

/**
 * The number a transfer between banks carries on both statements (Favara), or null. One bank
 * prints it with a space in it.
 */
export const transferRef = (d) => `${d.raw || ''} ${d.sms || ''}`.match(/MADVIPS\s?\d{14}\s?[0-9a-f]{6,}/i)?.[0].replace(/\s/g, '').toLowerCase() || null;

/** The foreign amount of a row: what the card billed (USD), or what the bank's message said. */
const foreign = (d) => (d.billed != null ? { cur: 'USD', n: d.billed } : d.fx != null ? { cur: d.cur, n: d.fx } : null);
/** The same money: in MVR, or in the currency both name (USD 100 sent to a card has no MVR until a statement shows it). */
const sameMoney = (a, b) => {
  if (a.mvr != null && b.mvr != null && Math.abs(cents(a.mvr) - cents(b.mvr)) <= (a.billed != null || b.billed != null ? 8 : 0)) return true;
  const [x, y] = [foreign(a), foreign(b)];
  return !!x && !!y && x.cur === y.cur && cents(x.n) === cents(y.n);
};

/** Could these two be the two sides of one move? Two different transfer numbers can't be. */
export const isOtherSide = (a, b) => a.dir !== b.dir && sameMoney(a, b)
  && !(transferRef(a) && transferRef(b) && transferRef(a) !== transferRef(b))
  // A card's statement can post a payment days after the bank took it.
  && Math.abs(daysBetween(a.date, b.date)) <= (a.billed != null || b.billed != null ? PENDING_DAYS : MOVE_DAYS);

/** The pairs you tied yourself (`moveWith` on both sides, ties.js): id → the other one. */
export function tiedPairs(txns) {
  const waiting = new Map(txns.filter((t) => t.data.moveWith).map((t) => [t.id, t]));
  const pairs = new Map();
  waiting.forEach((t) => {
    const o = waiting.get(t.data.moveWith);
    if (o && o.data.moveWith === t.id && o.data.dir !== t.data.dir) pairs.set(t.id, o);
  });
  return pairs;
}
/** You said these two aren't one move. */
export const keptApart = (a, b) => (a.data.apart || []).includes(b.id) || (b.data.apart || []).includes(a.id);

/**
 * Money moved between your accounts, newest first: { t, from, to, amount, date, both }. The two
 * sides are one move when both were seen; else the other end is the account you picked, or null
 * when it isn't known. `amount` is in MVR, worked out at the rate when no statement has said it yet.
 */
export function movesOf(ctx, txns, settings) {
  const own = txns.filter((t) => isOwn(t.data));
  const ins = own.filter((t) => t.data.dir === 'in');
  const tied = tiedPairs(own);
  const used = new Set(tied.keys());
  const moves = [];
  const find = (o) => {
    const key = keyOf(o.data, ctx);
    const want = otherOf(o.data, ctx);
    return ins
      .filter((i) => {
        if (used.has(i.id) || keptApart(o, i) || !isOtherSide(o.data, i.data)) return false;
        const k = keyOf(i.data, ctx);
        const back = otherOf(i.data, ctx);
        return k !== key && (!want || k === want) && (!back || back === key);
      })
      .sort((a, b) => Math.abs(daysBetween(a.data.date, o.data.date)) - Math.abs(daysBetween(b.data.date, o.data.date)))[0];
  };
  // Sides carrying one transfer number are the same move: paired before any goes by its amount.
  const byRef = new Map();
  own.filter((t) => t.data.dir === 'out' && !tied.has(t.id)).forEach((o) => {
    const ref = transferRef(o.data);
    const i = ref && ins.find((x) => !used.has(x.id) && !keptApart(o, x) && transferRef(x.data) === ref && keyOf(x.data, ctx) !== keyOf(o.data, ctx) && isOtherSide(o.data, x.data));
    if (!i) return;
    used.add(i.id);
    byRef.set(o.id, i);
  });
  own.filter((t) => t.data.dir === 'out')
    // The ones whose other end is known pick their other side first.
    .sort((a, b) => (otherOf(b.data, ctx) ? 1 : 0) - (otherOf(a.data, ctx) ? 1 : 0))
    .forEach((o) => {
      const i = tied.get(o.id) || byRef.get(o.id) || find(o);
      if (i) used.add(i.id);
      moves.push({
        t: o, tin: i || null, from: keyOf(o.data, ctx), to: i ? keyOf(i.data, ctx) : otherOf(o.data, ctx),
        amount: mvrOf(o.data, settings).value, date: o.data.date, both: !!i, tied: tied.has(o.id),
      });
    });
  ins.filter((t) => !used.has(t.id)).forEach((i) => {
    moves.push({ t: i, tin: i, from: otherOf(i.data, ctx), to: keyOf(i.data, ctx), amount: mvrOf(i.data, settings).value, date: i.data.date, both: false });
  });
  return moves.sort((a, b) => b.date.localeCompare(a.date));
}

/** Everything that changed each account: key → [{ t, delta, date, time, statement, virtual }]. */
export function movements(ctx, txns, settings) {
  const by = new Map(ctx.list.map((a) => [a.key, []]));
  txns.forEach((t) => {
    const k = keyOf(t.data, ctx);
    if (!k) return;
    const value = amountIn(t.data, mvrOf(t.data, settings).value, ctx.byKey.get(k).currency);
    by.get(k).push({
      t, delta: t.data.dir === 'in' ? value : -value, date: t.data.date, time: t.data.time || null, statement: fromStatement(t.data), virtual: false,
    });
  });
  // The other end of a move that only one account shows.
  movesOf(ctx, txns, settings).filter((m) => !m.both).forEach((m) => {
    const out = m.t.data.dir === 'out';
    const k = out ? m.to : m.from;
    if (!k || k === (out ? m.from : m.to)) return;
    const value = amountIn(m.t.data, m.amount, ctx.byKey.get(k).currency);
    by.get(k).push({ t: m.t, delta: out ? value : -value, date: m.date, time: m.t.data.time || null, statement: false, virtual: true });
  });
  return by;
}

/**
 * The statement's last balance on or before `until`. On its last day the row after which nothing
 * else follows: the one whose balance no other row starts from (files list days either way
 * up, and a second file starts counting again); else the last in the file.
 */
function statementAnchor(rows, until) {
  const st = rows.filter((r) => r.statement && r.t.data.balance != null && (!until || stDay(r.t.data) <= until));
  if (!st.length) return null;
  const day = st.reduce((m, r) => (stDay(r.t.data) > m ? stDay(r.t.data) : m), '');
  const last = st.filter((r) => stDay(r.t.data) === day);
  const starts = new Set(last.map((r) => cents(r.t.data.balance) - cents(r.delta)));
  const ends = last.filter((r) => !starts.has(cents(r.t.data.balance)));
  const pick = ends.length === 1 ? ends[0] : last.reduce((m, r) => ((r.t.data.seq ?? 0) >= (m.t.data.seq ?? 0) ? r : m));
  return { kind: 'statement', day, balance: pick.t.data.balance };
}

/** Did this happen after a balance you typed? By day, then time, then when it was added. */
function afterTyped(r, a) {
  if (r.date !== a.date) return r.date > a.date;
  if (r.time && a.time) return r.time > a.time;
  return (r.t.createdAt || '') > (a.at || '');
}

/** Not on the statement yet: later than its last day (or that day, added by you), or a card payment that hasn't reached it. */
function afterStatement(r, day, kind) {
  if (r.statement) return false;
  // A payment to a card that its statement doesn't show yet: it left the bank, so it's paid here.
  if (r.virtual && kind === 'card') return r.date >= addDays(day, -PENDING_DAYS);
  // A transfer's message is joined to its row (by number, or a notification by its time): not on the statement, it came after it.
  if (!r.virtual && (r.t.data.sources?.includes('manual') || r.t.data.bankRef || r.t.data.notice)) return r.date >= day;
  if (r.virtual || r.t.data.kind !== 'card') return r.date > day;
  return r.date >= addDays(day, -PENDING_DAYS);
}

/** What the account held just before its first known balance, for the days shortly before it. */
function backwards(acc, rows, until) {
  const a = acc.anchor;
  if (a && a.date > until && daysBetween(until, a.date) <= BACK_DAYS) {
    const between = rows.filter((r) => r.date > until && !afterTyped(r, a));
    return round2(a.balance - between.reduce((n, r) => n + r.delta, 0));
  }
  const st = rows.filter((r) => r.statement && r.t.data.balance != null);
  if (!st.length) return null;
  const first = st.reduce((m, r) => (stDay(r.t.data) < m ? stDay(r.t.data) : m), '9999');
  if (daysBetween(until, first) > BACK_DAYS) return null;
  const day = st.filter((r) => stDay(r.t.data) === first);
  const ends = new Set(day.map((r) => cents(r.t.data.balance)));
  const starts = day.filter((r) => !ends.has(cents(r.t.data.balance) - cents(r.delta)));
  const pick = starts.length === 1 ? starts[0] : day.reduce((m, r) => ((r.t.data.seq ?? 0) < (m.t.data.seq ?? 0) ? r : m));
  return round2(pick.t.data.balance - pick.delta);
}

/** An account's balance at the end of a day (now without one): { balance (null = not known), anchor, since }. */
export function balanceAt(acc, rows, until = null) {
  const typed = acc.anchor && (!until || acc.anchor.date <= until) ? { kind: 'typed', day: acc.anchor.date, ...acc.anchor } : null;
  const st = statementAnchor(rows, until);
  const anchor = typed && (!st || typed.day >= st.day) ? typed : st;
  if (!anchor) return { balance: until ? backwards(acc, rows, until) : null, anchor: null, since: [] };
  const since = rows.filter((r) => (!until || r.date <= until) && (anchor.kind === 'typed' ? afterTyped(r, anchor) : afterStatement(r, anchor.day, acc.kind)));
  return { balance: round2(anchor.balance + since.reduce((n, r) => n + r.delta, 0)), anchor, since };
}

const newest = (a, b) => `${b.date}${b.time || ''}`.localeCompare(`${a.date}${a.time || ''}`);

/**
 * Where every open account stands at the end of a day (now without one), and in all:
 * `have` in the accounts, `owe` on the cards, `total` = have less owe. `statementTo` is the last
 * day a statement covers; `since` what was added after it (not on a statement yet).
 */
export function positions(ctx, txns, settings, until = null, today = nowParts().date) {
  const by = movements(ctx, txns, settings);
  const accounts = ctx.list.filter((a) => !a.closed).map((a) => {
    const rows = by.get(a.key);
    const { balance, anchor, since: after } = balanceAt(a, rows, until);
    const st = rows.filter((r) => r.statement);
    const statementTo = st.reduce((m, r) => (coveredTo(r.t.data) > m ? coveredTo(r.t.data) : m), '') || null;
    const from = statementTo || a.anchor?.date || null;
    const since = (anchor?.kind === 'statement' ? after : rows.filter((r) => (statementTo ? afterStatement(r, statementTo, a.kind) : !r.statement && (!a.anchor || afterTyped(r, a.anchor))))).sort(newest);
    return { ...a, balance, mvr: balance == null ? null : inMvr(balance, a.currency), anchorUsed: anchor, statementTo, old: statementTo ? daysBetween(statementTo, today) > (a.kind === 'card' ? OLD_CARD_DAYS : OLD_DAYS) : false, from, since };
  });
  const known = accounts.filter((a) => a.balance != null);
  const sum = (l) => round2(l.reduce((n, a) => n + a.mvr, 0));
  const cards = known.filter((a) => a.kind === 'card');
  return {
    accounts, known: known.length, have: sum(known.filter((a) => a.kind !== 'card')), owe: round2(-sum(cards)) || 0, cards: cards.length, total: sum(known),
  };
}

/**
 * Your number against Daybook's: `diff` (the bank's minus ours), the way the money went, and a
 * likely reason — one thing added since the statement for exactly that much, which may not have
 * gone through or be in twice.
 */
export function compare(position, shown) {
  const diff = round2(shown - (position.balance ?? 0));
  const suspect = diff ? position.since.find((r) => cents(r.delta) === -cents(diff)) || null : null;
  return { diff, dir: diff < 0 ? 'out' : 'in', amount: Math.abs(diff), suspect };
}

/** Card numbers in your SMS that aren't on an account: [{ card, count, last }], most used first. */
export function looseCards(ctx, txns) {
  const by = new Map();
  txns.forEach(({ data: d }) => {
    if (!d.card || keyOf(d, ctx)) return;
    const c = by.get(d.card) || { card: d.card, count: 0, last: '' };
    c.count++;
    if (d.date > c.last) c.last = d.date;
    by.set(d.card, c);
  });
  return [...by.values()].sort((a, b) => b.count - a.count);
}

/**
 * A month or a year, account by account, in MVR: what it held before (`start`), what came in,
 * what was spent, what moved without counting, and what it holds at the end (`end`; now, while
 * the period is running). `gap` is what the transactions don't explain (a statement not there
 * yet). `loose` is counted money on no account, so the columns add up to the Summary's.
 */
export function breakdown(ctx, txns, settings, period, current) {
  const before = positions(ctx, txns, settings, periodEnd(shiftMonth(period, -1)));
  const after = positions(ctx, txns, settings, current ? null : periodEnd(period));
  const by = movements(ctx, txns, settings);
  const shown = new Set(after.accounts.map((a) => a.key));
  const rows = after.accounts.map((a) => {
    const start = before.accounts.find((x) => x.key === a.key)?.mvr ?? null;
    let came = 0; let spent = 0; let moved = 0; let n = 0;
    by.get(a.key).forEach((r) => {
      if (!inPeriod(r.date, period)) return;
      n++;
      if (r.virtual || !counts(r.t.data)) { moved += inMvr(r.delta, a.currency); return; }
      // Of a split bill only your part is spent; the rest moved, like the money that pays it back.
      const mine = countedOf(r.t.data, settings).value;
      const rest = round2(mvrOf(r.t.data, settings).value - mine);
      if (r.t.data.dir === 'in') { came += mine; moved += rest; } else { spent += mine; moved -= rest; }
    });
    const gap = start == null || a.mvr == null ? 0 : round2(a.mvr - start - came + spent - moved);
    return { key: a.key, name: a.name, start, came: round2(came), spent: round2(spent), moved: round2(moved), end: a.mvr, gap, n };
  }).filter((r) => r.start != null || r.end != null || r.n);

  const loose = { came: 0, spent: 0 };
  txns.forEach((t) => {
    const d = t.data;
    if (!inPeriod(d.date, period) || !counts(d) || shown.has(keyOf(d, ctx))) return;
    loose[d.dir === 'in' ? 'came' : 'spent'] += countedOf(d, settings).value;
  });
  const sum = (k) => round2(rows.reduce((t, r) => t + (r[k] || 0), 0));
  const total = {
    start: rows.some((r) => r.start != null) ? sum('start') : null,
    came: round2(sum('came') + loose.came), spent: round2(sum('spent') + loose.spent), moved: sum('moved'),
    end: rows.some((r) => r.end != null) ? sum('end') : null,
    // Accounts in the end total that the start total can't include.
    noStart: rows.filter((r) => r.start == null && r.end != null).length,
  };
  return { rows, loose: { came: round2(loose.came), spent: round2(loose.spent) }, total, now: after };
}

/** 1,234.50 / −1,234.50. */
export const signed = (n) => `${n < 0 ? '−' : ''}${fmt(Math.abs(n))}`;

/** "42,561.15 in 3 accounts, less 4,820.00 owed on your card". */
export function haveText(pos) {
  const n = pos.known - pos.cards;
  const wait = pos.accounts.length - pos.known;
  return [
    `${signed(pos.have)} in ${n} account${n === 1 ? '' : 's'}`,
    pos.owe > 0 && `less ${fmt(pos.owe)} owed on your card${pos.cards > 1 ? 's' : ''}`,
    pos.owe < 0 && `plus ${fmt(-pos.owe)} paid ahead on your card`,
    wait > 0 && `${wait} without a balance yet`,
  ].filter(Boolean).join(', ');
}
