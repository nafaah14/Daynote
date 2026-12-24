import { countedOf, counts, catOf, fmt, shiftMonth } from './money';
import { CAT, groupOf, merchantKey, resolveCat } from './categories';
import { positions } from './balance';
import { chargesBySub, priceChange, servicesOf, subPerMonth, subScope } from './subs';

/**
 * Savings goals (finance.goal), monthly limits (Finance settings `limits`: [{ cat, amount }],
 * cat = a category, a group 'g-…' or 'all') and where you could spend less. All from your own
 * figures; nothing here is advice from outside them.
 */

const round2 = (n) => Math.round(n * 100) / 100;
const spends = (t) => t.data.dir === 'out' && counts(t.data);
const inMonth = (t, m) => t.data.date.startsWith(m);

/* -------------------------------- goals --------------------------------- */

/** What a goal holds: its account's balance, or what you last typed. */
export const goalSaved = (goal, pos) => (goal.data.account
  ? pos.accounts.find((a) => a.key === goal.data.account)?.mvr ?? null
  : goal.data.saved ?? 0);

/** How much a goal grew in a month: its account's change, or what you added to it. */
export function goalGrew(goal, month, ctx, txns, settings, today) {
  if (!goal.data.account) return round2((goal.data.log || []).filter((l) => l.date.startsWith(month)).reduce((n, l) => n + l.amount, 0));
  const at = (day) => positions(ctx, txns, settings, day).accounts.find((a) => a.key === goal.data.account)?.mvr ?? null;
  const before = at(`${shiftMonth(month, -1)}-31`);
  const end = at(month === today.slice(0, 7) ? null : `${month}-31`);
  return before == null || end == null ? null : round2(end - before);
}

/** Every goal with what it holds, this month's growth, your pace and when you'd get there. */
export function goalsOf(goals, ctx, txns, settings, today) {
  const month = today.slice(0, 7);
  const pos = positions(ctx, txns, settings, null, today);
  return goals.map((g) => {
    const saved = goalSaved(g, pos);
    const target = g.data.target || 0;
    const past = [1, 2, 3].map((n) => goalGrew(g, shiftMonth(month, -n), ctx, txns, settings, today)).filter((v) => v != null);
    const pace = past.length ? round2(past.reduce((a, b) => a + b, 0) / past.length) : 0;
    const left = target && saved != null ? Math.max(0, round2(target - saved)) : null;
    let months = null;
    if (left && pace > 0) months = Math.ceil(left / pace);
    const reach = months != null && months <= 600 ? shiftMonth(month, months) : null;
    // With a month to reach it by: what that takes from now.
    let need = null;
    if (g.data.by && left) {
      const n = (Number(g.data.by.slice(0, 4)) - Number(month.slice(0, 4))) * 12 + Number(g.data.by.slice(5, 7)) - Number(month.slice(5, 7));
      need = round2(left / Math.max(1, n));
    }
    return { g, saved, target, left, pace, reach, need, grew: goalGrew(g, month, ctx, txns, settings, today) };
  });
}

/** Saved in all, and put aside this month: the goals, plus savings accounts that have no goal. */
export function savedTotals(list, ctx, txns, settings, today) {
  const pos = positions(ctx, txns, settings, null, today);
  const taken = new Set(list.map((x) => x.g.data.account).filter(Boolean));
  const loose = pos.accounts.filter((a) => a.kind === 'savings' && !taken.has(a.key));
  // Two goals on one account hold the same money.
  const seen = new Set();
  const once = list.filter((x) => !x.g.data.account || (!seen.has(x.g.data.account) && seen.add(x.g.data.account)));
  const grown = loose.map((a) => goalGrew({ data: { account: a.key } }, today.slice(0, 7), ctx, txns, settings, today));
  return {
    saved: round2(once.reduce((n, x) => n + (x.saved || 0), 0) + loose.reduce((n, a) => n + (a.mvr || 0), 0)),
    aside: round2(once.reduce((n, x) => n + (x.grew || 0), 0) + grown.reduce((n, v) => n + (v || 0), 0)),
  };
}

/* ------------------------------- limits --------------------------------- */

const takes = (cat, t) => {
  if (cat === 'all') return true;
  const id = catOf(t.data);
  return cat.startsWith('g-') ? groupOf(id)?.id === cat : id === resolveCat(cat);
};

export const spentOn = (cat, txns, month, settings) => round2(txns
  .filter((t) => spends(t) && inMonth(t, month) && takes(cat, t))
  .reduce((n, t) => n + countedOf(t.data, settings).value, 0));

/** The three months before this one that have anything in them. */
const before = (txns, month) => [1, 2, 3].map((n) => shiftMonth(month, -n)).filter((m) => txns.some((t) => spends(t) && inMonth(t, m)));

/** What a month usually comes to (null with no earlier months). */
export function usual(cat, txns, month, settings) {
  const months = before(txns, month);
  return months.length ? round2(months.reduce((n, m) => n + spentOn(cat, txns, m, settings), 0) / months.length) : null;
}

