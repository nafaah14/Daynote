import { words, merchantKey, resolveCat } from './categories';

/**
 * Amounts, rates and the period's figures. Everything is summed in MVR. A charge in another
 * currency counts at what the bank actually took when that's known (its statement row, or an
 * amount you typed); else at the rate for that card or bank (what it was charged last time, or
 * yours from Settings); else the general rate — USD 15.42 unless you change it. Banks, debit
 * and credit cards and websites each convert differently, so a rate is kept per card / bank.
 */

/** MVR for one unit, as a starting point; Settings changes them. USD is the pegged rate. */
export const DEFAULT_RATES = { USD: 15.42, EUR: 17.5, GBP: 20.5, INR: 0.18, LKR: 0.052, SGD: 11.9, MYR: 3.5, AED: 4.2, THB: 0.45 };

/** A credit card billed in USD is paid in MVR at this rate. */
export const CARD_RATE = 15.42;

export const CURRENCY_LIST = ['MVR', 'USD', 'GBP', 'EUR', 'INR', 'LKR', 'SGD', 'MYR', 'AED', 'THB'];

const nf = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nf0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

/** 1234.5 → "1,234.50". */
export const fmt = (n) => nf.format(Number(n) || 0);
/** Whole MVR for headline figures over 10,000, else two places. */
export const fmtShort = (n) => (Math.abs(n) >= 10000 ? nf0.format(n) : nf.format(Number(n) || 0));
export const money = (n, cur = 'MVR') => `${cur} ${fmt(n)}`;

/** Where a charge's rate belongs: its card when the SMS named one, else its bank. */
export const scopeOf = (d) => (d?.card ? `card:${d.card}` : d?.bank ? `bank:${d.bank}` : null);
/** "card:5678" → "Card ··5678", "bank:BML" → "BML". */
export const scopeLabel = (scope) => (scope?.startsWith('card:') ? `Card ··${scope.slice(5)}` : scope?.slice(5) || 'Any');

/** "Card ··5678 (BML)" when you've said which bank the card is from, else "Card ··5678" / "BML". */
export const cardName = (scope, settings = {}) => {
  const bank = scope?.startsWith('card:') && settings.cards?.[scope.slice(5)];
  return bank ? `${scopeLabel(scope)} (${bank})` : scopeLabel(scope);
};

const round4 = (n) => Math.round(n * 10000) / 10000;

/**
 * The rate for a currency on a card / bank: yours for it (Settings, or set from a transaction),
 * then what it was last charged, then the card's bank, then the general rate.
 */
export function rateFor(cur, settings = {}, scope = null) {
  if (!cur || cur === 'MVR') return 1;
  const mine = settings.rateBy || {};
  const seen = settings.learned || {};
  const bank = scope?.startsWith('card:') && settings.cards?.[scope.slice(5)] ? `bank:${settings.cards[scope.slice(5)]}` : null;
  return (scope && (mine[scope]?.[cur] || seen[scope]?.[cur]))
    || (bank && mine[bank]?.[cur])
    || settings.userRates?.[cur] || settings.rates?.[cur] || DEFAULT_RATES[cur] || null;
}

/**
 * Rates seen, per card / bank and currency: from charges with both the foreign amount and the
 * MVR the bank took (an SMS joined to its statement row, or an amount you typed). The latest wins.
 */
export function learnedRates(txns) {
  const out = {};
  const when = {};
  txns.forEach((t) => {
    const d = t.data;
    const scope = scopeOf(d);
    if (!scope || !d.fx || !d.mvr || !d.cur || d.cur === 'MVR') return;
    // A USD card bills USD as it is, always at the pegged rate: nothing to learn from cents.
    if (d.billed != null && d.cur === 'USD') return;
    const k = `${scope}|${d.cur}`;
    if (when[k] && when[k] >= d.date) return;
    when[k] = d.date;
    (out[scope] ||= {})[d.cur] = round4(d.mvr / d.fx);
  });
  return out;
}

/** A transaction's MVR value, and whether it's an estimate (foreign currency, not charged yet). */
export function mvrOf(d, settings) {
  if (d.mvr != null) return { value: d.mvr, est: false };
  const r = rateFor(d.cur, settings, scopeOf(d));
  return { value: r && d.fx ? Math.round(d.fx * r * 100) / 100 : 0, est: true };
}

