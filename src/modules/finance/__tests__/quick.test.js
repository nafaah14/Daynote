import { describe, it, expect } from 'vitest';
import { placesFor, usualCat, alreadyThere, methodOf } from '../quick';
import { autoCategory, pickableFor, applyCategories } from '../categories';
import { planImport } from '../match';
import { buildAccounts } from '../balance';
import { readSms } from '../parse';

// Made-up accounts, places and amounts.
const A = 'BML ··5678';
let n = 0;
const txn = (title, d) => ({ id: `q${++n}`, title, data: { dir: 'out', cur: 'MVR', fx: null, kind: 'card', party: title, date: '2026-12-20', account: A, sources: ['statement'], cat: 'other', keys: [`k${n}`], ...d } });
const typed = (title, d) => txn(title, { sources: ['manual'], method: 'card', time: null, ...d });

describe('what quick add offers', () => {
  const ts = [
    txn('Corner Shop', { cat: 'groceries' }), txn('Corner Shop', { cat: 'groceries' }),
    txn('Old Cafe', { date: '2024-01-01' }), txn('Old Cafe', { date: '2024-01-02' }), txn('Old Cafe', { date: '2024-01-03' }),
    txn('Power Co', { kind: 'transfer', cat: 'bills' }), txn('Employer', { dir: 'in', cat: 'salary' }),
  ];
  it('lists places most used first, lately and the same way counting for more', () => {
    expect(placesFor(ts, 'out', 'card', '2026-12-23').map((p) => p.name)).toEqual(['Corner Shop', 'Power Co', 'Old Cafe']);
    expect(placesFor(ts, 'out', 'transfer', '2026-12-23')[0].name).toBe('Power Co');
    expect(placesFor(ts, 'in', 'transfer', '2026-12-23').map((p) => p.name)).toEqual(['Employer']);
  });
  it('gives a place its usual category, else what its name says', () => {
    expect(usualCat(ts, 'corner shop', 'out', {}, 'card')).toBe('groceries');
    expect(usualCat(ts, 'New Pharmacy', 'out', {}, 'card')).toBe('health');
  });
  it('notices one already there', () => {
    const t = [txn('X', { mvr: 45 })];
    expect(alreadyThere(t, { dir: 'out', amount: 45, cur: 'MVR', date: '2026-12-21' }, {})).toBe(t[0]);
    expect(alreadyThere(t, { dir: 'out', amount: 45, cur: 'MVR', date: '2026-12-25' }, {})).toBe(null);
  });
  it('reads how one was paid', () => {
    expect([methodOf({ kind: 'transfer' }), methodOf({ kind: 'card' }), methodOf({ kind: 'card', cur: 'USD' }), methodOf({ kind: 'card', method: 'cash' })])
      .toEqual(['transfer', 'card', 'online', 'cash']);
  });
});

describe('money in', () => {
  it('has its own kinds, and a shop’s rule doesn’t claim what it sends back', () => {
    applyCategories({});
    const inOf = (party, type = '') => autoCategory({ party, type, dir: 'in', kind: 'transfer' }, { 'some shop': 'groceries' });
    expect([inOf('Dhiraagu', 'Dividend'), inOf('Interest Capitalised'), inOf('STELCO SALARY'), inOf('Some Shop'), inOf('A Friend')])
      .toEqual(['returns', 'returns', 'salary', 'income', 'income']);
    expect(autoCategory({ party: 'Salary House', dir: 'out', kind: 'card' })).not.toBe('salary');
    expect(pickableFor('in').map((c) => c.id)).toContain('salary');
    expect(pickableFor('out').map((c) => c.id)).not.toContain('salary');
  });
});

describe('typed first, then the bank shows it', () => {
  const accounts = buildAccounts([], [txn('Seed', { card: '1111', mvr: 1, balance: 10, bank: 'BML' })]);
  const sms = () => readSms('Transaction from 1111 on 20/12/26 at 14:05:00 for MVR45.00 at CORNER SHOP PVT was processed. Reference No:1, Approval Code:2.');
  const row = (d = {}) => ({ key: 'st:BML:Z1', source: 'statement', date: '2026-12-22', book: '2026-12-22', dir: 'out', mvr: 45, cur: 'MVR', fx: null, kind: 'card', type: 'Purchase', party: 'CORNER SHOP PVT', bank: 'BML', account: A, balance: 5, ...d });

  it('joins the SMS, then the statement: one transaction, your name kept', () => {
    const mine = typed('Coffee place', { mvr: 45 });
    const a = planImport([mine], [sms()], { settings: { accounts } });
    expect(a).toMatchObject({ merged: 1, fresh: 0 });
    const after = { ...mine, data: a.update[0].data };
    expect(a.update[0].title).toBe('Coffee place');
    expect(after.data).toMatchObject({ time: '14:05', card: '1111', account: A, sources: ['manual', 'sms'] });
    const b = planImport([after], [row()], { settings: { accounts } });
    expect(b.create).toHaveLength(0);
    expect(b.update[0].data).toMatchObject({ balance: 5, sources: ['manual', 'sms', 'statement'] });
  });

  it('joins one typed in dollars to the MVR the bank took', () => {
    const mine = typed('Netflix', { mvr: null, cur: 'USD', fx: 10, method: 'online' });
    const p = planImport([mine], [row({ mvr: 171.5, party: 'NETFLIX.COM' })], { settings: { accounts } });
    expect(p.create).toHaveLength(0);
    expect(p.update[0].data).toMatchObject({ mvr: 171.5, fx: 10, cur: 'USD' });
  });

  it('leaves another amount, day or account alone', () => {
    const mine = typed('Coffee place', { mvr: 45 });
    expect(planImport([mine], [row({ mvr: 46 })]).create).toHaveLength(1);
    expect(planImport([mine], [row({ account: 'BML ··9999' })]).create).toHaveLength(1);
    expect(planImport([typed('Cash thing', { mvr: 45, kind: 'cash', account: 'Cash' })], [sms()], { settings: { accounts } }).create).toHaveLength(1);
  });
});