/** Each limit with what's spent: `level` ok, near (80%) or over. */
export function limitsOf(limits, txns, month, settings) {
  return limits.map((l) => {
    const spent = spentOn(l.cat, txns, month, settings);
    const share = l.amount ? spent / l.amount : 0;
    return { ...l, spent, level: share > 1 ? 'over' : share >= 0.8 ? 'near' : 'ok' };
  });
}

/* -------------------------------- ideas --------------------------------- */

/** Not asked to cut: what you don't choose month by month. */
const FIXED_COSTS = new Set(['rent', 'bills', 'health', 'transfers', 'other', 'subscriptions']);
/** A category must be this much over its usual (MVR and share) to be worth saying. */
const OVER_BY = 200;
const OVER_SHARE = 0.2;
export const SMALL = 100;
const MUSIC = ['spotify', 'youtube', 'apple'];

/**
 * Where you could cut, from this month against your last three: categories running over,
 * many small buys, a place you keep going back to, and subscriptions that rose or double up.
 * Returns { ideas: [{ id, title, text, amount }], could } — `could` is what the running-over
 * categories and small buys add up to.
 */
export function ideas({ txns, subs, settings, month }) {
  const out = [];
  const months = before(txns, month);
  const now = txns.filter((t) => spends(t) && inMonth(t, month));
  const value = (t) => countedOf(t.data, settings).value;
  if (months.length) {
    const cats = [...new Set(now.map((t) => catOf(t.data)))].filter((c) => !FIXED_COSTS.has(c));
    cats.map((cat) => ({ cat, spent: spentOn(cat, txns, month, settings), usual: usual(cat, txns, month, settings) }))
      .filter((c) => c.spent - c.usual >= OVER_BY && c.spent >= c.usual * (1 + OVER_SHARE))
      .sort((a, b) => (b.spent - b.usual) - (a.spent - a.usual))
      .slice(0, 3)
      .forEach((c) => {
        const visits = now.filter((t) => catOf(t.data) === c.cat).length;
        out.push({ id: `cat-${c.cat}`, title: CAT[c.cat]?.label || 'Other', text: `${fmt(c.spent)} this month, usually ${fmt(c.usual)} · ${visits} payment${visits === 1 ? '' : 's'}`, amount: round2(c.spent - c.usual), over: true });
      });

    const small = (m) => txns.filter((t) => spends(t) && inMonth(t, m) && value(t) < SMALL);
    const mine = small(month);
    const often = months.reduce((n, m) => n + small(m).length, 0) / months.length;
    const sum = mine.reduce((n, t) => n + value(t), 0);
    const avg = months.reduce((n, m) => n + small(m).reduce((a, t) => a + value(t), 0), 0) / months.length;
    if (mine.length >= 8 && mine.length > often * 1.3 && sum - avg >= 50) {
      out.push({ id: 'small', title: 'Small buys', text: `${mine.length} under MVR ${SMALL}, usually ${Math.round(often)}`, amount: round2(sum - avg), over: true });
    }
  }

  const places = new Map();
  now.filter((t) => !FIXED_COSTS.has(catOf(t.data))).forEach((t) => {
    const k = merchantKey(t.title);
    const p = places.get(k) || { name: t.title, n: 0, total: 0 };
    p.n++;
    p.total += value(t);
    places.set(k, p);
  });
  const top = [...places.values()].filter((p) => p.n >= 6).sort((a, b) => b.total - a.total)[0];
  if (top) out.push({ id: 'place', title: top.name, text: `${top.n} visits this month, ${fmt(top.total / top.n)} each on average`, amount: round2(top.total) });

  const running = subs.filter((s) => s.data.active !== false);
  const by = chargesBySub(subs, txns, settings);
  const month$ = (s) => round2(subPerMonth(s, settings, subScope(s, by.get(s.id))));
  running.forEach((s) => {
    const rise = priceChange(s, by.get(s.id));
    if (rise && rise.to > rise.from) out.push({ id: `rise-${s.id}`, title: s.title, text: `Went up from ${s.data.currency || 'MVR'} ${fmt(rise.from)}. Dropping it saves this a month`, amount: month$(s) });
  });
  const seen = new Map();
  running.forEach((s) => [...servicesOf(s)].slice(0, 1).forEach((k) => seen.set(k, [...(seen.get(k) || []), s])));
  seen.forEach((list, k) => {
    if (list.length < 2) return;
    const cheap = [...list].sort((a, b) => month$(a) - month$(b))[0];
    out.push({ id: `twice-${k}`, title: `${list.length} of ${list[0].title}`, text: 'Do you need them all? Dropping the cheapest saves this a month', amount: month$(cheap) });
  });
  const music = running.filter((s) => MUSIC.some((m) => servicesOf(s).has(m)));
  if (music.length > 1) {
    out.push({ id: 'music', title: music.map((s) => s.title).join(' and '), text: 'Both can play music. Keeping one saves about this a month', amount: Math.min(...music.map(month$)) });
  }
  return { ideas: out, could: round2(out.filter((i) => i.over).reduce((n, i) => n + i.amount, 0)), months: months.length };
}
