import { describe, it, expect } from 'vitest';
import { financeFrom } from '../load.js';
import { monthSummary, counts } from '../money.js';
import { isOpen, dueOf, repaymentAsks, addMonth } from '../debts.js';
import { likelyNames, startNames, planItem, syncPay, unpay, payWith, allocate } from '../payties.js';
import { unsettled } from '../settle.js';
import { pendingAmount } from '../../../core/paymentsLedger.js';

// Made-up people and amounts.
const NOW = new Date('2026-06-20T09:00:00Z');
const rec = (id, type, title, data, date = '2026-01-01') => ({ id, type, title, deletedAt: null, createdAt: `${date}T00:00:00Z`, updatedAt: '', data });
const txn = (id, date, dir, mvr, party, more = {}) => rec(id, 'finance.txn', party, { date, time: null, dir, mvr, cur: 'MVR', fx: null, kind: 'transfer', party, account: 'BML ··2000', bank: 'BML', sources: ['sms'], keys: [id], own: null, ownAuto: false, skip: false, cat: 'other', ...more }, date);
const debt = (data) => rec('d', 'finance.debt', 'FRIEND', { dir: 'get', person: 'FRIEND', amount: 1000, date: '2026-01-05', txnId: null, paid: [], off: 0, not: [], ...data });
const month = (fin, m) => { const { spent, income } = monthSummary(fin.txns, m, fin.settings); return [spent, income]; };

describe('owed', () => {
  it('lent money isn’t spending, repayments over years aren’t income, and interest is', () => {
    const fin = financeFrom([debt({ txnId: 'a', paid: [{ txnId: 'b' }, { id: 'c1', date: '2027-01-01', amount: 300 }, { txnId: 'c' }] }),
      txn('a', '2026-01-05', 'out', 1000, 'FRIEND'), txn('b', '2026-03-05', 'in', 400, 'FRIEND'), txn('c', '2028-03-05', 'in', 350, 'FRIEND')]);
    expect(month(fin, '2026-01')).toEqual([0, 0]);
    expect(month(fin, '2026-03')).toEqual([0, 0]);
    expect(month(fin, '2028-03')).toEqual([0, 50]);
    expect(fin.debts[0].sum).toMatchObject({ got: 1000, left: 0 });
    expect(isOpen(fin.debts[0])).toBe(false);
  });

  it('only the part to get back is left out; written off, it counts again', () => {
    const rows = (off) => [debt({ txnId: 'a', off }), txn('a', '2026-01-05', 'out', 1500, 'FRIEND')];
    expect(month(financeFrom(rows(0)), '2026-01')).toEqual([500, 0]);
    const off = financeFrom(rows(1000));
    expect(month(off, '2026-01')).toEqual([1500, 0]);
    expect(isOpen(off.debts[0])).toBe(false);
  });

  it('works the other way for a loan', () => {
    const fin = financeFrom([debt({ dir: 'give', txnId: 'a', paid: [{ txnId: 'b' }] }), txn('a', '2026-01-05', 'in', 1000, 'FRIEND'), txn('b', '2026-02-05', 'out', 250, 'FRIEND')]);
    expect(month(fin, '2026-01')).toEqual([0, 0]);
    expect(month(fin, '2026-02')).toEqual([0, 0]);
    expect(fin.debts[0].sum.left).toBe(750);
  });

  it('asks about their transfers, never the ones refused, and isn’t cancelled out', () => {
    const rows = (not) => [debt({ txnId: 'a', not }), txn('a', '2026-01-05', 'out', 1000, 'FRIEND'), txn('x', '2026-01-05', 'in', 1000, 'SOMEONE ELSE'), txn('b', '2026-02-05', 'in', 400, 'FRIEND')];
    const fin = financeFrom(rows([]));
    expect(repaymentAsks(fin).map((a) => a.t.id)).toEqual(['b']);
    expect(repaymentAsks(financeFrom(rows(['b'])))).toEqual([]);
    expect(counts(fin.txns.find((t) => t.id === 'x').data)).toBe(true);
  });

  it('knows the next installment', () => {
    const fin = financeFrom([debt({ monthly: 100, due: '2026-01-31', paid: [{ id: 'p', date: '2026-02-01', amount: 150 }] })]);
    expect(dueOf(fin.debts[0])).toBe('2026-02-28');
    expect(addMonth('2026-12-31', 2)).toBe('2027-02-28');
  });

  it('is pinned when it is a move or a split too, and says when a repayment was deleted', () => {
    const fin = financeFrom([debt({ txnId: 'a', paid: [{ txnId: 'zz' }] }), txn('a', '2026-01-05', 'out', 1000, 'FRIEND', { split: 'theirs' })]);
    expect(unsettled(fin)).toMatchObject([{ id: 'a', why: 'twice', debt: { id: 'd' } }]);
    expect(fin.debts[0].sum).toMatchObject({ gone: 1, left: 1000 });
  });
});

