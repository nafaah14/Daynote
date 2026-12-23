import { useEffect } from 'react';
import { monthSummary, thisMonth } from './money';
import { positions, nowParts, addDays } from './balance';
import { chargesBySub, renewalOf, nextRenewal, subMvr, subScope } from './subs';
import { limitsOf } from './savemath';
import { tripSummary, mainTrip } from './tripmath';
import { CAT, GROUPS } from './categories';
import { WIDGET } from './store';

/**
 * The figures for the phone's home screen (Glass Launcher), as one `finance.widget` record: the
 * launcher draws these and works nothing out itself, so it never disagrees with this page.
 * Money is in MVR unless a `cur` says otherwise.
 */

/** Renewals are listed this far ahead, so the widget stays right between visits here. */
const AHEAD = 70;
const round2 = (n) => Math.round((n || 0) * 100) / 100;
const nameOf = (cat) => (cat === 'all' ? 'All spending' : cat.startsWith('g-') ? GROUPS.find((g) => g.id === cat)?.label || 'Group' : CAT[cat]?.label || 'Other');

function renewals(fin, today) {
  const by = chargesBySub(fin.subs, fin.txns, fin.settings);
  const end = addDays(today, AHEAD);
  return fin.subs.filter((s) => s.data.active !== false).flatMap((s) => {
    const charges = by.get(s.id);
    const mvr = round2(subMvr(s, fin.settings, subScope(s, charges)).value);
    const out = [];
    // The day it falls on is kept (31 → 28 → 31), stepping on from each renewal.
    const start = renewalOf(s, charges, today);
    for (let at = start; at && at <= end && out.length < 12; at = nextRenewal({ data: { ...s.data, start } }, addDays(at, 1))) {
      out.push({ name: s.title, cur: s.data.currency || 'MVR', price: round2(s.data.amount), mvr, at });
    }
    return out;
  }).sort((a, b) => a.at.localeCompare(b.at) || a.name.localeCompare(b.name)).slice(0, 24);
}

export function widgetFigures(fin, today = nowParts().date, month = thisMonth()) {
  const pos = positions(fin.settings.accounts, fin.txns, fin.settings, null, today);
  const s = monthSummary(fin.txns, month, fin.settings);
  const known = pos.accounts.filter((a) => a.balance != null);
  const trip = mainTrip(fin.trips, today);
  const near = trip?.data.from && trip.data.from <= addDays(today, 60) && (trip.data.to || trip.data.from) >= addDays(today, -14);
  const t = near ? tripSummary(trip, fin.txns, fin.settings) : null;
  return {
    v: 1, month, spent: round2(s.spent), came: round2(s.income),
    total: known.length ? pos.total : null,
    // How far back the oldest statement stops: the balance is only as sure as that.
    oldest: known.map((a) => a.statementTo).filter(Boolean).sort()[0] || null,
    accounts: known.map((a) => ({ name: a.name, kind: a.kind, cur: a.currency, balance: a.balance, mvr: round2(a.mvr), to: a.statementTo })),
    due: renewals(fin, today),
    limits: limitsOf(fin.settings.limits, fin.txns, month, fin.settings).map((l) => ({ name: nameOf(l.cat), spent: l.spent, amount: l.amount })),
    trip: t && { id: trip.id, name: trip.title, from: trip.data.from, to: trip.data.to || trip.data.from, spent: round2(t.spent), planned: round2(t.planned) },
  };
}

const OPENED = new Date().toISOString();

/** Keeps the record up to date while Finance is open: a moment after a change, only when a figure moved. */
export function useWidgetFigures(fin) {
  useEffect(() => {
    const { repo } = fin;
    // Never from a part-read copy: after this session's first sync.
    if (!fin.txns.length || (repo.cloud && (repo.syncing || !(repo.lastSyncedAt > OPENED)))) return undefined;
    const timer = setTimeout(() => {
      const data = widgetFigures(fin);
      const rec = fin.widgetRec;
      if (rec && JSON.stringify(rec.data) === JSON.stringify(data)) return;
      if (rec) repo.update(rec.id, { data });
      else repo.create(WIDGET, { title: 'Finance figures for the home screen', data });
    }, 1500);
    return () => clearTimeout(timer);
  }, [fin]);
}
