import { describe, it, expect } from 'vitest';
import { EMPTY, select, group, totals, chart, rangeOf, isAbroad, exportRows } from '../report';
import { buildAccounts } from '../balance';

// Made-up transactions.
let n = 0;
const tx = (title, date, mvr, d = {}) => ({ id: `r${++n}`, title, data: { dir: 'out', kind: 'card', party: title, date, mvr, cur: 'MVR', fx: null, account: 'A ··1', cat: 'groceries', sources: ['statement'], ...d } });
const ts = [
  tx('Shop One', '2026-12-02', 100), tx('Shop One', '2026-11-03', 300), tx('Shop Two', '2026-12-05', 50, { account: 'B ··2' }),
  tx('Netflix', '2026-12-06', 200, { cur: 'GBP', fx: 9.99, cat: 'subscriptions' }), tx('Salary', '2026-12-01', 5000, { dir: 'in', cat: 'salary', kind: 'transfer' }),
  tx('Mine', '2026-12-03', 900, { ownAuto: true, kind: 'transfer' }), tx('Old', '2025-05-01', 10),
];
const settings = { accounts: buildAccounts([], ts), rates: {} };
const today = '2026-12-23';
const pick = (f) => select(ts, { ...EMPTY, ...f }, settings, today);

describe('reports', () => {
  it('covers the days asked for', () => {
    expect(rangeOf({ when: 'last' }, today)).toEqual(['2026-11-01', '2026-11-30']);
    expect(rangeOf({ when: 'm3' }, today)).toEqual(['2026-10-01', today]);
    expect(rangeOf({ when: 'lastyear' }, today)).toEqual(['2025-01-01', '2025-12-31']);
    expect(rangeOf({ when: 'month' }, '2027-02-10')).toEqual(['2027-02-01', '2027-02-28']);
  });
  it('narrows by place, account, category, amount and abroad, counted money only', () => {
    expect(pick({}).map((t) => t.title).sort()).toEqual(['Netflix', 'Shop One', 'Shop One', 'Shop Two']);
    expect(pick({ dir: 'in' }).map((t) => t.title)).toEqual(['Salary']);
    expect(pick({ places: ['shop one', 'shop two'], accounts: ['B ··2'] }).map((t) => t.title)).toEqual(['Shop Two']);
    expect(pick({ where: 'intl' }).map((t) => t.title)).toEqual(['Netflix']);
    expect(pick({ min: '100', max: '200' }).map((t) => t.title).sort()).toEqual(['Netflix', 'Shop One']);
    expect(pick({ q: 'two' })).toHaveLength(1);
    expect(isAbroad(tx('Corner', '2026-12-01', 1, { raw: 'Somewhere US US 261216' }))).toBe(true);
    expect(isAbroad(tx('Corner', '2026-12-01', 1, { raw: 'MALE MV MV 261216' }))).toBe(false);
  });
  it('groups and totals', () => {
    const list = pick({});
    expect(group(list, 'place', settings)[0]).toMatchObject({ label: 'Shop One', count: 2, total: 400, avg: 200 });
    expect(group(list, 'month', settings).map((r) => r.total)).toEqual([350, 300]);
    expect(totals(list, EMPTY, settings, today)).toMatchObject({ total: 650, count: 4, biggest: 300, months: 6 });
    expect(exportRows(pick({ where: 'intl' }), settings)[0]).toMatchObject({ currency: 'GBP', amount: 9.99, mvr: 200 });
  });
  it('charts by month split by account, or by place when comparing', () => {
    const c = chart(pick({}), EMPTY, settings, today);
    expect([c.unit, c.buckets.length, c.series.map((s) => s.slot)]).toEqual(['month', 6, [0, 1]]);
    const d = chart(pick({ places: ['shop one', 'shop two'] }), { ...EMPTY, places: ['shop one', 'shop two'] }, settings, today);
    expect(d.series.map((s) => s.label)).toEqual(['Shop One', 'Shop Two']);
    expect(chart(pick({ when: 'month' }), { ...EMPTY, when: 'month' }, settings, today).unit).toBe('day');
  });
});
