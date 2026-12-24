import { merchantKey, words, CAT, resolveCat } from './categories';
import { countedOf, counts, catOf, mvrOf, monthLabel, shortDay } from './money';
import { keyOf } from './balance';
import { methodOf, METHODS } from './quick';
import { serviceOf } from './subs';

/**
 * Reports: your transactions narrowed by any mix of dates, places, accounts, categories and
 * how they were paid, then grouped and drawn. Only counted money, as on the Summary.
 */

export const EMPTY = { dir: 'out', when: 'm6', from: '', to: '', places: [], accounts: [], cats: [], where: 'all', method: '', min: '', max: '', q: '', trip: '' };

export const WHENS = [
  { id: 'month', label: 'This month' }, { id: 'last', label: 'Last month' }, { id: 'm3', label: 'Last 3 months' },
  { id: 'm6', label: 'Last 6 months' }, { id: 'year', label: 'This year' }, { id: 'lastyear', label: 'Last year' },
  { id: 'all', label: 'Everything' }, { id: 'custom', label: 'Between two dates' },
];

const iso = (y, m, d) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);

/** The first and last day a report covers ('' = open). */
export function rangeOf(f, today) {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7)) - 1;
  switch (f.when) {
    case 'month': return [iso(y, m, 1), iso(y, m + 1, 0)];
    case 'last': return [iso(y, m - 1, 1), iso(y, m, 0)];
    case 'm3': return [iso(y, m - 2, 1), today];
    case 'm6': return [iso(y, m - 5, 1), today];
    case 'year': return [`${y}-01-01`, today];
    case 'lastyear': return [`${y - 1}-01-01`, `${y - 1}-12-31`];
    case 'custom': return [f.from, f.to];
    default: return ['', ''];
  }
}

/** Services billed from abroad whatever the statement shows (MIB prints only MVR). */
const ABROAD = new Set(['google one', 'spotify', 'netflix', 'youtube', 'claude', 'chatgpt', 'cloudflare', 'icloud', 'apple', 'microsoft', 'adobe', 'github', 'canva', 'disney+', 'prime video']);

/** Charged in another currency, or by a company abroad. */
export function isAbroad(t) {
  const d = t.data;
  if (d.cur && d.cur !== 'MVR' && d.fx != null) return true;
  if (ABROAD.has(serviceOf(d.party || t.title).key) || ABROAD.has(serviceOf(t.title).key)) return true;
  // The card network ends a shop's line with its country: "Los Gatos GB GB 261216".
  return d.kind === 'card' && /\b(US|GB|IN|LK|SG|MY|AE|TH|IE|NL|AU|HK)\b(\s+\d{6})?\s*$/.test(d.raw || '');
}

export const accountName = (d, ctx) => ctx.byKey.get(keyOf(d, ctx))?.name || d.account || 'No account';

/** The transactions a report is about, newest first. */
export function select(txns, f, settings, today) {
  const [from, to] = rangeOf(f, today);
  const places = new Set(f.places);
  const accounts = new Set(f.accounts);
  const cats = new Set(f.cats);
  const want = words(f.q).trim();
  const min = f.min === '' ? null : Number(f.min);
  const max = f.max === '' ? null : Number(f.max);
  return txns.filter((t) => {
    const d = t.data;
    if (d.dir !== f.dir || !counts(d) || (from && d.date < from) || (to && d.date > to)) return false;
    if (places.size && !places.has(merchantKey(t.title))) return false;
    if (accounts.size && !accounts.has(keyOf(d, settings.accounts))) return false;
    if (cats.size && !cats.has(catOf(d))) return false;
    if (f.where !== 'all' && isAbroad(t) !== (f.where === 'intl')) return false;
    if (f.method && methodOf(d) !== f.method) return false;
    const { value } = countedOf(d, settings);
    if ((min != null && value < min) || (max != null && value > max)) return false;
    return !want || words(`${t.title} ${d.party} ${d.note}`).includes(` ${want}`);
  });
}

export const GROUPS_BY = [
  { id: 'month', label: 'Month' }, { id: 'day', label: 'Day' }, { id: 'place', label: 'Place' },
  { id: 'category', label: 'Category' }, { id: 'account', label: 'Account' }, { id: 'currency', label: 'Currency' }, { id: 'method', label: 'How' },
];

function keyFor(t, by, ctx) {
  const d = t.data;
  if (by === 'month') return [d.date.slice(0, 7), monthLabel(d.date.slice(0, 7), { month: 'short', year: 'numeric' })];
  if (by === 'day') return [d.date, `${shortDay(d.date)} ${d.date.slice(0, 4)}`];
  if (by === 'place') return [merchantKey(t.title), t.title];
  if (by === 'category') return [catOf(d), CAT[resolveCat(catOf(d))]?.label || 'Other'];
  if (by === 'account') return [keyOf(d, ctx) || 'none', accountName(d, ctx)];
  if (by === 'currency') { const c = d.fx != null && d.cur !== 'MVR' ? d.cur : 'MVR'; return [c, c]; }
  const m = methodOf(d) || 'other';
  return [m, METHODS.find((x) => x.id === m)?.label || 'Other'];
}

