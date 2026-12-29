import { describe, it, expect } from 'vitest';
import { readSms, noticeText } from '../parse';
import { financeFrom, plan } from '../load';
import { movesOf, positions, OUTSIDE } from '../balance';
import { unsettled } from '../settle';
import { counts } from '../money';

// What's said in From your phone before a message is added; made-up people and numbers.
const say = (text, iso) => noticeText(text, new Date(`${iso}+05:00`).toISOString());
const SENT = readSms(say('You have sent MVR 700.00 from 7704*****5001 to MY OTHER NAME', '2026-12-27T14:03:00'));
const GOT = readSms(say('You have received MVR 700.00 from SOMEBODY to 7705*****5101', '2026-12-27T14:03:10'));
const account = (last4) => ({ id: `a${last4}`, type: 'finance.account', title: `Mine ${last4}`, createdAt: '2026-01-01', updatedAt: '', deletedAt: null,
  data: { key: `BML ··${last4}`, kind: 'bank', bank: 'BML', last4, anchor: { date: '2026-12-20', time: '08:00', at: '', balance: 10000 } } });
const empty = financeFrom([account('5001'), account('5101')]);
const add = (rows, decided) => {
  const p = plan(empty, rows, new Map(decided));
  return financeFrom([account('5001'), account('5101'), ...p.create.map((c, i) => ({ id: `t${i}`, type: 'finance.txn', deletedAt: null, createdAt: '2026-12-27', updatedAt: '', ...c }))]);
};
const balances = (fin) => positions(fin.settings.accounts, fin.txns, fin.settings).accounts.map((a) => a.balance);

describe('a message said to be between your accounts before it is added', () => {
  it('moves both balances and is settled', () => {
    const fin = add([SENT], [[SENT.key, { own: true, other: 'BML ··5101' }]]);
    expect(balances(fin)).toEqual([9300, 10700]);
    expect(counts(fin.txns[0].data)).toBe(false);
    expect(unsettled(fin)).toEqual([]);
  });

  it('takes the other message waiting as its other side, once', () => {
    const fin = add([SENT, GOT], [[SENT.key, { own: true, other: 'BML ··5101' }]]);
    expect(balances(fin)).toEqual([9300, 10700]);
    expect(movesOf(fin.settings.accounts, fin.txns)).toMatchObject([{ both: true }]);
    expect(fin.txns.some((t) => counts(t.data))).toBe(false);
  });

  it('stays pinned without the account, and is settled for one that is not here', () => {
    expect(unsettled(add([SENT], [[SENT.key, { own: true, other: null }]]))).toMatchObject([{ why: 'which' }]);
    expect(unsettled(add([SENT], [[SENT.key, { own: true, other: OUTSIDE }]]))).toEqual([]);
  });

  it('a category instead makes it spending', () => {
    const move = readSms(say('You have sent MVR 50.00 from 7704*****5001 to 7705*****5101', '2026-12-27T15:00:00'));
    const fin = add([move], [[move.key, { own: false, other: null, cat: 'food', catSet: true }]]);
    expect(fin.txns[0].data.cat).toBe('food');
    expect(counts(fin.txns[0].data)).toBe(true);
    expect(balances(fin)).toEqual([9950, 10000]);
  });
});
