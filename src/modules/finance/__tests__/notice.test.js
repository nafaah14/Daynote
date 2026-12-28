import { describe, it, expect } from 'vitest';
import { readSms, readStatement, noticeText } from '../parse';
import { planImport } from '../match';
import { financeFrom, plan } from '../load';
import { movesOf, positions } from '../balance';
import { unsettled } from '../settle';
import { pendingItem } from '../../../../functions/_lib/phoneAdd.js';
import { CAT } from '../categories';
import { noticesOf } from '../../../../functions/_lib/phoneSms.js';

// BML's app wording; made-up people and numbers.
const at = (iso) => new Date(`${iso}+05:00`).toISOString();
const say = (text, iso) => noticeText(text, at(iso));
const SENT = say('You have sent MVR 305.00 from 7705*****5101 to SOME SHOP', '2026-12-27T14:03:22');
const MOVE = say('You have sent MVR 2,000.00 from 7704*****5001 to 7705*****5101', '2026-12-26T10:00:05');
const GOT = say('You have received MVR 95.00 from SOME FRIEND to 7704*****5001', '2026-12-27T12:00:00');
const DOTS = say('You have received MVR 2,000.00 from ABCD.N.EFGH to 7704*****5001', '2026-12-26T09:30:00');
const FAVARA = say('You have received MVR 500.00 to your 7704*****5001 from another bank.', '2026-12-27T00:30:00');

const HEAD = 'Posted Date,Effective Date,Transaction Code Description,Reference Number,FT Reference Number,Transaction Description 1,Transaction Description 2,Transaction Description 3,Debit Amount,Credit Amount,Running Balance';
const st = (no, ...rows) => readStatement([HEAD, ...rows].join('\n'), `${no}.csv`).rows;
const account = (last4) => ({ id: `a${last4}`, type: 'finance.account', title: `Mine ${last4}`, createdAt: '2026-01-01', updatedAt: '', deletedAt: null,
  data: { key: `BML ··${last4}`, kind: 'bank', bank: 'BML', last4, anchor: { date: '2026-12-20', time: '08:00', at: '', balance: 10000 } } });
const books = (p, from = []) => {
  const by = new Map(from.filter((r) => r.type === 'finance.txn').map((t) => [t.id, t]));
  p.update.forEach((u) => by.set(u.id, { ...by.get(u.id), ...u }));
  p.create.forEach((c, i) => by.set(`t${by.size}${i}`, { id: `t${by.size}${i}`, type: 'finance.txn', deletedAt: null, createdAt: '2026-12-27', updatedAt: '', ...c }));
  return [account('5001'), account('5101'), ...by.values()];
};
const empty = financeFrom([account('5001'), account('5101')]);
const add = (fin, ...texts) => plan(fin, texts.map(readSms));