/** Rows of a table: { key, label, count, total, avg }. Months and days run in order, the rest by size. */
export function group(list, by, settings) {
  const map = new Map();
  list.forEach((t) => {
    const [key, label] = keyFor(t, by, settings.accounts);
    const g = map.get(key) || { key, label, count: 0, total: 0 };
    g.count++;
    g.total += countedOf(t.data, settings).value;
    map.set(key, g);
  });
  const rows = [...map.values()].map((g) => ({ ...g, avg: g.total / g.count }));
  return rows.sort(by === 'month' || by === 'day' ? (a, b) => b.key.localeCompare(a.key) : (a, b) => b.total - a.total);
}

export function totals(list, f, settings, today) {
  const values = list.map((t) => countedOf(t.data, settings).value);
  const total = values.reduce((a, b) => a + b, 0);
  let [from, to] = rangeOf(f, today);
  if (!from) from = list.reduce((m, t) => (!m || t.data.date < m ? t.data.date : m), '');
  if (!to || to > today) to = today;
  const months = from ? Math.max(1, (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7)) + 1) : 1;
  return { total, count: list.length, perMonth: total / months, months, biggest: values.length ? Math.max(...values) : 0 };
}

const DAY = 86400000;
/** Every step from `from` to `to`, by day, month or year. */
function steps(from, to, unit) {
  const out = [];
  if (unit === 'day') {
    for (let t = Date.parse(from); t <= Date.parse(to) && out.length < 400; t += DAY) out.push(new Date(t).toISOString().slice(0, 10));
  } else if (unit === 'month') {
    let y = Number(from.slice(0, 4)); let m = Number(from.slice(5, 7));
    while (`${y}-${String(m).padStart(2, '0')}` <= to.slice(0, 7)) { out.push(`${y}-${String(m).padStart(2, '0')}`); m++; if (m > 12) { m = 1; y++; } }
  } else for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) out.push(String(y));
  return out;
}

/** Series a chart can tell apart by colour; more are folded into Other. */
export const MAX_SERIES = 4;

/**
 * Stacked columns over time: { unit, buckets: [key], series: [{ key, label, slot, values }] }.
 * Split by place when you compare two or more places, else by account. A series keeps the colour
 * of its place in your own list (slot), whatever is bigger this time.
 */
export function chart(list, f, settings, today) {
  if (!list.length) return null;
  let [from, to] = rangeOf(f, today);
  if (!from) from = list.reduce((m, t) => (!m || t.data.date < m ? t.data.date : m), '');
  if (!to || to > today) to = today;
  const days = (Date.parse(to) - Date.parse(from)) / DAY;
  const unit = days <= 62 ? 'day' : days <= 750 ? 'month' : 'year';
  const buckets = steps(from, to, unit);
  const at = new Map(buckets.map((b, i) => [b, i]));
  const ctx = settings.accounts;
  const byPlace = f.places.length > 1;
  const ident = (t) => (byPlace ? merchantKey(t.title) : keyOf(t.data, ctx) || 'none');
  const order = byPlace ? f.places : ctx.list.map((a) => a.key);
  const used = new Map();
  list.forEach((t) => {
    const key = ident(t);
    const s = used.get(key) || { key, label: byPlace ? t.title : accountName(t.data, ctx), total: 0, values: buckets.map(() => 0) };
    const i = at.get(t.data.date.slice(0, unit === 'day' ? 10 : unit === 'month' ? 7 : 4));
    const v = countedOf(t.data, settings).value;
    if (i != null) s.values[i] += v;
    s.total += v;
    used.set(key, s);
  });
  const rank = (k) => (order.indexOf(k) < 0 ? 99 : order.indexOf(k));
  const all = [...used.values()].sort((a, b) => rank(a.key) - rank(b.key) || b.total - a.total);
  const kept = all.slice(0, MAX_SERIES).map((s, i) => ({ ...s, slot: rank(s.key) < MAX_SERIES ? rank(s.key) : i }));
  // Two series never share a colour.
  const taken = new Set();
  kept.forEach((s) => { while (taken.has(s.slot)) s.slot = (s.slot + 1) % MAX_SERIES; taken.add(s.slot); });
  const rest = all.slice(MAX_SERIES);
  if (rest.length) kept.push({ key: 'other', label: `${rest.length} more`, slot: -1, values: buckets.map((_, i) => rest.reduce((n, s) => n + s.values[i], 0)) });
  return { unit, buckets, series: kept };
}

/** Rows for the Excel export: one per transaction. */
export const exportRows = (list, settings) => list.map((t) => {
  const d = t.data;
  return {
    date: d.date, place: t.title, category: CAT[catOf(d)]?.label || 'Other', account: accountName(d, settings.accounts),
    how: METHODS.find((m) => m.id === methodOf(d))?.label || '', currency: d.fx != null && d.cur !== 'MVR' ? d.cur : 'MVR',
    amount: d.fx != null && d.cur !== 'MVR' ? d.fx : mvrOf(d, settings).value, mvr: mvrOf(d, settings).value, note: d.note || '',
  };
});