export const isOwn = (d) => (d.own ?? d.ownAuto) === true;
/** The category to show and count under. */
export const catOf = (d) => (isOwn(d) ? 'own' : resolveCat(d.cat || 'other'));
/** Matched with the same amount the other way (withPairs), and you haven't said to count it. */
export const isPassed = (d) => !!d.passWith && !d.passOk && !isOwn(d);
/**
 * Counted in the figures: money that really left (spending) or really came (money in). Not
 * between your own accounts, not cancelled out by the same amount the other way, not left out by you.
 */
export const counts = (d) => !isOwn(d) && !d.skip && !isPassed(d);
/** Why a transaction isn't counted, in a word or two (null when it is). */
export const leftOutWhy = (d) => (isOwn(d) ? 'between your accounts' : d.skip ? 'left out' : isPassed(d) ? (d.dir === 'in' ? 'went straight out' : 'came straight back in') : null);

export const monthOf = (iso) => (iso || '').slice(0, 7);
export const thisMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
/** A period is a month ('2026-12') or a year ('2026'). */
export const isYear = (p) => /^\d{4}$/.test(p || '');
export const inPeriod = (iso, p) => (iso || '').slice(0, isYear(p) ? 4 : 7) === p;
export const shiftMonth = (ym, by) => {
  if (isYear(ym)) return String(Number(ym) + by);
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + by, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
export const monthLabel = (ym, opts = { month: 'long', year: 'numeric' }) => {
  if (isYear(ym)) return ym;
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-GB', opts);
};
export const daysIn = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m, 0).getDate();
};

/** Fri, 19 Dec / 19 Dec. */
export const dayLabel = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
};
export const shortDay = (iso) => {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};

/**
 * The figures for a month or a year. `buckets` are the chart's columns: days of the month, or
 * the twelve months of the year. `perUnit` is the average a day (month) or a month (year),
 * over the days / months so far while the period is still running.
 */
export function monthSummary(txns, period, settings) {
  const year = isYear(period);
  const inside = txns.filter((t) => inPeriod(t.data.date, period));
  let spent = 0; let income = 0; let estimated = 0;
  const byCat = new Map();
  const byIncome = new Map();
  const byMerchant = new Map();
  const buckets = Array.from({ length: year ? 12 : daysIn(period) }, () => 0);
  // Not counted, for the summary's note: moved between your accounts, cancelled out in pairs.
  const moved = { in: 0, out: 0 };
  let passed = 0;
  inside.forEach((t) => {
    const d = t.data;
    if (!counts(d)) {
      if (isOwn(d)) moved[d.dir === 'in' ? 'in' : 'out'] += mvrOf(d, settings).value;
      else if (isPassed(d) && d.dir === 'in') passed += d.mvr;
      return;
    }
    const { value, est } = mvrOf(d, settings);
    if (d.dir === 'in') { income += value; byIncome.set(catOf(d), (byIncome.get(catOf(d)) || 0) + value); return; }
    spent += value;
    if (est) estimated += value;
    const cat = catOf(d);
    byCat.set(cat, (byCat.get(cat) || 0) + value);
    const key = merchantKey(t.title);
    const m = byMerchant.get(key) || { key, name: t.title, total: 0, count: 0, cat };
    m.total += value; m.count++;
    byMerchant.set(key, m);
    const at = Number(year ? d.date.slice(5, 7) : d.date.slice(8, 10));
    if (at >= 1 && at <= buckets.length) buckets[at - 1] += value;
  });
  const cats = [...byCat.entries()].map(([id, total]) => ({ id, total, share: spent ? total / spent : 0 })).sort((a, b) => b.total - a.total);
  const incomeCats = [...byIncome.entries()].map(([id, total]) => ({ id, total, share: income ? total / income : 0 })).sort((a, b) => b.total - a.total);
  const merchants = [...byMerchant.values()].sort((a, b) => b.total - a.total);
  const today = new Date();
  const current = year ? Number(period) === today.getFullYear() : period === thisMonth();
  const elapsed = current ? (year ? today.getMonth() + 1 : today.getDate()) : buckets.length;
  return {
    period, year, spent, income, net: income - spent, estimated, moved: Math.max(moved.in, moved.out), passed, count: inside.filter((t) => counts(t.data)).length,
    cats, incomeCats, merchants, buckets, daily: buckets, perUnit: elapsed ? spent / elapsed : 0, perDay: elapsed ? spent / elapsed : 0, current,
  };
}

/**
 * Latest known balance of each account. Statement rows carry the running balance in the bank's
 * own order (by the day it booked them, then the row), which isn't the order they were made.
 */
