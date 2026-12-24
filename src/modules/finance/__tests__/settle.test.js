import { describe, it, expect } from 'vitest';
import { financeFrom, plan } from '../load.js';
import { movesOf, positions } from '../balance.js';
import { unsettled, statementGaps, strays, checkBooks } from '../settle.js';
import { digest, usable } from '../../../../functions/_lib/financeCheck.js';

// Made-up accounts and amounts.
const A = 'MIB ··1000';
const B = 'BML ··2000';
const K = 'Card ··3456';
let n = 0;
const txn = (account, date, dir, mvr, more = {}) => ({
  id: `t${(n += 1)}`, type: 'finance.txn', title: more.party || 'SOMEONE', deletedAt: null, createdAt: `${date}T00:00:00Z`, updatedAt: `${date}T00:00:00Z`,
  data: { date, book: date, time: null, dir, mvr, cur: 'MVR', fx: null, kind: 'transfer', type: 'Transfer', party: 'SOMEONE', account, bank: account.slice(0, 3), card: null, balance: null, seq: n, sources: ['statement'], keys: [`k${n}`], own: null, ownAuto: false, skip: false, ...more },
});
const settings = { id: 's', type: 'finance.settings', title: 'Finance settings', deletedAt: null, createdAt: '', updatedAt: '', data: { ownNames: ['SAMPLE PERSON'] } };
const card = { id: 'c', type: 'finance.account', title: 'Card', deletedAt: null, createdAt: '', updatedAt: '', data: { key: K, kind: 'card', bank: 'BML', last4: '3456', anchor: { date: '2026-12-01', time: '00:00', at: '2026-12-01T00:00:00Z', balance: -2000 } } };
/** As the app leaves them: own transfers worked out and stored. */
const worked = (recs) => {
  const fin = financeFrom(recs);
  const by = new Map(recs.map((r) => [r.id, r]));
  plan(fin, []).update.forEach((u) => by.set(u.id, { ...by.get(u.id), data: u.data }));
  return financeFrom([...by.values()]);
};

describe('the finance rule', () => {
  it('finds the other side of your own transfer even without your name on it', () => {
    const fin = worked([settings,
      txn(A, '2026-12-05', 'out', 800, { party: 'SAMPLE PERSON', balance: 200 }),
      txn(B, '2026-12-05', 'in', 800, { party: 'BLAZ123', balance: 900 })]);
    expect(movesOf(fin.settings.accounts, fin.txns)).toMatchObject([{ from: A, to: B, both: true }]);
    expect(unsettled(fin)).toEqual([]);
  });

  it('keeps one whose other account isn’t known, until it is said', () => {
    const one = txn(A, '2026-12-05', 'out', 800, { party: 'SAMPLE PERSON', balance: 200 });
    expect(unsettled(worked([settings, one]))).toMatchObject([{ why: 'which', from: A, to: null }]);
    expect(unsettled(worked([settings, { ...one, data: { ...one.data, own: true, other: 'outside' } }]))).toEqual([]);
  });

  it('asks when the other account’s statement doesn’t show it', () => {
    const fin = worked([settings,
      txn(B, '2026-12-01', 'in', 100, { balance: 100 }), txn(B, '2026-12-20', 'out', 10, { balance: 90, kind: 'card' }),
      txn(A, '2026-12-05', 'out', 800, { own: true, other: B, balance: 200 })]);
    expect(unsettled(fin)).toMatchObject([{ why: 'missing', to: B }]);
  });

  it('pays a card on both, also when its statement doesn’t show the payment yet', () => {
    const fin = worked([card,
      txn(B, '2026-12-08', 'out', 500, { type: 'Credit Card Payment', party: 'Credit Card Payment', kind: 'card', balance: 100 }),
      txn(K, '2026-12-10', 'out', 100, { kind: 'card', balance: -2100 })]);
    const p = positions(fin.settings.accounts, fin.txns, fin.settings, null, '2026-12-11');
    expect(p.accounts.find((a) => a.key === K).balance).toBe(-1600);
    expect(unsettled(fin)).toEqual([]);
  });

  it('finds where a statement’s balances don’t follow, in either file order', () => {
    const rows = [txn(A, '2026-12-03', 'out', 50, { balance: 450, kind: 'card' }), txn(A, '2026-12-01', 'in', 500, { balance: 500, kind: 'card' }),
      txn(A, '2026-12-09', 'out', 20, { balance: 130, kind: 'card' })];
    expect(statementGaps(worked(rows))).toEqual([{ account: A, after: '2026-12-03', before: '2026-12-09', amount: -300 }]);
    expect(statementGaps(worked(rows.slice(0, 2)))).toEqual([]);
  });

  it('points at an entry the statement for its day doesn’t have', () => {
    const fin = worked([txn(A, '2026-12-01', 'in', 500, { balance: 500, kind: 'card' }), txn(A, '2026-12-28', 'out', 1, { balance: 499, kind: 'card' }),
      txn(A, '2026-12-05', 'out', 70, { sources: ['manual'], kind: 'card' })]);
    expect(strays(fin)).toHaveLength(1);
    expect(checkBooks(fin, '2026-12-29').clean).toBe(false);
  });

  it('gives Claude what isn’t settled, and takes back only fixes that can be done', () => {
    const one = txn(A, '2026-12-05', 'out', 800, { party: 'SAMPLE PERSON', balance: 200 });
    const other = txn(B, '2026-12-05', 'out', 5, { sources: ['manual'], kind: 'card' });
    const fin = worked([settings, one, other, txn(B, '2026-12-06', 'in', 1, { balance: 10, kind: 'card' })]);
    const text = digest(fin, { account: A, shows: 150 }, '2026-12-10');
    expect(text).toContain(one.id);
    expect(text).toContain('Their bank shows 150');
    const fix = (action, more) => ({ action, id: '', account: '', amount: 0, dir: '', date: '', name: '', why: '', ...more });
    const ok = usable(fin, [
      fix('link', { id: one.id, account: B }), fix('link', { id: one.id, account: A }), fix('remove', { id: one.id }), fix('remove', { id: other.id }),
      fix('set_balance', { account: A, amount: 150 }), fix('set_balance', { account: A, amount: 999 }), fix('add', { account: 'nowhere', amount: 1, dir: 'in', date: '2026-12-01' }),
    ], { account: A, shows: 150 });
    expect(ok.map((f) => [f.action, f.id || f.amount])).toEqual([['link', one.id], ['remove', other.id], ['set_balance', 150]]);
  });
});
