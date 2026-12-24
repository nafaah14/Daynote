import { describe, it, expect } from 'vitest';
import { financeFrom } from '../load';
import { monthSummary, counts, leftOutWhy } from '../money';
import { saveSplit } from '../store';
import { paybacksFor, splittable } from '../split';

/** Made-up records. */
const txn = (id, dir, mvr, party, day, more = {}) => ({
  id, type: 'finance.txn', title: party, createdAt: day, updatedAt: day, deletedAt: null,
  data: { date: day, dir, mvr, cur: 'MVR', fx: null, party, kind: 'card', account: 'BML ··1111', bank: 'BML', cat: dir === 'in' ? 'income' : 'food', sources: ['manual'], keys: [id], note: '', ...more },
});
const load = (recs) => {
  const all = new Map(recs.map((r) => [r.id, r]));
  const repo = { bulkWrite: async (l) => l.forEach((r) => all.set(r.id, r)) };
  return { read: () => ({ repo, ...financeFrom([...all.values()]) }) };
};
const sum = (fin) => monthSummary(fin.txns, '2026-03', fin.settings);
const one = (fin, id) => fin.txns.find((t) => t.id === id).data;
const base = () => [
  txn('bill', 'out', 900, 'Sample Cafe', '2026-03-05'),
  txn('a', 'in', 300, 'Friend A', '2026-03-06', { kind: 'transfer' }),
  txn('b', 'in', 295, 'Friend B', '2026-03-09', { kind: 'transfer' }),
];

describe('split bills and paying for someone', () => {
  it('counts only your share, and the money back as neither spending nor income', async () => {
    const store = load(base());
    await saveSplit(store.read(), store.read().txns.find((t) => t.id === 'bill'), 'share', ['a', 'b']);
    const fin = store.read();
    expect(sum(fin)).toMatchObject({ spent: 305, income: 0 });
    expect(one(fin, 'bill').backMvr).toBe(595);
    expect(leftOutWhy(one(fin, 'a'))).toBe('paid you back');
  });

  it('counts nothing when you paid for someone, even if less comes back', async () => {
    const store = load(base());
    await saveSplit(store.read(), store.read().txns.find((t) => t.id === 'bill'), 'theirs', ['a']);
    const fin = store.read();
    expect(sum(fin)).toMatchObject({ spent: 0, income: 295 });
    expect(counts(one(fin, 'bill'))).toBe(false);
  });

  it('lets one transfer pay back several payments, and drop one again', async () => {
    const store = load([...base(), txn('taxi', 'out', 100, 'Sample Taxi', '2026-03-05'), txn('c', 'in', 1100, 'Friend C', '2026-03-10', { kind: 'transfer' })]);
    const get = (id) => store.read().txns.find((t) => t.id === id);
    await saveSplit(store.read(), [get('bill'), get('taxi')], 'theirs', ['c']);
    expect(one(store.read(), 'c')).toMatchObject({ paysFor: ['bill', 'taxi'], myMvr: 100 });
    expect(one(store.read(), 'bill').myMvr).toBe(0);
    expect(one(store.read(), 'taxi').backMvr).toBe(200);
    await saveSplit(store.read(), [get('bill')], 'share', ['c'], ['taxi']);
    expect(one(store.read(), 'c')).toMatchObject({ paysFor: 'bill', myMvr: 200 });
  });

  it('counts what is paid back beyond the bill as money in, and undo puts it all back', async () => {
    const store = load([...base(), txn('c', 'in', 400, 'Friend C', '2026-03-10', { kind: 'transfer' })]);
    const bill = () => store.read().txns.find((t) => t.id === 'bill');
    await saveSplit(store.read(), bill(), 'share', ['a', 'b', 'c']);
    expect(sum(store.read())).toMatchObject({ spent: 0, income: 95 });
    await saveSplit(store.read(), bill(), null, []);
    expect(sum(store.read())).toMatchObject({ spent: 900, income: 995 });
  });

  it('takes an advance that came first, and what you sent back of it later', async () => {
    const store = load([txn('advance', 'in', 1000, 'Company', '2026-03-01', { kind: 'transfer' }),
      txn('spent', 'out', 700, 'Sample Shop', '2026-03-03'), txn('returned', 'out', 300, 'Company', '2026-03-20')]);
    const get = (id) => store.read().txns.find((t) => t.id === id);
    await saveSplit(store.read(), [get('spent')], 'theirs', ['advance']);
    expect(paybacksFor(store.read().txns, get('returned')).map((t) => t.id)).toContain('advance');
    expect(splittable(store.read().txns, '2026-03-01').map((t) => t.id)).toContain('returned');
    await saveSplit(store.read(), [get('returned')], 'theirs', ['advance']);
    expect(sum(store.read())).toMatchObject({ spent: 0, income: 0 });
  });
});