describe('BML app notifications', () => {
  it('are read: way, account, who and when', () => {
    expect(readSms(SENT)).toMatchObject({ dir: 'out', mvr: 305, account: 'BML ··5101', party: 'SOME SHOP', date: '2026-12-27', time: '14:03', kind: 'transfer', far: null });
    expect(readSms(MOVE)).toMatchObject({ dir: 'out', mvr: 2000, account: 'BML ··5001', far: 'BML ··5101' });
    expect(readSms(GOT)).toMatchObject({ dir: 'in', mvr: 95, account: 'BML ··5001', party: 'SOME FRIEND' });
    expect(readSms(DOTS)).toMatchObject({ party: 'ABCD.N.EFGH', dir: 'in' });
    expect(readSms(FAVARA)).toMatchObject({ dir: 'in', mvr: 500, account: 'BML ··5001', unknown: true, date: '2026-12-27', time: '00:30' });
  });

  it('one notification between your accounts moves both balances and is settled', () => {
    const fin = financeFrom(books(add(empty, MOVE)));
    expect(fin.txns).toHaveLength(1);
    expect(fin.txns[0].data).toMatchObject({ ownAuto: true, other: 'BML ··5101' });
    expect(movesOf(fin.settings.accounts, fin.txns)[0]).toMatchObject({ from: 'BML ··5001', to: 'BML ··5101' });
    const pos = positions(fin.settings.accounts, fin.txns, fin.settings);
    expect(pos.accounts.map((a) => [a.last4, a.balance])).toEqual([['5001', 8000], ['5101', 12000]]);
    expect(unsettled(fin)).toEqual([]);
    // Both statements later: the same move, seen on both, nothing in twice.
    const recs = books(plan(fin, [
      ...st('7704000005001', '2026/12/26,2026/12/26,Transfer Debit,BLAZ000000000009,FT1\\B26,26-12-2026 10-00-04,MY NAME,Internet Banking,"2,000.00",,"8,000.00"'),
      ...st('7705000005101', '2026/12/26,2026/12/26,Transfer Credit,BLAZ000000000009,FT1\\B26,26-12-2026 10-00-04,MY NAME,Internet Banking,,"2,000.00","12,000.00"'),
    ]), fin.txns);
    const after = financeFrom(recs);
    expect(after.txns).toHaveLength(2);
    expect(movesOf(after.settings.accounts, after.txns)).toMatchObject([{ both: true }]);
    expect(unsettled(after)).toEqual([]);
  });

  it('shows as your own move on the home screen', () => {
    expect(pendingItem(empty, 'x', MOVE)).toMatchObject({ title: 'Mine 5101', account: 'Mine 5001', cat: CAT.own.label, amount: 2000 });
    expect(pendingItem(empty, 'x', SENT)).toMatchObject({ account: 'Mine 5101', out: true });
  });

  it('an account that is not yours is not a move', () => {
    const p = planImport([], [readSms(MOVE)], { settings: {} });
    expect(p.create[0].data).toMatchObject({ ownAuto: false, party: 'BML ··5101' });
    expect(p.create[0].data.other).toBeUndefined();
  });

  it('join their statement row, whichever comes first, and take its name when they had none', () => {
    const rows = st('7704000005001',
      '2026/12/27,2026/12/27,Favara Credit,MADVIPS20261227000000abc,FT2\\B26,MIB - SOMEONE ELSE,90400000000001234,27-12-2026 00-29-41,,500.00,"10,500.00"',
      '2026/12/27,2026/12/27,Transfer Credit,BLAZ000000000010,FT3\\B26,27-12-2026 11-59-58,SOME FRIEND,Internet Banking,,95.00,"10,595.00"');
    const fin = financeFrom(books(add(empty, FAVARA, GOT)));
    const p = plan(fin, rows);
    expect([p.fresh, p.merged]).toEqual([0, 2]);
    expect(p.update.map((u) => u.title).join(' ')).toMatch(/someone else/i);
    const first = financeFrom(books(plan(empty, rows)));
    const q = add(first, FAVARA, GOT);
    expect([q.fresh, q.merged]).toEqual([0, 2]);
    // And again: nothing.
    expect(add(financeFrom(books(q, first.txns)), FAVARA, GOT)).toMatchObject({ fresh: 0, merged: 0, dup: 2 });
  });

  it('keep two alike apart, each with its own row', () => {
    const again = say('You have received MVR 95.00 from SOME FRIEND to 7704*****5001', '2026-12-27T12:20:00');
    const fin = financeFrom(books(add(empty, GOT, again)));
    expect(fin.txns).toHaveLength(2);
    const row = (t, bal) => `2026/12/27,2026/12/27,Transfer Credit,BLAZ${t},FT\\B26,27-12-2026 ${t},SOME FRIEND,Internet Banking,,95.00,"${bal}"`;
    const p = plan(fin, st('7704000005001', row('12-19-58', '10,190.00'), row('11-59-59', '10,095.00')));
    expect([p.fresh, p.merged]).toEqual([0, 2]);
    expect(p.update.map((u) => u.data.time).sort()).toEqual(['11:59', '12:19']);
    // Hours away it is another payment.
    expect(plan(financeFrom(books(add(empty, GOT))), st('7704000005001', row('18-00-00', '10,095.00')))).toMatchObject({ fresh: 1, merged: 0 });
  });

  it('are kept only when they are one, from the last 30 days', () => {
    const now = Date.parse('2026-12-28T12:00:00Z');
    const text = 'You have sent MVR 305.00 from 7705*****5101 to SOME SHOP';
    const out = noticesOf([{ text, at: now - 1000 }, { text: 'Your code is 123456', at: now }, { text, at: now - 40 * 864e5 }, { text, at: now + 864e5 }, {}, null], now);
    expect(out.map((n) => n.ok)).toEqual([true, false]);
    expect(readSms(out[0].text)).toMatchObject({ date: '2026-12-28', time: '16:59' });
  });
});
