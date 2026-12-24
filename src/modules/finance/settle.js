/**
 * The finance rule: money moved between your own accounts always shows on both of them. It never
 * just leaves one, and never counts as money in on the other. What can't be matched is listed
 * here until you settle it (pinned on Finance, and told to your phone once), and so are the
 * places where a statement's own balances don't add up.
 *
 * No screen code: the app, the reminder Worker and the Claude check all use it.
 */
import { movesOf, keyOf, otherOf, isCardPayment, addDays, daysBetween, positions, OUTSIDE, CASH } from './balance';
import { counts, mvrOf, fmt } from './money';

/** How long the other account's statement gets to show its side (days). */
const POSTS = 3;
const CARD_POSTS = 10;

const day = (d) => d.book || d.statementDate || d.date;
const onStatement = (d) => (d.sources || []).includes('statement');
const cents = (n) => Math.round((Number(n) || 0) * 100);

/** The first and last day each account's statements cover. */
function covered(ctx, txns) {
  const by = new Map();
  txns.forEach(({ data: d }) => {
    const k = onStatement(d) && keyOf(d, ctx);
    if (!k) return;
    const c = by.get(k) || { from: day(d), to: '' };
    if (day(d) < c.from) c.from = day(d);
    if ((d.stTo || day(d)) > c.to) c.to = d.stTo || day(d);
    by.set(k, c);
  });
  return by;
}

/**
 * Moves that aren't settled, newest first: { id, t, why, from, to, amount, date }.
 *  - 'which': one side seen, the other account not known.
 *  - 'card': a credit card payment, and which card isn't known.
 *  - 'missing': the other account is known, but its statement for those days doesn't show it.
 */
export function unsettled(fin) {
  const ctx = fin.settings.accounts;
  const st = covered(ctx, fin.txns);
  const out = [];
  movesOf(ctx, fin.txns).forEach((m) => {
    const d = m.t.data;
    if (m.both || d.settled || d.other === OUTSIDE) return;
    const known = d.dir === 'out' ? m.from : m.to;
    const far = d.dir === 'out' ? m.to : m.from;
    if (!known) return;
    const base = { id: m.t.id, t: m.t, from: m.from, to: m.to, amount: m.amount, date: m.date };
    if (!far) { out.push({ ...base, why: 'which' }); return; }
    const c = st.get(far);
    if (far === CASH || !c) return;
    const wait = ctx.byKey.get(far)?.kind === 'card' ? CARD_POSTS : POSTS;
    if (m.date >= c.from && addDays(m.date, wait) <= c.to) out.push({ ...base, why: 'missing' });
  });
  fin.txns.forEach((t) => {
    const d = t.data;
    if (d.own != null || d.settled || !isCardPayment(d) || otherOf(d, ctx)) return;
    const from = keyOf(d, ctx);
    if (from) out.push({ id: t.id, t, why: 'card', from, to: null, amount: d.mvr ?? 0, date: d.date });
  });
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

/** "MVR 8,000.00 left MIB ··1000. Which account got it?" */
export function moveText(m, name) {
  const amt = `MVR ${fmt(m.amount)}`;
  if (m.why === 'card') return `${amt} paid to a credit card from ${name(m.from)}. Which card?`;
  if (m.why === 'missing') return `${amt} from ${name(m.from)} to ${name(m.to)}, but it isn’t on ${name(m.t.data.dir === 'out' ? m.to : m.from)}’s statement.`;
  return m.from ? `${amt} left ${name(m.from)}. Which account got it?` : `${amt} reached ${name(m.to)}. Which account sent it?`;
}

/**
 * Where statements' running balances don't follow from one row to the next: rows are missing
 * (not imported, or deleted). [{ account, after, before, amount }]: between those days, `amount`
 * (minus = money out) isn't accounted for. Works whichever order a file lists a day in.
 */
export function statementGaps(fin) {
  const ctx = fin.settings.accounts;
  const rows = new Map();
  fin.txns.forEach(({ data: d }) => {
    const k = onStatement(d) && d.balance != null && keyOf(d, ctx);
    if (!k) return;
    const value = ctx.byKey.get(k).currency === 'USD' ? d.billed : d.mvr;
    if (value == null) return;
    const list = rows.get(k) || [];
    list.push({ day: day(d), start: cents(d.balance) - (d.dir === 'in' ? cents(value) : -cents(value)), end: cents(d.balance) });
    rows.set(k, list);
  });
  const gaps = [];
  rows.forEach((list, account) => {
    list.sort((a, b) => a.day.localeCompare(b.day));
    const ends = new Map();
    list.forEach((r) => ends.set(r.end, [...(ends.get(r.end) || []), r]));
    // Rows whose starting balance no other row left behind, and rows nothing starts from.
    const used = new Set();
    const heads = list.filter((r) => {
      const prev = (ends.get(r.start) || []).find((p) => p !== r && !used.has(p));
      if (prev) used.add(prev);
      return !prev;
    });
    const tails = list.filter((r) => !used.has(r));
    // The first head opens the account and the last tail closes it; each pair between is a gap.
    heads.slice(1).forEach((h, i) => {
      const t = tails[i];
      if (t && h.start !== t.end) gaps.push({ account, after: t.day, before: h.day, amount: (h.start - t.end) / 100 });
    });
  });
  return gaps.sort((a, b) => b.before.localeCompare(a.before));
}

/** Counted, on an account whose statement covers its day, but not on it: maybe in twice. */
export function strays(fin) {
  const ctx = fin.settings.accounts;
  const st = covered(ctx, fin.txns);
  return fin.txns.filter((t) => {
    const d = t.data;
    const c = !onStatement(d) && d.kind !== 'cash' && st.get(keyOf(d, ctx));
    return !!c && counts(d) && mvrOf(d, fin.settings).value > 0 && d.date >= c.from && daysBetween(d.date, c.to) >= CARD_POSTS;
  });
}

/** What the free check finds, for the screens. `clean` = nothing to look at. */
export function checkBooks(fin, today) {
  const moves = unsettled(fin);
  const gaps = statementGaps(fin);
  const loose = strays(fin);
  const pos = positions(fin.settings.accounts, fin.txns, fin.settings, null, today);
  return { moves, gaps, strays: loose, accounts: pos.accounts, clean: !moves.length && !gaps.length && !loose.length };
}
