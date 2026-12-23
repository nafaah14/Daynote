import { words, merchantKey } from './categories';
import { rateFor, scopeOf, mvrOf, catOf } from './money';

/**
 * Subscriptions, and which card charges are whose.
 *
 * A charge is a subscription's when the service is the same (banks spell one service many ways)
 * and the price is close: one name at two prices is two subscriptions. What you say wins:
 * `data.add` / `data.drop` are charges put in or taken out, `data.names` other services that
 * are this one, `data.varies` any price, `data.until` the last day of a stopped one.
 */

export const CYCLES = [
  { value: 'monthly', label: 'Monthly', perYear: 12, days: 31 },
  { value: 'yearly', label: 'Yearly', perYear: 1, days: 366 },
  { value: 'quarterly', label: 'Every 3 months', perYear: 4, days: 92 },
  { value: 'weekly', label: 'Weekly', perYear: 52, days: 7 },
];
export const cycleOf = (v) => CYCLES.find((c) => c.value === v) || CYCLES[0];

/** A price further off than this (as a share) is another subscription; card rates and fees stay inside. */
export const PRICE_TOL = 0.25;
/** Charges on no subscription yet: this close in MVR, they are one. */
const GROUP_TOL = 0.12;

const DAY = 86400000;
const isoOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const plusDays = (iso, n) => new Date(Date.parse(iso) + n * DAY).toISOString().slice(0, 10);
const gapDays = (a, b) => (Date.parse(b) - Date.parse(a)) / DAY;
const todayIso = () => isoOf(new Date());
const newest = (a, b) => `${b.data.date}${b.data.time || ''}`.localeCompare(`${a.data.date}${a.data.time || ''}`);

/* ------------------------------- names ---------------------------------- */

const SERVICES = [
  [/ANTHROPIC|CLAUDE/, 'Claude'], [/SPOTIFY/, 'Spotify'], [/NETFLIX/, 'Netflix'], [/YOUTUBE/, 'YouTube'],
  [/GOOGLE ?ONE\b/, 'Google One'], [/OPENAI|CHATGPT/, 'ChatGPT'], [/CLOUDFLARE/, 'Cloudflare'], [/ICLOUD/, 'iCloud'],
  [/APPLE COM/, 'Apple'], [/MICROSOFT/, 'Microsoft'], [/ADOBE/, 'Adobe'], [/GITHUB/, 'GitHub'], [/\bCANVA\b/, 'Canva'],
  [/DISNEY/, 'Disney+'], [/PRIME VIDEO/, 'Prime Video'],
];
const FILLER = new Set(['SUBSCRIPTION', 'SUBS', 'COM', 'WWW', 'BILL', 'PAYMENT']);

/**
 * The service behind a merchant's name: { key, label }. Google Play prints GOOGLE stuck to the
 * app: "Googlespotify Music" is Spotify, "Googlegoogle One" is Google One.
 */
export function serviceOf(name) {
  const w = words(name).trim().replace(/\bGOOGLE(?=[A-Z]{3})/g, '');
  const known = SERVICES.find(([re]) => re.test(w));
  if (known) return { key: known[1].toLowerCase(), label: known[1] };
  const kept = w.split(' ').filter((x) => x && !/\d/.test(x) && !FILLER.has(x)).join(' ');
  const key = merchantKey(kept || w);
  return { key, label: key.replace(/(^|\s)([a-z])/g, (_, a, b) => a + b.toUpperCase()) };
}

/** The services a subscription goes by: its name (or "Find its charges by"), and ones joined to it. */
export const servicesOf = (sub) => new Set([serviceOf(sub.data.match || sub.title).key, ...(sub.data.names || [])].filter(Boolean));

export const isCharge = (t) => t.data.dir === 'out' && t.data.kind === 'card';

function nameFits(sub, services, t) {
  if (services.has(serviceOf(t.data.party).key) || services.has(serviceOf(t.title).key)) return true;
  // Or every word of it is there (the words you typed under "Find its charges by").
  const want = words(sub.data.match || sub.title).trim().split(' ').filter((w) => w.length >= 3);
  const hay = words(`${t.data.party} ${t.title}`);
  return want.length > 0 && want.every((w) => hay.includes(` ${w} `));
}

/* ------------------------------- prices --------------------------------- */

/** A charge's own price in a currency, when the bank gave it (null when only its MVR is known). */
function ownPrice(d, currency) {
  if (currency === 'MVR') return d.fx == null ? d.mvr : null;
  if (d.cur === currency && d.fx != null) return d.fx;
  return currency === 'USD' && d.billed != null ? d.billed : null;
}

/** A charge in a currency: its own price, else worked back from the MVR at that card's rate. */
export function priceIn(d, currency = 'MVR', settings = {}) {
  const own = ownPrice(d, currency);
  if (own != null) return own;
  const { value } = mvrOf(d, settings);
  if (currency === 'MVR') return value || null;
  const rate = rateFor(currency, settings, scopeOf(d));
  return rate && value ? Math.round((value / rate) * 100) / 100 : null;
}

