import { describe, it, expect } from 'vitest';
import { widgetFigures } from '../widget';
import { buildAccounts } from '../balance';
import { applyCategories } from '../categories';

// Made-up figures.
const tx = (id, date, dir, mvr, d = {}) => ({ id, title: d.title || id, data: { dir, kind: 'card', party: d.title || id, date, book: date, mvr, cur: 'MVR', fx: null, account: 'MIB ··1000', bank: 'MIB', cat: 'food', sources: ['statement'], ...d } });

describe('the home screen figures', () => {
  applyCategories({});
  const txns = [
    tx('a', '2026-11-28', 'in', 100, { balance: 1000, cat: 'income' }), tx('b', '2026-12-05', 'out', 300, { balance: 700 }),
    tx('n', '2026-11-30', 'out', 200, { title: 'Netflix', cat: 'subscriptions', balance: 1000 }),
  ];
  const settings = { rates: {}, limits: [{ cat: 'food', amount: 500 }, { cat: 'all', amount: 1000 }], accounts: buildAccounts([], txns) };
  const fin = {
    txns, settings, subs: [{ id: 's', title: 'Netflix', data: { amount: 200, currency: 'MVR', cycle: 'monthly', start: '2026-10-31' } }, { id: 'x', title: 'Old', data: { amount: 5, currency: 'USD', active: false } }],
    trips: [{ id: 't', title: 'Trip', data: { from: '2026-12-04', to: '2026-12-08', lines: [{ id: 'l1', name: 'All', amount: 900, cats: [] }] } }],
  };
  const f = widgetFigures(fin, '2026-12-10', '2026-12');

  it('match the page: balance, spent, limits and the trip', () => {
    expect(f).toMatchObject({ month: '2026-12', spent: 300, came: 0, total: 700, oldest: '2026-12-05' });
    expect(f.accounts).toEqual([{ name: 'MIB ··1000', kind: 'bank', cur: 'MVR', balance: 700, mvr: 700, to: '2026-12-05' }]);
    expect(f.limits).toEqual([{ cat: 'food', name: 'Food & drink', spent: 300, amount: 500 }, { cat: 'all', name: 'All spending', spent: 300, amount: 1000 }]);
    expect(f.trip).toMatchObject({ id: 't', spent: 300, planned: 900 });
  });
  it('list the renewals ahead of running subscriptions', () => {
    expect(f.due.map((d) => [d.name, d.at])).toEqual([['Netflix', '2026-12-30'], ['Netflix', '2027-01-30']]);
  });
  it('are plain JSON, the same each time', () => {
    expect(JSON.parse(JSON.stringify(f))).toEqual(f);
    expect(JSON.stringify(widgetFigures(fin, '2026-12-10', '2026-12'))).toBe(JSON.stringify(f));
  });
});
