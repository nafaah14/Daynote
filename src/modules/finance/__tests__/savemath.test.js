import { describe, it, expect } from 'vitest';
import { goalsOf, savedTotals, limitsOf, usual, ideas } from '../savemath';
import { buildAccounts } from '../balance';
import { applyCategories } from '../categories';

// Made-up spending and savings.
let n = 0;
const tx = (date, mvr, cat, d = {}) => ({ id: `s${++n}`, title: d.title || `P${n}`, data: { dir: 'out', kind: 'card', party: d.title || '', date, mvr, cur: 'MVR', fx: null, account: 'A ··1', cat, sources: ['statement'], ...d } });
const settings = { rates: {} };
const txns = [
  tx('2026-09-05', 1000, 'food'), tx('2026-10-05', 900, 'food'), tx('2026-11-05', 1100, 'food'), tx('2026-12-05', 1800, 'food'),
  tx('2026-09-01', 5000, 'rent'), tx('2026-12-01', 9000, 'rent'), tx('2026-12-02', 999, 'food', { ownAuto: true }),
];

describe('limits', () => {
  applyCategories({});
  it('knows what is usual and marks near and over', () => {
    expect(usual('food', txns, '2026-12', settings)).toBe(1000);
    expect(usual('food', txns, '2026-09', settings)).toBe(null);
    const [a, b, c] = limitsOf([{ cat: 'food', amount: 1700 }, { cat: 'all', amount: 12000 }, { cat: 'groceries', amount: 100 }], txns, '2026-12', settings);
    expect([a.level, b.level, b.spent, c.level]).toEqual(['over', 'near', 10800, 'ok']);
  });
});

describe('ideas', () => {
  it('says which category runs over, leaving rent alone', () => {
    const r = ideas({ txns, subs: [], settings, month: '2026-12' });
    expect(r.ideas.map((i) => [i.id, i.amount])).toEqual([['cat-food', 800]]);
    expect(r).toMatchObject({ could: 800, months: 3 });
  });
  it('notices a price rise and two of one service', () => {
    const c = (date, fx) => tx(date, fx * 15.42, 'subscriptions', { title: 'Spotify', cur: 'USD', fx });
    const subs = [{ id: 'a', title: 'Spotify', data: { amount: 6, currency: 'USD', cycle: 'monthly' } }, { id: 'b', title: 'Spotify', data: { amount: 20, currency: 'USD', cycle: 'monthly' } }];
    const r = ideas({ txns: [c('2026-12-10', 6), c('2026-11-10', 5)], subs, settings, month: '2026-12' });
    expect(r.ideas.map((i) => i.id)).toEqual(['rise-a', 'twice-spotify', 'music']);
    expect(r.could).toBe(0);
  });
});

describe('goals', () => {
  const st = (date, dir, mvr, balance) => tx(date, mvr, 'transfers', { account: 'S ··2', dir, balance, book: date });
  const all = [st('2026-08-30', 'in', 1000, 10000), st('2026-09-10', 'in', 3000, 13000), st('2026-10-10', 'in', 3000, 16000), st('2026-11-10', 'in', 3000, 19000), st('2026-12-10', 'in', 3000, 22000)];
  const ctx = buildAccounts([], all);
  const goals = [
    { id: 'g1', title: 'Fund', data: { account: 'S ··2', target: 40000 } },
    { id: 'g2', title: 'Cash at home', data: { account: null, saved: 3000, target: 5000, by: '2027-02', log: [{ date: '2026-12-02', amount: 500 }] } },
  ];
  it('reads an account or what you typed, with a pace and a date', () => {
    const [a, b] = goalsOf(goals, ctx, all, settings, '2026-12-23');
    expect(a).toMatchObject({ saved: 22000, left: 18000, grew: 3000, pace: 3000, reach: '2027-06' });
    expect(b).toMatchObject({ saved: 3000, left: 2000, grew: 500, need: 1000 });
    expect(savedTotals([a, b], ctx, all, settings, '2026-12-23')).toEqual({ saved: 25000, aside: 3500 });
  });
});
