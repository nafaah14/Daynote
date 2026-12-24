import { describe, it, expect } from 'vitest';
import { financeFrom } from '../load';
import { quickRecords, quickOptions } from '../../../../functions/_lib/quickAdd';
import { makeRecord } from '../../../core/db/schema';

const NOW = { date: '2026-12-24', time: '12:30' };
const bank = (key) => makeRecord('finance.account', { title: key, data: { key, kind: 'bank', bank: 'BML', last4: key.slice(-4), currency: 'MVR', cards: [], anchor: null } });
const A = 'BML ··1111';
const B = 'BML ··2222';
const spend = { dir: 'out', method: 'transfer', account: A, amount: '250', cur: 'MVR', date: NOW.date, name: 'landlord' };

describe('adding from the home screen', () => {
  it('saves a transfer expense once, asking before a second like it', () => {
    const fin = financeFrom([bank(A)]);
    const { records } = quickRecords(fin, spend, NOW);
    expect(records).toHaveLength(1);
    expect(records[0].data).toMatchObject({ dir: 'out', method: 'transfer', mvr: 250, account: A, time: '12:30', sources: ['manual'] });
    const after = financeFrom([bank(A), ...records]);
    expect(quickRecords(after, spend, NOW).twin).toBeTruthy();
    expect(quickRecords(after, { ...spend, force: true }, NOW).records).toHaveLength(1);
    expect(quickOptions(after, NOW.date).places.out.transfer[0].name).toBe(records[0].title);
  });

  it('moves between accounts and makes Cash the first time', () => {
    const fin = financeFrom([bank(A), bank(B)]);
    expect(quickRecords(fin, { dir: 'move', from: A, to: B, amount: 10, date: NOW.date }, NOW).records).toHaveLength(1);
    const cash = quickRecords(fin, { dir: 'move', from: A, to: 'Cash', amount: 10, date: NOW.date }, NOW).records;
    expect(cash.map((r) => r.type)).toEqual(['finance.account', 'finance.txn']);
  });

  it('refuses what is missing or wrong', () => {
    const fin = financeFrom([bank(A)]);
    for (const bad of [{ amount: 0 }, { date: '2027-01-01' }, { name: ' ' }, { account: 'Nope' }, { method: 'cheque' }]) {
      expect(quickRecords(fin, { ...spend, ...bad }, NOW).error).toBeTruthy();
    }
  });
});
