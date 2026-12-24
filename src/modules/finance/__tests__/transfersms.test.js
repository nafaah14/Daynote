import { describe, it, expect } from 'vitest';
import { readSms, readSmsText, readStatement } from '../parse.js';
import { planImport } from '../match.js';
import { financeFrom, plan } from '../load.js';
import { positions } from '../balance.js';
import { limitAlerts } from '../limitalert.js';
import { pendingItem } from '../../../../functions/_lib/phoneAdd.js';

// Made-up account, numbers and people; the bank's wording.
const IN = 'Favara Transfer to your account 90400***01234 for MVR 200.00 was processed on 30/11/2026 17:50:38. Ref. no. 710000000-820000001';
const SALARY = 'Salary Transfer to your account 90400***01234 for MVR 12345.67 was processed on 30/11/2026 18:21:42. Ref. no. 33000000-100000002';
const OUT = 'Fund Transfer from your account 90400***01234 for MVR 350.50 was processed on 01/12/2026 09:05:10. Ref. no. 12345678-2500003';
const csv = `"POSTED DATE","VALUE DATE","TRANSACTION TYPE",REFERENCE,DESCRIPTION,AMOUNT,"RUNNING BALANCE"
"2026-11-30 00:00:00","2026-11-30 00:00:00","**B/F Balance",,,1000,1000
"2026-11-30 00:00:00","2026-11-30 00:00:00","Favara Credit",1-820000001,"30-11-2026 17-50-38 | MALBIPS20261130175037 AB1 | BML - SOME FRIEND, Deposit",200,1200
"2026-11-30 00:00:00","2026-11-30 00:00:00","Salary Deposit",1-100000002,"30-11-2026 18-21-42 | November Salary",12345.67,13545.67
"2026-12-01 00:00:00","2026-12-01 00:00:00","Internet banking transfer",4-2500003,"01-12-2026 09-05-10 | OTHER FRIEND",-350.5,13195.17`;
const statement = () => readStatement(csv, 'Statement-90400000000001234.csv').rows;
const three = () => readSmsText(`${IN} ${SALARY}\n${OUT}`).rows;
const stored = (p, from = []) => {
  const by = new Map(from.map((t) => [t.id, t]));
  p.update.forEach((u) => by.set(u.id, { ...by.get(u.id), ...u }));
  p.create.forEach((c, i) => by.set(`n${by.size}${i}`, { id: `n${by.size}${i}`, ...c }));
  return [...by.values()].map((t) => ({ type: 'finance.txn', deletedAt: null, createdAt: '2026-12-01', updatedAt: '', ...t }));
};

describe('MIB’s account messages', () => {
  it('are read: which way, which account, when', () => {
    expect(readSms(IN)).toMatchObject({ date: '2026-11-30', time: '17:50', dir: 'in', mvr: 200, kind: 'transfer', account: 'MIB ··1234', bankRef: '820000001', unknown: true });
    expect(readSms(SALARY)).toMatchObject({ dir: 'in', mvr: 12345.67, party: 'Salary', unknown: false });
    expect(readSms(OUT)).toMatchObject({ date: '2026-12-01', dir: 'out', mvr: 350.5, bankRef: '2500003' });
    expect(readSms(IN.replace('was processed', 'was not processed'))).toBeNull();
    expect(three()).toHaveLength(3);
  });

  it('join their statement rows, whichever comes first, and take the name from there', () => {
    const first = planImport([], three());
    expect(first.create.map((c) => c.data.cat)).toEqual(['income', 'salary', 'transfers']);
    const recs = stored(first);
    const p = planImport(recs, statement());
    expect([p.fresh, p.merged]).toEqual([0, 3]);
    expect(p.update.map((u) => [u.title, u.data.balance, u.data.unknown, u.data.sources])).toEqual([
      ['Some Friend', 1200, false, ['sms', 'statement']], ['November Salary', 13545.67, false, ['sms', 'statement']], ['Other Friend', 13195.17, false, ['sms', 'statement']]]);
    const back = planImport(stored(planImport([], statement())), three());
    expect([back.fresh, back.merged]).toEqual([0, 3]);
    expect(back.update[0].title).toBe('Some Friend');
    // Both again: nothing new.
    const all = stored(p, recs);
    expect(planImport(all, [...three(), ...statement()])).toMatchObject({ fresh: 0, merged: 0, dup: 6 });
  });

  it('keep the name you gave', () => {
    const recs = stored(planImport([], [readSms(IN)]));
    recs[0] = { ...recs[0], title: 'My Tenant', data: { ...recs[0].data, party: 'My Tenant', unknown: false } };
    expect(planImport(recs, statement()).update.find((u) => u.data.bankRef === '820000001').title).toBe('My Tenant');
  });

  it('without a name are never taken for the same person, or for you', () => {
    const other = readSms(IN.replace('to your', 'from your').replace('01234', '05678').replace('820000001', '820000009'));
    const recs = stored(planImport([], [readSms(IN), other]));
    expect(recs.map((t) => t.data.ownAuto)).toEqual([false, false]);
  });

  it('move the balance, also on the statement’s last day', () => {
    const recs = stored(planImport([], statement()));
    const later = readSms(OUT.replace('350.50', '100.00').replace('09:05', '21:00').replace('2500003', '2500009'));
    const all = stored(plan(financeFrom(recs), [later]), recs);
    const fin = financeFrom(all);
    expect(positions(fin.settings.accounts, fin.txns, fin.settings, null, '2026-12-02').accounts[0].balance).toBe(13095.17);
  });

  it('show on the home screen, and don’t set off a spending limit before review', () => {
    expect(pendingItem(financeFrom([]), 'x', IN)).toMatchObject({ title: 'Favara transfer', amount: 200, out: false, known: false });
    const { alerts } = limitAlerts({ figures: { month: '2026-12', limits: [{ cat: 'all', spent: 0, amount: 100 }] }, waiting: [OUT], now: '2026-12-01T10:00:00Z' });
    expect(alerts).toEqual([]);
  });
});