describe('monthly payments follow the bank', () => {
  const item = (more = {}) => rec('rent', 'payments.item', 'Rent', { kind: 'receive', amount: 3500, startMonth: '2026-01', endMonth: null, active: true, ...more });
  const typed = (id, date, amount, more = {}) => rec(id, 'payments.tx', 'Rent', { itemId: 'rent', date, amount, note: '', ...more }, date);
  const names = [{ key: 'tenant', name: 'Tenant' }, { key: 'tenant company', name: 'Tenant Company' }];
  const run = (recs, now = NOW) => {
    const by = new Map(recs.map((r) => [r.id, r]));
    const p = syncPay(financeFrom(recs), now);
    p.write.forEach((r) => by.set(r.id, r));
    p.drafts.forEach((d) => by.set(`auto-${d.data.txns.join()}`, rec(`auto-${d.data.txns.join()}`, 'payments.tx', d.title, d.data, d.data.date)));
    const all = [...by.values()];
    return { all, p, fin: financeFrom(all) };
  };
  const live = (fin) => fin.payTx.map((p) => [p.data.date, p.data.amount, p.data.txns || []]).sort();

  it('joins what was typed, several transfers written as one too, and adds the rest once', () => {
    const one = run([item({ match: { names, any: true } }), typed('h1', '2026-01-10', 3500), typed('h2', '2026-02-10', 3500), typed('h0', '2026-01-02', 200),
      txn('a', '2026-01-11', 'in', 3500, 'TENANT'), txn('b', '2026-02-10', 'in', 2000, 'TENANT COMPANY'), txn('c', '2026-02-16', 'in', 1000, 'TENANT'), txn('e', '2026-02-20', 'in', 500, 'TENANT'),
      txn('f', '2026-03-05', 'in', 4000, 'TENANT'), txn('z', '2026-03-05', 'in', 3500, 'STRANGER')]);
    expect(live(one.fin)).toEqual([['2026-01-02', 200, []], ['2026-01-10', 3500, ['a']], ['2026-02-10', 3500, ['b', 'c', 'e']], ['2026-03-05', 4000, ['f']]]);
    const again = syncPay(one.fin, NOW);
    expect([again.write, again.drafts]).toEqual([[], []]);
  });

  it('starts with everyone who explains what was typed, and no one else', () => {
    const fin = financeFrom([item(), typed('h1', '2026-01-10', 3500), typed('h2', '2026-02-10', 3500), typed('h3', '2026-03-10', 3500), typed('h4', '2026-04-10', 4000),
      txn('a', '2026-01-11', 'in', 3500, 'TENANT'), txn('b', '2026-02-10', 'in', 3500, 'TENANT'), txn('c', '2026-03-10', 'in', 3500, 'TENANT'), txn('d', '2026-04-10', 'in', 4000, 'HIS BUSINESS'), txn('e', '2026-01-12', 'in', 3500, 'PASSER BY')]);
    expect(startNames(fin, fin.payItems[0], likelyNames(fin, fin.payItems[0])).map((n) => n.name)).toEqual(['TENANT', 'HIS BUSINESS']);
  });

  it('puts money on its own month first, then the oldest unpaid, then ahead', () => {
    const i = item();
    const paid = [typed('h', '2026-01-10', 3000, { allocations: [{ month: '2026-01', amount: 3000 }] }), typed('g', '2026-02-10', 3500, { allocations: [{ month: '2026-02', amount: 3500 }] })];
    const at = new Date('2026-03-20T00:00:00Z');
    expect(allocate(i, paid, '2026-03-05', 4000, at)).toMatchObject([{ month: '2026-03', amount: 3500 }, { month: '2026-01', amount: 500 }]);
    expect(allocate(i, paid, '2026-03-05', 4100, at)[2]).toMatchObject({ month: '2026-04', amount: 100 });
  });

  it('for exact amounts takes one a month, the next one a few days early, and asks about the rest', () => {
    const i = item({ kind: 'pay', amount: 500, startMonth: '2026-04', match: { names, any: false } });
    const { fin, p } = run([i, txn('a', '2026-04-03', 'out', 500, 'TENANT'), txn('b', '2026-04-10', 'out', 500, 'TENANT'), txn('c', '2026-04-29', 'out', 500, 'TENANT'), txn('d', '2026-06-02', 'out', 730, 'TENANT'), txn('g', '2026-06-04', 'in', 500, 'TENANT')]);
    expect(live(fin).map((x) => x[2])).toEqual([['a'], ['c']]);
    expect(p.asks.map((x) => x.t.id)).toEqual(['b']);
    expect(fin.payTx.find((x) => x.data.txns[0] === 'c').data.allocations).toMatchObject([{ month: '2026-05', amount: 500 }]);
  });

  it('takes its entry out when the transaction is deleted, and puts it back when restored', () => {
    const one = run([item({ match: { names, any: true } }), txn('a', '2026-01-11', 'in', 3500, 'TENANT')]);
    const gone = run(one.all.map((r) => (r.id === 'a' ? { ...r, deletedAt: 'x' } : r)));
    expect(live(gone.fin)).toEqual([]);
    expect(live(run(gone.all.map((r) => (r.id === 'a' ? { ...r, deletedAt: null } : r))).fin)).toEqual([['2026-01-11', 3500, ['a']]]);
  });

  it('never logs again what you deleted in Payments or said isn’t for it', () => {
    const one = run([item({ match: { names, any: true } }), txn('a', '2026-01-11', 'in', 3500, 'TENANT')]);
    const two = run(one.all.map((r) => (r.type === 'payments.tx' ? { ...r, deletedAt: 'x' } : r)));
    expect(live(two.fin)).toEqual([]);
    expect(live(run(two.all).fin)).toEqual([]);
    const no = unpay(one.fin, one.fin.txns[0], 'rent', NOW).write;
    const by = new Map(one.all.map((r) => [r.id, r]));
    no.forEach((r) => by.set(r.id, r));
    expect(live(run([...by.values()]).fin)).toEqual([]);
  });

  it('follows a transaction whose day you change', () => {
    const one = run([item({ match: { names, any: true } }), txn('a', '2026-01-31', 'in', 3500, 'TENANT')]);
    const two = run(one.all.map((r) => (r.id === 'a' ? { ...r, data: { ...r.data, date: '2026-02-01' } } : r)));
    expect(two.fin.payTx[0].data).toMatchObject({ date: '2026-02-01', allocations: [{ month: '2026-02', amount: 3500 }] });
    expect(syncPay(two.fin, NOW).write).toEqual([]);
  });

  it('keeps your own entry when its transaction goes', () => {
    const one = run([item({ match: { names, any: true } }), typed('h1', '2026-01-10', 3500), txn('a', '2026-01-11', 'in', 3500, 'TENANT')]);
    const gone = run(one.all.map((r) => (r.id === 'a' ? { ...r, deletedAt: 'x' } : r)));
    expect(live(gone.fin)).toEqual([['2026-01-10', 3500, []]]);
  });

  it('still counts as income, also with the same amount out that day', () => {
    const one = run([item({ match: { names, any: true } }), txn('a', '2026-01-11', 'in', 3500, 'TENANT'), txn('o', '2026-01-11', 'out', 3500, 'SHOP')]);
    expect(month(one.fin, '2026-01')).toEqual([3500, 3500]);
  });

  it('one put on it by hand joins your entry, or makes one; nothing is written by looking', () => {
    const fin = financeFrom([item(), typed('h1', '2026-01-10', 3500), txn('a', '2026-01-11', 'in', 3500, 'X'), txn('b', '2026-02-11', 'in', 900, 'X')]);
    const get = (id) => fin.txns.find((t) => t.id === id);
    expect(payWith(fin, get('a'), fin.payItems[0], NOW).drafts).toEqual([]);
    expect(payWith(fin, get('b'), fin.payItems[0], NOW).drafts[0].data).toMatchObject({ amount: 900, txns: ['b'] });
    expect(planItem(fin, fin.payItems[0], { names: [{ key: 'x', name: 'X' }], any: true }, NOW).typed).toEqual([]);
    expect(pendingAmount(fin.payItems[0].data, fin.payTx, NOW)).toBe(17500);
  });
});
