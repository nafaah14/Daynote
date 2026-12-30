/**
 * The finance rule: money moved between your own accounts always shows on both of them. It never
 * just leaves one, and never counts as money in on the other. What can't be matched is listed
 * here until you settle it (pinned on Finance, and told to your phone once), and so are the
 * places where a statement's own balances don't add up.
 *
 * No screen code: the app, the reminder Worker and the Claude check all use it.
 */
import { movesOf, keyOf, otherOf, isCardPayment, addDays, daysBetween, positions, OUTSIDE, CASH } from './balance';
import { counts, mvrOf, fmt, isOwn, shortDay } from './money';
import { paysForOf } from './split';
import { clashes } from './debts';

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
 *  - 'differ': two you tied yourself whose amounts aren't the same (`off`: by how much).
 *  - 'gone': tied to a transaction that was deleted or no longer fits.
 *  - 'twice': in as a move between your accounts and as a split at once, or as one of them and in Owed (`debt`).
 *  - 'turned': you turned it round, and the bank's statement says the other way.
 * A transaction is listed once, for the first of these that holds.
 */
export function unsettled(fin) {
  const ctx = fin.settings.accounts;
  const st = covered(ctx, fin.txns);
  const out = [];
  const byId = new Map(fin.txns.map((t) => [t.id, t]));
  const listed = new Set();
  fin.txns.forEach((t) => {
    const d = t.data;
    const pays = paysForOf(d);
    const side = d.moveWith && byId.get(d.moveWith);
    const debt = fin.debtOf?.get(t.id);
    const why = debt && clashes(d) ? 'twice' : isOwn(d) && (d.split || pays.length) ? 'twice'
      : (d.moveWith && (side?.data.moveWith !== t.id || side.data.dir === d.dir)) || pays.some((id) => !byId.get(id)?.data.split) ? 'gone'
        : d.readDir && d.readDir !== d.dir && !d.turnOk && onStatement(d) ? 'turned' : null;
    if (!why) return;
    listed.add(t.id);
    const key = keyOf(d, ctx);
    out.push({ id: t.id, t, why, debt, from: d.dir === 'out' ? key : null, to: d.dir === 'in' ? key : null, amount: mvrOf(d, fin.settings).value, date: d.date });
  });
  movesOf(ctx, fin.txns, fin.settings).forEach((m) => {
    const d = m.t.data;
    if (listed.has(m.t.id)) return;
    if (m.tied && !d.settled && !listed.has(m.tin.id)) {
      const sides = [d, m.tin.data];
      const off = Math.abs(cents(mvrOf(sides[0], fin.settings).value) - cents(mvrOf(sides[1], fin.settings).value));
      // A card's statement has the MVR worked back from USD cents.
      if (off > (sides.some((x) => x.billed != null) ? 8 : 0)) out.push({ id: m.t.id, t: m.t, tin: m.tin, why: 'differ', off: off / 100, from: m.from, to: m.to, amount: m.amount, date: m.date });
      return;
    }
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
    if (listed.has(t.id) || d.own != null || d.settled || !isCardPayment(d) || otherOf(d, ctx)) return;
    const from = keyOf(d, ctx);
    if (from) out.push({ id: t.id, t, why: 'card', from, to: null, amount: d.mvr ?? 0, date: d.date });
  });
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

/** The ones about a transfer's other account (Ask Claude can only fix these). */
export const isTransferWhy = (why) => ['which', 'card', 'missing', 'differ'].includes(why);

/** "MVR 8,000.00 left MIB ··1000. Which account got it?" */
export function moveText(m, name) {
  const amt = `MVR ${fmt(m.amount)}`;
  const at = m.from || m.to ? ` on ${name(m.from || m.to)}` : '';
  if (m.why === 'differ') return `${amt} left ${name(m.from)}, but the one it’s tied to on ${name(m.to)} (${shortDay(m.tin.data.date)}) differs by MVR ${fmt(m.off)}.`;
  if (m.why === 'gone') return `${amt}${at} is tied to a transaction that isn’t there any more.`;
  if (m.why === 'twice' && m.debt) return `${amt}${at} is in twice: in Owed, and as a ${isOwn(m.t.data) ? 'move between your accounts' : 'split'}.`;
  if (m.why === 'twice') return `${amt}${at} is in twice: as a move between your accounts and as a split.`;
  if (m.why === 'turned') return `${amt}${at} was changed to money ${m.t.data.dir}, but the statement says money ${m.t.data.readDir}.`;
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
