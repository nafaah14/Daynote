import { applyCategories, autoCategory, groupOf, placeName, resolveCat } from './categories';
import { DEFAULT_RATES, fmt, monthLabel, mvrOf } from './money';
import { rulesFrom } from './match';
import { readSms } from './parse';

/**
 * Limits to notify about, worked out by the reminder Worker every few minutes: the figures
 * Finance last saved (widget.js), plus the card SMS waiting for review, so a limit is told about
 * when the money goes, not the next time Finance is opened. No screen code: this runs on the server.
 */

/** What was told: { month, limits: { [cat]: { level, amount } } }, one record the Worker keeps. */
export const SENT_TYPE = 'finance.limitsTold';
export const SENT_ID = 'finance-limits-told';

const NEAR = 0.8;
/** The month it is in the Maldives. */
export const monthAt = (iso) => new Date(Date.parse(iso) + 5 * 3600e3).toISOString().slice(0, 7);

/** What the waiting SMS spent this month: [{ cat, mvr }], sorted as Finance will sort them. */
function spentInSms(texts, month, saved, ruleRecs) {
  applyCategories(saved);
  const settings = {
    rates: { ...DEFAULT_RATES, ...(saved.rates || {}) }, userRates: saved.rates || {}, rateBy: saved.rateBy || {}, cards: saved.cards || {},
    placeAlias: saved.placeAlias || {},
  };
  const rules = rulesFrom(ruleRecs);
  const seen = new Set();
  return texts.map(readSms).filter((r) => {
    // A transfer may be to yourself: it counts once you've reviewed it.
    if (!r || r.dir !== 'out' || r.kind === 'transfer' || !r.date.startsWith(month) || seen.has(r.key)) return false;
    seen.add(r.key);
    return true;
  }).map((r) => ({
    cat: resolveCat(autoCategory({ ...r, title: placeName(r.party, settings) }, rules)), mvr: mvrOf(r, settings).value,
  }));
}

const takes = (limit, cat) => limit === 'all' || (limit.startsWith('g-') ? groupOf(cat)?.id === limit : resolveCat(limit) === cat);

/**
 * { alerts: [{ cat, title, body }], sent }. Each limit is told about once at 80% and once when it is
 * passed, a month; changing its amount starts it again.
 */
export function limitAlerts({ figures, settings = {}, rules = [], waiting = [], sent = null, now }) {
  const month = monthAt(now);
  const extra = spentInSms(waiting, month, settings, rules);
  const told = sent?.month === month ? { ...sent.limits } : {};
  const alerts = [];
  figures.limits.forEach((l) => {
    if (!l.cat || !(l.amount > 0)) return;
    // Figures saved last month say nothing about this one.
    const base = figures.month === month ? l.spent : 0;
    const spent = base + extra.filter((x) => takes(l.cat, x.cat)).reduce((n, x) => n + x.mvr, 0);
    const level = spent > l.amount ? 2 : spent >= l.amount * NEAR ? 1 : 0;
    const before = told[l.cat]?.amount === l.amount ? told[l.cat].level : 0;
    if (level <= before) return;
    told[l.cat] = { level, amount: l.amount };
    const name = monthLabel(month, { month: 'long' });
    alerts.push({
      cat: l.cat,
      title: level === 2 ? `${l.name}: over your limit` : `${l.name}: ${Math.floor((spent / l.amount) * 100)}% of your limit`,
      body: level === 2 ? `MVR ${fmt(spent)} spent in ${name}, ${fmt(spent - l.amount)} over ${fmt(l.amount)}.`
        : `MVR ${fmt(spent)} of ${fmt(l.amount)} spent in ${name}. ${fmt(l.amount - spent)} left.`,
    });
  });
  return { alerts, sent: { month, limits: told } };
}
