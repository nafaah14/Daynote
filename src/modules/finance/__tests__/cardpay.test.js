import { describe, it, expect } from 'vitest';
import { readSms, noticeText } from '../parse';
import { financeFrom, plan } from '../load';
import { arrivals, movesOf, positions } from '../balance';
import { unsettled } from '../settle';
import { catOf, counts, mvrOf } from '../money';

// Paying a credit card from BML's app, in USD: made-up people and numbers.
const say = (text, iso) => noticeText(text, new Date(`${iso}+05:00`).toISOString());
const PAY = readSms(say('You have sent USD 100.00 from 7704*****5001 to 4000********0882', '2026-12-29T18:16:02'));
const CARD = 'Card ··0882';
const BANK = 'BML ··5001';
const account = (key, kind, currency, balance) => ({ id: key, type: 'finance.account', title: key === CARD ? 'My Gold' : key, createdAt: '2026-01-01', updatedAt: '', deletedAt: null,
  data: { key, kind, bank: 'BML', last4: key.slice(-4), currency, anchor: { date: '2026-12-20', time: '08:00', at: '', balance } } });
const accounts = [account(BANK, 'bank', 'MVR', 10000), account(CARD, 'card', 'USD', -150)];
const step = (fin, rows, decided) => {
  const p = plan(fin, rows, new Map(decided));
  const by = new Map(fin.txns.map((t) => [t.id, t]));
  p.update.forEach((u) => by.set(u.id, { ...by.get(u.id), ...u }));
  p.create.forEach((c) => by.set(`t${by.size}`, { id: `t${by.size}`, type: 'finance.txn', deletedAt: null, createdAt: '2026-12-29', updatedAt: '', ...c }));
  return financeFrom([...accounts, ...by.values()]);
};
const empty = financeFrom(accounts);
const balances = (fin) => positions(fin.settings.accounts, fin.txns, fin.settings).accounts.map((a) => a.balance);
const row = (x) => ({ time: null, cur: 'MVR', fx: null, note: '', card: null, balance: null, seq: 1, ref: '', source: 'statement', bank: 'BML', ...x });
const ON_BANK = row({ date: '2026-12-29', time: '18:16', dir: 'out', mvr: 1545, kind: 'transfer', party: 'Transfer Debit', type: 'Transfer Debit', account: BANK, book: '2026-12-29', raw: 'x', key: 'st:bank' });
const ON_CARD = row({ date: '2026-12-31', dir: 'in', mvr: 1542, billed: 100, kind: 'other', party: 'Card payment received', type: 'Card payment received', account: CARD, card: '0882', book: '2026-12-31', stTo: '2027-01-10', raw: 'y', key: 'st:card' });

describe('paying a credit card in USD from the bank app', () => {
  it('knows the card by its number, and pays it at once', () => {
    const fin = step(empty, [PAY]);
    expect(fin.txns[0].data).toMatchObject({ other: CARD, ownAuto: true });
    expect(balances(fin)).toEqual([8458, -50]);
    expect(unsettled(fin)).toEqual([]);
  });

  it('is a Credit card payment, never spending', () => {
    const [t] = step(empty, [PAY]).txns;
    expect(catOf(t.data)).toBe('cardpay');
    expect(counts(t.data)).toBe(false);
  });

  it('shows on the card before its statement does', () => {
    const fin = step(empty, [PAY]);
    const list = arrivals(fin.settings.accounts, fin.txns, fin.settings, CARD);
    expect(list).toMatchObject([{ id: fin.txns[0].id, virtual: true, data: { dir: 'in', account: CARD, other: BANK } }]);
    expect(mvrOf(list[0].data, fin.settings).value).toBe(1542);
    expect(arrivals(fin.settings.accounts, fin.txns, fin.settings, BANK)).toEqual([]);
  });

  it.each([['the card first', [ON_CARD, ON_BANK]], ['the bank first', [ON_BANK, ON_CARD]]])('joins both statements once: %s', (_, [a, b]) => {
    const one = step(step(empty, [PAY]), [a]);
    expect(balances(one)[1]).toBe(-50);
    const fin = step(one, [b]);
    expect(fin.txns).toHaveLength(2);
    expect(movesOf(fin.settings.accounts, fin.txns, fin.settings)).toMatchObject([{ both: true, amount: 1545 }]);
    expect(fin.txns.map((t) => catOf(t.data))).toEqual(['cardpay', 'cardpay']);
    expect(balances(fin)).toEqual([8455, -50]);
    expect(arrivals(fin.settings.accounts, fin.txns, fin.settings, CARD)).toEqual([]);
  });

  it('another amount on the statement is not taken for it', () => {
    const fin = step(step(empty, [PAY]), [{ ...ON_BANK, mvr: 1700 }]);
    expect(fin.txns).toHaveLength(2);
  });

  it('a move to a bank account stays Between my accounts', () => {
    const move = readSms(say('You have sent MVR 50.00 from 7704*****5001 to SOMEBODY', '2026-12-29T19:00:00'));
    const fin = step(empty, [move], [[move.key, { own: true, other: 'outside' }]]);
    expect(catOf(fin.txns[0].data)).toBe('own');
  });
});