function priceGap(sub, t, settings) {
  if (!sub.data.amount) return 0;
  const p = priceIn(t.data, sub.data.currency || 'MVR', settings);
  return p == null ? Infinity : Math.abs(p - sub.data.amount) / sub.data.amount;
}

/* ---------------------------- whose charge ------------------------------ */

/** Transaction id → the id of the subscription it belongs to: the one you put it in, else the closest in price. */
export function owners(subs, txns, settings = {}) {
  const put = new Map();
  subs.forEach((s) => (s.data.add || []).forEach((id) => put.has(id) || put.set(id, s.id)));
  const list = subs.map((s) => ({ s, services: servicesOf(s), drop: new Set(s.data.drop || []) }));
  const of = new Map();
  txns.forEach((t) => {
    if (put.has(t.id)) { of.set(t.id, put.get(t.id)); return; }
    if (!isCharge(t)) return;
    let best = null;
    list.forEach(({ s, services, drop }) => {
      if (drop.has(t.id) || (s.data.until && t.data.date > s.data.until) || !nameFits(s, services, t)) return;
      const gap = priceGap(s, t, settings);
      if (gap > PRICE_TOL && !s.data.varies) return;
      // One that takes any price only gets what no priced one wants.
      const g = s.data.varies ? PRICE_TOL : gap;
      if (!best || g < best.g || (g === best.g && String(s.id) < String(best.id))) best = { id: s.id, g };
    });
    if (best) of.set(t.id, best.id);
  });
  return of;
}

/** Subscription id → its charges, newest first. */
export function chargesBySub(subs, txns, settings = {}) {
  const of = owners(subs, txns, settings);
  const by = new Map(subs.map((s) => [s.id, []]));
  txns.forEach((t) => by.get(of.get(t.id))?.push(t));
  by.forEach((l) => l.sort(newest));
  return by;
}

/** One subscription's charges, newest first; `subs` are the others that may claim them. */
export const chargesFor = (sub, txns, subs = [], settings = {}) => chargesBySub(
  subs.some((s) => s.id === sub.id) ? subs : [...subs, sub], txns, settings).get(sub.id);

/* ----------------------------- not sorted yet --------------------------- */

/** How often, from the days it was charged on (newest first). */
export function guessCycle(days) {
  const gaps = days.slice(1).map((d, i) => gapDays(d, days[i])).sort((a, b) => a - b);
  const mid = gaps[Math.floor(gaps.length / 2)];
  return !mid ? 'monthly' : mid >= 300 ? 'yearly' : mid >= 75 ? 'quarterly' : mid <= 10 ? 'weekly' : 'monthly';
}

/** The last day anything is known on the account a charge was on: its statement or SMS go this far. */
function knownTo(txns, t) {
  return txns.reduce((m, x) => (x.data.account === t.data.account && x.data.date > m ? x.data.date : m), t.data.date);
}

/** Well past the day its next charge was due, by what is known of that account. */
const overdue = (last, cycle, txns) => gapDays(last.data.date, knownTo(txns, last)) > cycleOf(cycle).days * 1.5 + 5;

const isNot = (settings, service, mvr) => (settings.notSubs || []).some((n) => n.service === service && Math.abs(n.mvr - mvr) <= n.mvr * GROUP_TOL);

/**
 * Charges under Subscriptions that no subscription has, by service and price, latest first:
 * { key, service, name, currency, amount, mvr, last, count, ids, titles, cycle, over }.
 * `over`: no longer charged. Ones you said aren't subscriptions are left out.
 */
export function suggestions(txns, subs, settings = {}) {
  const of = owners(subs, txns, settings);
  const groups = [];
  txns
    .filter((t) => isCharge(t) && catOf(t.data) === 'subscriptions' && !of.has(t.id))
    .sort(newest)
    .forEach((t) => {
      const { key: service, label } = serviceOf(t.data.party || t.title);
      const mvr = mvrOf(t.data, settings).value;
      const g = groups.find((x) => x.service === service && Math.abs(x.mvr - mvr) <= x.mvr * GROUP_TOL);
      if (g) g.charges.push(t);
      else groups.push({ service, name: label || t.title, mvr, charges: [t] });
    });
  return groups.filter((g) => !isNot(settings, g.service, g.mvr)).map(({ charges, ...g }) => {
    // The latest one that says what it cost in its own currency.
    const own = charges.map((t) => t.data).find((d) => (d.fx != null && d.cur !== 'MVR') || d.billed != null);
    const currency = own ? (own.fx != null ? own.cur : 'USD') : 'MVR';
    const cycle = guessCycle(charges.map((t) => t.data.date));
    return {
      ...g, key: `${g.service}|${charges[0].id}`, currency, amount: own ? own.fx ?? own.billed : g.mvr,
      last: charges[0].data.date, count: charges.length, ids: charges.map((t) => t.id), account: charges[0].data.account,
      titles: [...new Set(charges.map((t) => t.title))], cycle, over: overdue(charges[0], cycle, txns),
    };
  });
}

