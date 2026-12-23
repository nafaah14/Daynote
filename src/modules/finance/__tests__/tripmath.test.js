import { describe, it, expect } from 'vitest';
import { members, tripSummary, lineOf, mainTrip, startLines } from '../tripmath';
import { buildAccounts } from '../balance';

// A made-up trip.
let n = 0;
const tx = (date, mvr, cat, d = {}) => ({ id: `p${++n}`, title: `T${n}`, data: { dir: 'out', kind: 'card', date, mvr, cur: 'MVR', fx: null, account: 'A ··1', cat, sources: ['statement'], ...d } });
const before = tx('2026-11-12', 4000, 'travel');
const hotel = tx('2026-12-08', 2000, 'travel');
const doctor = tx('2026-12-11', 1500, 'health');
const food = tx('2026-12-12', 100, 'food');
const bill = tx('2026-12-10', 900, 'bills');
const move = tx('2026-12-09', 500, 'transfers', { ownAuto: true, kind: 'transfer' });
const txns = [before, hotel, doctor, food, bill, move];
const settings = { accounts: buildAccounts([], txns), rates: {} };
const lines = startLines('medical').map((l) => ({ ...l, amount: 1000 }));
const trip = (d = {}) => ({ id: 'x', title: 'Trip', data: { kind: 'medical', from: '2026-12-08', to: '2026-12-16', lines, add: [], drop: [], on: {}, ...d } });

describe('a trip', () => {
  it('counts what you spend on its dates, never a move between your accounts', () => {
    expect(members(trip(), txns).inside.map((t) => t.id)).toEqual([food.id, doctor.id, bill.id, hotel.id]);
  });
  it('takes what you add from before, and leaves what you take out', () => {
    const m = members(trip({ add: [before.id], drop: [bill.id] }), txns);
    expect(m.inside.map((t) => t.id)).toEqual([food.id, doctor.id, hotel.id, before.id]);
    expect(m.out.map((t) => t.id)).toEqual([bill.id]);
  });
  it('puts each on a line by its category, or where you say', () => {
    expect(lineOf(trip(), doctor).name).toBe('Medical');
    expect(lineOf(trip({ on: { [hotel.id]: 'l2' } }), hotel).name).toBe('Hotel');
    expect(lineOf(trip(), bill)).toBe(null);
  });
  it('adds up planned, spent, left and a day there', () => {
    const s = tripSummary(trip({ add: [before.id], on: { [hotel.id]: 'l2' } }), txns, settings);
    expect(s).toMatchObject({ planned: 4000, spent: 8500, left: -4500, other: 900, days: 9, perDay: 500 });
    expect(s.lines.map((l) => l.spent)).toEqual([4000, 2000, 1500, 100]);
  });
  it('shows the one that is on, else the next, else the last', () => {
    const t = (id, from, to) => ({ id, data: { from, to } });
    const all = [t('a', '2026-01-01', '2026-01-05'), t('b', '2026-12-20', '2026-12-30'), t('c', '2027-04-01', '2027-04-09')];
    expect(mainTrip(all, '2026-12-23').id).toBe('b');
    expect(mainTrip(all, '2027-01-02').id).toBe('c');
    expect(mainTrip(all, '2028-01-01').id).toBe('c');
  });
});
