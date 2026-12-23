import { describe, it, expect } from 'vitest';
import { financeFrom, planRecords, plan } from '../load';
import { pendingItem } from '../../../../functions/_lib/phoneAdd';
import { readSms } from '../parse';
import { makeRecord } from '../../../core/db/schema';

const SMS = 'Transaction from 1234 on 23/12/26 at 16:10:00 for MVR55.00 at CORNER MART was processed. Reference No:123456. Balance is MVR100.00';

describe('adding a phone message from the home screen', () => {
  it('shows it, then adds it once', () => {
    const row = readSms(SMS);
    expect(row).toBeTruthy();
    const fin = financeFrom([]);
    const item = pendingItem(fin, 'a', SMS);
    expect(item).toMatchObject({ id: 'a', amount: 55, cur: 'MVR', out: true, known: false });
    const records = planRecords(fin, plan(fin, [row]), { files: [], sms: 1, revive: true }, makeRecord);
    expect(records.map((r) => r.type)).toEqual(['finance.txn', 'finance.import']);
    const after = financeFrom(records);
    expect(pendingItem(after, 'a', SMS).known).toBe(true);
    expect(plan(after, [row]).create).toHaveLength(0);
  });
});