export function balances(txns, until = null) {
  const by = new Map();
  txns.forEach((t) => {
    const d = t.data;
    if (d.balance == null || !d.account || !(d.sources || []).includes('statement')) return;
    const day = d.book || d.statementDate || d.date;
    if (until && day > until) return;
    const cur = by.get(d.account);
    if (!cur || day > cur.day || (day === cur.day && (d.seq ?? 0) > cur.seq)) {
      by.set(d.account, { account: d.account, bank: d.bank, balance: d.balance, day, seq: d.seq ?? 0 });
    }
  });
  return [...by.values()].sort((a, b) => a.account.localeCompare(b.account));
}

/** The last day of a period ('2026-12' → '2026-12-31', '2026' → '2026-12-31'). */
export const periodEnd = (p) => (isYear(p) ? `${p}-12-31` : `${p}-${String(daysIn(p)).padStart(2, '0')}`);

/**
 * What your accounts held at the end of the period, from the statements' running balance (so
 * it matches the bank), and at the end of the one before. Accounts with no statement row by
 * then aren't in it. Null when no statement has a balance.
 */
export function bankBalance(txns, period) {
  const end = balances(txns, periodEnd(period));
  if (!end.length) return null;
  const before = balances(txns, periodEnd(shiftMonth(period, -1)));
  const sum = (l) => l.reduce((n, a) => n + a.balance, 0);
  const asOf = end.reduce((m, a) => (a.day > m ? a.day : m), '');
  return { total: sum(end), change: before.length ? sum(end) - sum(before) : null, accounts: end, asOf };
}

/* --------------------------- subscriptions ------------------------------ */

export const CYCLES = [
  { value: 'monthly', label: 'Monthly', perYear: 12 },
  { value: 'yearly', label: 'Yearly', perYear: 1 },
  { value: 'quarterly', label: 'Every 3 months', perYear: 4 },
  { value: 'weekly', label: 'Weekly', perYear: 52 },
];
const cycle = (v) => CYCLES.find((c) => c.value === v) || CYCLES[0];

const isoOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Add one cycle to a day, keeping the day of the month (31 Jan → 28 Feb → 31 Mar). */
function step(iso, cyc, anchorDay) {
  const [y, m, d] = iso.split('-').map(Number);
  if (cyc === 'weekly') return isoOf(new Date(y, m - 1, d + 7));
  const months = cyc === 'yearly' ? 12 : cyc === 'quarterly' ? 3 : 1;
  const last = new Date(y, m - 1 + months + 1, 0).getDate();
  return isoOf(new Date(y, m - 1 + months, Math.min(anchorDay || d, last)));
}

/** The next renewal on or after `today`, from the day it started / last renewed. */
export function nextRenewal(sub, today = isoOf(new Date())) {
  const start = sub.data.start;
  if (!start) return null;
  const anchor = Number(start.slice(8, 10));
  let at = start;
  for (let i = 0; at < today && i < 600; i++) at = step(at, sub.data.cycle, anchor);
  return at;
}

/**
 * The card / bank a subscription is charged on: the one you picked, else the one its latest
 * charge came through (`charges` from chargesFor, newest first).
 */
export const subScope = (sub, charges = []) => sub.data.scope || scopeOf(charges[0]?.data) || null;

/** The subscription's amount in MVR, and the rate used (null for MVR) — that card's rate. */
export function subMvr(sub, settings, scope = sub.data.scope || null) {
  const { amount, currency } = sub.data;
  if (!currency || currency === 'MVR') return { value: amount || 0, rate: null };
  const rate = rateFor(currency, settings, scope);
  return { value: rate ? Math.round((amount || 0) * rate * 100) / 100 : 0, rate };
}

/** What it costs a month and a year, in MVR. */
export function subPerMonth(sub, settings, scope) {
  return (subMvr(sub, settings, scope).value * cycle(sub.data.cycle).perYear) / 12;
}

/** The words a transaction must share with the subscription ("Google One" → GOOGLE, ONE). */
const subWords = (sub) => words(sub.data.match || sub.title).trim().split(' ').filter((w) => w.length >= 3);

const isChargeOf = (sub, t, want = subWords(sub)) => want.length > 0 && t.data.dir === 'out' && t.data.kind === 'card'
  && want.every((w) => words(`${t.data.party} ${t.title}`).includes(` ${w} `));

/** A charge's amount in the subscription's currency (null when it was charged in another). */
function chargeIn(t, currency) {
  const d = t.data;
  if (!currency || currency === 'MVR') return d.fx == null ? d.mvr : null;
  return d.fx != null && d.cur === currency ? d.fx : null;
}