/* ------------------------------ renewals -------------------------------- */

/** Add one cycle to a day, keeping the day of the month (31 Jan → 28 Feb → 31 Mar). */
function step(iso, cyc, anchorDay) {
  const [y, m, d] = iso.split('-').map(Number);
  if (cyc === 'weekly') return isoOf(new Date(y, m - 1, d + 7));
  const months = cyc === 'yearly' ? 12 : cyc === 'quarterly' ? 3 : 1;
  const last = new Date(y, m - 1 + months + 1, 0).getDate();
  return isoOf(new Date(y, m - 1 + months, Math.min(anchorDay || d, last)));
}

/** The next renewal on or after `today`, from the day it started / last renewed. */
export function nextRenewal(sub, today = todayIso()) {
  const start = sub.data.start;
  if (!start) return null;
  const anchor = Number(start.slice(8, 10));
  let at = start;
  for (let i = 0; at < today && i < 600; i++) at = step(at, sub.data.cycle, anchor);
  return at;
}

/** The next renewal after its last charge, or from the day you gave when that is later. */
export function renewalOf(sub, charges = [], today = todayIso()) {
  const last = charges[0]?.data.date;
  if (!last || last < (sub.data.start || '')) return nextRenewal(sub, today);
  return nextRenewal({ data: { ...sub.data, start: last } }, last >= today ? plusDays(last, 1) : today);
}

/** The day of its last charge, when the next one should be on its account by now and isn't. */
export const quietSince = (sub, charges, txns) => (charges.length && overdue(charges[0], sub.data.cycle, txns) ? charges[0].data.date : null);

/** Its price changed: { from, to }, by what the last charges cost in its own currency. */
export function priceChange(sub, charges) {
  if (sub.data.varies) return null;
  const seen = charges.map((t) => ownPrice(t.data, sub.data.currency || 'MVR')).filter((p) => p != null);
  // MVR moves a little with the bank's rate; a price in its own currency doesn't.
  const least = (sub.data.currency || 'MVR') === 'MVR' ? 0.05 : 0.01;
  const from = seen.slice(1, 4).find((p) => Math.abs(p - seen[0]) > seen[0] * least);
  return from == null ? null : { from, to: seen[0] };
}

/* -------------------------------- cost ---------------------------------- */

/** The card / bank it is charged on: the one you picked, else its latest charge's. */
export const subScope = (sub, charges = []) => sub.data.scope || scopeOf(charges[0]?.data) || null;

/** The subscription's amount in MVR, and the rate used (null for MVR): that card's rate. */
export function subMvr(sub, settings, scope = sub.data.scope || null) {
  const { amount, currency } = sub.data;
  if (!currency || currency === 'MVR') return { value: amount || 0, rate: null };
  const rate = rateFor(currency, settings, scope);
  return { value: rate ? Math.round((amount || 0) * rate * 100) / 100 : 0, rate };
}

/** What it costs a month, in MVR. */
export const subPerMonth = (sub, settings, scope) => (subMvr(sub, settings, scope).value * cycleOf(sub.data.cycle).perYear) / 12;

/* ------------------------------ changes --------------------------------- */

const union = (...lists) => [...new Set(lists.flat())];

/**
 * Its data with the charges it has now kept, whatever changes next: a new price, name or
 * end day must not let go of its history.
 */
export const keeping = (sub, charges) => ({ ...sub.data, add: union(sub.data.add || [], charges.map((t) => t.id)) });

/**
 * "Same one": a group from To sort joins a subscription. A later price becomes its price, so
 * the next charge finds it.
 */
export function joined(sub, charges, g, settings) {
  const data = { ...keeping(sub, charges), names: union(sub.data.names || [], [g.service]) };
  data.add = union(data.add, g.ids);
  data.drop = (data.drop || []).filter((id) => !g.ids.includes(id));
  if (g.last > (charges[0]?.data.date || '')) {
    const cur = data.currency || 'MVR';
    const rate = rateFor(cur, settings, subScope(sub, charges));
    const price = g.currency === cur ? g.amount : rate ? Math.round((g.mvr / rate) * 100) / 100 : null;
    if (price) data.amount = price;
    // Charged again after you stopped it: running.
    if (data.until && g.last > data.until) Object.assign(data, { active: true, until: null });
  }
  return data;
}

/** Two subscriptions that are one: the kept one with the other's charges and names. */
export const merged = (keep, keepCharges, other, otherCharges) => {
  const data = keeping(keep, keepCharges);
  return {
    ...data, add: union(data.add, other.data.add || [], otherCharges.map((t) => t.id)), names: union(data.names || [], [...servicesOf(other)]),
  };
};
