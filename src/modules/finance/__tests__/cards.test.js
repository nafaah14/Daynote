import { describe, it, expect } from 'vitest';
import { financeFrom } from '../load';
import { cardStatus, clearedOf, closeOf, statementOf } from '../cards';

// Made-up card, shops and amounts.
const CARD = 'Card ··0882';
const BANK = 'BML ··5001';
const acc = (key, extra) => ({ id: key, type: 'finance.account', title: key, createdAt: '2026-01-01', updatedAt: '', deletedAt: null, data: { key, kind: key === CARD ? 'card' : 'bank', bank: 'BML', last4: key.slice(-4), currency: key === CARD ? 'USD' : 'MVR', ...extra } });
const txn = (id, data) => ({ id, type: 'finance.txn', title: id, createdAt: '2026-12-01', updatedAt: '', deletedAt: null,
  data: { time: null, cur: 'USD', mvr: null, dir: 'out', kind: 'card', party: id, account: CARD, card: '0882', keys: [id], sources: ['sms'], cat: 'food', ...data } });
const on = (id, date, billed, balance, x) => txn(id, { date, book: date, billed, balance, mvr: billed * 15.42, cur: 'MVR', fx: null, stTo: '2026-12-10', sources: ['statement'], ...x });
const pay = (id, date, fx) => txn(id, { date, fx, kind: 'transfer', account: BANK, card: null, own: true, other: CARD });
const ST = [on('a', '2026-11-15', 60, -60), on('b', '2026-11-28', 40, -100)];
const status = (list, today = '2026-12-30', card = {}) => { const fin = financeFrom([acc(CARD, card), acc(BANK), ...list]); return { fin, s: cardStatus(fin, CARD, today) }; };
const left = (s) => s.pending.map((p) => [p.t.id, p.left]);

describe('statement days', () => {
  it('go from the 11th to the 10th, paid by the end of the month', () => {
    expect(['2026-12-10', '2026-12-11', '2026-01-05'].map((d) => closeOf(d, 10))).toEqual(['2026-12-10', '2027-01-10', '2026-01-10']);
    expect(statementOf('2026-12-10', 10)).toEqual({ close: '2026-12-10', from: '2026-11-11', due: '2026-12-31' });
    expect(closeOf('2026-02-28', 31)).toBe('2026-02-28');
    expect(statementOf('2026-03-31', 31).from).toBe('2026-03-01');
  });
});

describe('what is still to pay on a card', () => {
  it('a payment clears the oldest first, and part of the next', () => {
    const { s } = status([...ST, txn('c', { date: '2026-12-20', fx: 30 }), pay('p', '2026-12-22', 75)]);
    expect(s.owed).toBe(55);
    expect(left(s)).toEqual([['c', 30], ['b', 25]]);
    expect(s.bills.map((b) => [b.close, b.spent, b.left, b.due, b.open, b.late])).toEqual([['2027-01-10', 30, 30, '2027-01-31', true, false], ['2026-12-10', 100, 25, '2026-12-31', false, false]]);
  });

  it('is late once the month has ended', () => {
    expect(status(ST, '2027-01-02').s.bills.find((b) => b.close === '2026-12-10').late).toBe(true);
  });

  it('all paid, and paid ahead', () => {
    expect(status([...ST, pay('p', '2026-12-22', 100)]).s).toMatchObject({ owed: 0, pending: [], older: 0 });
    expect(status([...ST, pay('p', '2026-12-22', 120)]).s).toMatchObject({ owed: -20, pending: [] });
  });

  it('says what is owed from before the statements here', () => {
    const { s } = status([on('a', '2026-11-15', 60, -90)]);
    expect(s.older).toBe(30);
  });

  it('one bought before the statement closed but not on it is on the next', () => {
    const { s } = status([...ST, txn('late', { date: '2026-12-09', fx: 5 })]);
    expect(s.pending[0]).toMatchObject({ left: 5, close: '2027-01-10' });
  });

  it('goes by the statement day you set, and tells one purchase apart', () => {
    const { fin, s } = status([txn('c', { date: '2026-12-20', fx: 30 })], '2026-12-30', { stDay: 25, anchor: { date: '2026-12-01', time: '08:00', at: '', balance: 0 } });
    expect(s.pending[0].close).toBe('2026-12-25');
    expect(clearedOf(fin, fin.txns[0]).s.day).toBe(25);
  });
});