/** How far a charge is from a subscription's amount (0 = the same; Infinity = another currency). */
function chargeGap(sub, t) {
  const a = chargeIn(t, sub.data.currency);
  return a == null || !sub.data.amount ? Infinity : Math.abs(a - sub.data.amount) / sub.data.amount;
}

/**
 * Card charges that belong to a subscription, newest first. With `subs`, a charge that two
 * subscriptions' names both match (two Google ones) goes to the one whose amount is closest.
 */
export function chargesFor(sub, txns, subs = []) {
  const want = subWords(sub);
  const rivals = subs.filter((s) => s.id !== sub.id && s.data.active !== false && subWords(s).length);
  return txns
    .filter((t) => isChargeOf(sub, t, want))
    .filter((t) => {
      const others = rivals.filter((s) => isChargeOf(s, t));
      if (!others.length) return true;
      const g = chargeGap(sub, t);
      return others.every((o) => { const og = chargeGap(o, t); return g < og || (g === og && String(sub.id) < String(o.id)); });
    })
    .sort((a, b) => b.data.date.localeCompare(a.data.date));
}

/**
 * Subscriptions found in your transactions that you haven't added: card charges under
 * Subscriptions, one per merchant, with the latest amount.
 */
export function suggestions(txns, subs) {
  // A charge is covered by a subscription of that name, unless it is in the same currency and
  // far from every one of them in price (a second Google subscription at another price).
  const covered = (t) => {
    const mine = subs.filter((s) => isChargeOf(s, t));
    return mine.length > 0 && mine.some((s) => !(chargeGap(s, t) > 0.25 && chargeGap(s, t) < Infinity));
  };
  const by = new Map();
  txns
    .filter((t) => t.data.dir === 'out' && catOf(t.data) === 'subscriptions' && !covered(t))
    .sort((a, b) => b.data.date.localeCompare(a.data.date))
    .forEach((t) => {
      const d = t.data;
      const currency = d.fx ? d.cur : 'MVR';
      const amount = d.fx ?? d.mvr;
      // Same name, same price = one subscription; another price = another one.
      const key = `${t.title}|${currency}|${Math.round(amount)}`;
      const s = by.get(key);
      if (s) { s.count++; return; }
      by.set(key, { name: t.title, currency, amount, last: d.date, count: 1 });
    });
  return [...by.values()];
}

/* ------------------------- money passing through ------------------------- */

const DAY_MS = 86400000;
const gapDays = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY_MS;

/**
 * Money in and the same amount out that cancel out: how far apart (days) they may be — the
 * same or the next day for any amount, a few days for bigger ones.
 */
export const PASS_DAYS = 3;
export const PASS_NEAR = 1;
export const PASS_BIG = 1000;

/**
 * Pair money in with the same amount going out (from any of your accounts, to anyone), so
 * neither counts: 50,000 in and 50,000 out is neither income nor spending. Not your own
 * transfers (already left out), not ones you left out or said to count. Closest first (then
 * across two accounts before within one), one pair per transaction.
 * Returns id → the other half's id.
 */
export function passPairs(txns) {
  const ok = (t) => t.data.mvr != null && t.data.mvr > 0 && !isOwn(t.data) && !t.data.skip && !t.data.passOk;
  const outs = new Map();
  txns.forEach((t) => {
    if (t.data.dir !== 'out' || !ok(t)) return;
    const k = t.data.mvr.toFixed(2);
    outs.set(k, [...(outs.get(k) || []), t]);
  });
  const cands = [];
  txns.forEach((tin) => {
    if (tin.data.dir !== 'in' || !ok(tin)) return;
    (outs.get(tin.data.mvr.toFixed(2)) || []).forEach((o) => {
      const gap = gapDays(o.data.date, tin.data.date);
      if (gap <= PASS_NEAR || (gap <= PASS_DAYS && tin.data.mvr >= PASS_BIG)) {
        cands.push({ a: tin, b: o, gap, same: tin.data.account === o.data.account ? 1 : 0 });
      }
    });
  });
  const pairs = new Map();
  cands
    .sort((x, y) => x.gap - y.gap || x.same - y.same)
    .forEach(({ a, b }) => {
      if (pairs.has(a.id) || pairs.has(b.id)) return;
      pairs.set(a.id, b.id);
      pairs.set(b.id, a.id);
    });
  return pairs;
}

/** The transactions with `passWith` worked out (never trusted from storage). */
export function withPairs(txns) {
  const pairs = passPairs(txns);
  return txns.map((t) => {
    const w = pairs.get(t.id) || null;
    return (t.data.passWith ?? null) === w ? t : { ...t, data: { ...t.data, passWith: w } };
  });
}
