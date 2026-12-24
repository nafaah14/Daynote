import { describe, it, expect } from 'vitest';
import { readStatement, readSms, readSmsText, splitMessages, dayFirst } from '../parse';
import { planImport, keyIndex, ownTransfers, recategorise, rulesFrom, sameName } from '../match';
import { placeSuggestions, toCheck } from '../review';
import { displayName, autoCategory, merchantKey, applyCategories } from '../categories';
import * as cats from '../categories';
import { monthSummary, learnedRates, balances, rateFor, mvrOf, passPairs, withPairs, bankBalance, counts } from '../money';
import { nextRenewal, subMvr, chargesFor, suggestions, subScope } from '../subs';

// Made-up rows in the banks' own layouts (never real statements).
const MIB = `"POSTED DATE","VALUE DATE","TRANSACTION TYPE",REFERENCE,DESCRIPTION,AMOUNT,"RUNNING BALANCE"
"2026-12-01 00:00:00","2026-12-01 00:00:00","**B/F Balance",,,10000,10000
"2026-11-29 00:00:00","2026-12-03 00:00:00","POS Payment",1-900000001,"03-12-2026 01-06-09 |         -111111@SEAGULL GROCERY | VISA",-120.5,9879.5
"2026-12-03 00:00:00","2026-12-03 00:00:00","Internet banking transfer",4-9000001,"03-12-2026 19-34-08 | Test Friend | RENT-01",-2500,7379.5
"2026-12-05 00:00:00","2026-12-08 00:00:00","POS Payment",1-900000003,"08-12-2026 02-16-34 |         -222222@GOOGLE *GOOGLE*ONE 22M | VISA",-154.04,7225.46
"2026-12-10 00:00:00","2026-12-10 00:00:00","Favara Transfer Web",1-900000002,"10-12-2026 17-41-30 | MADVIPS20261210174127 abc123 | BML - TEST.OWNER, -",-3000,4225.46`;

const BML = `Posted Date,Effective Date,Transaction Code Description,Reference Number,FT Reference Number,Transaction Description 1,Transaction Description 2,Transaction Description 3,Debit Amount,Credit Amount,Running Balance
2026/12/10,2026/12/10,Favara Credit,MADVIPS20261210174127abc,FT1\\B26,MIB - Test Owner,90400000000001234,10-12-2026 17-41-30,,"3,000.00","3,500.00"
2026/12/13,2026/12/13,Transfer Debit,BLAZ000000000001,FT2\\B26,11-12-2026 15-11-07,STATE ELECTRIC COMPANY LTD,Internet Banking,"1,500.00",,"2,000.00"
2026/12/17,2026/12/17,Purchase,RB000000000000001,FT3\\B26,15-12-2026 142483,Netflix.com,Los Gatos GB GB 261216,337.70,,"1,662.30"`;

const SMS_USD = 'Your E-COMMERCE TRX from ***1111 for 9.99 USD at GOOGLE *GOOGLE*ONE 18M, US on 08.12.26 02:21 was processed successfully. Approval Code: 111111';
const SMS_GBP = 'Transaction from 2222 on 15/12/26 at 07:39:41 for GBP13.99 at Netflix.com               was processed. Reference No:222222222222, Approval Code:222222.';

const asRecords = (plan) => plan.create.map((c, i) => ({ id: `r${i}`, title: c.title, data: c.data }));

describe('dates', () => {
  it('reads day-first dates with their time', () => {
    expect(dayFirst('03-12-2026 19-34-08')).toEqual({ date: '2026-12-03', time: '19:34' });
    expect(dayFirst('15/12/26 07:39:41')).toEqual({ date: '2026-12-15', time: '07:39' });
    expect(dayFirst('15-12-2026 142483')).toEqual({ date: '2026-12-15', time: null });
  });
});

describe('MIB statement', () => {
  const { bank, rows } = readStatement(MIB, '90400000000001000-01-12-2026.csv');
  it('skips the brought-forward line and reads every row', () => {
    expect(bank).toBe('MIB');
    expect(rows).toHaveLength(4);
  });
  it('dates a card payment by the day it was made, not when it settled', () => {
    expect(rows[0]).toMatchObject({ date: '2026-11-29', time: null, dir: 'out', mvr: 120.5, kind: 'card', party: 'SEAGULL GROCERY', account: 'MIB ··1000' });
  });
  it('reads the person and note of a transfer, and the other bank on a Favara one', () => {
    expect(rows[1]).toMatchObject({ party: 'Test Friend', note: 'RENT-01', time: '19:34', kind: 'transfer' });
    expect(rows[3].party).toBe('TEST.OWNER');
  });
  it('keys rows by the bank reference', () => {
    expect(rows[0].key).toBe('st:MIB:1-900000001');
  });
});

describe('BML statement', () => {
  const { bank, rows } = readStatement(BML, '7700000005678-13122026.csv');
  it('reads debit and credit columns with thousands commas', () => {
    expect(bank).toBe('BML');
    expect(rows.map((r) => [r.dir, r.mvr])).toEqual([['in', 3000], ['out', 1500], ['out', 337.7]]);
  });
  it('takes the day written in the description over the posted day', () => {
    expect(rows[1]).toMatchObject({ date: '2026-12-11', time: '15:11', party: 'STATE ELECTRIC COMPANY LTD' });
    expect(rows[2]).toMatchObject({ date: '2026-12-15', kind: 'card', party: 'Netflix.com' });
  });
  it('finds the sender of a Favara credit', () => {
    expect(rows[0].party).toBe('Test Owner');
  });
  it('refuses a file it does not know', () => {
    expect(() => readStatement('a,b\n1,2', 'x.csv')).toThrow(/not a statement/);
  });
});

describe('SMS', () => {
  it('reads the e-commerce format', () => {
    expect(readSms(SMS_USD)).toMatchObject({ date: '2026-12-08', time: '02:21', cur: 'USD', fx: 9.99, mvr: null, card: '1111', party: 'GOOGLE *GOOGLE*ONE 18M', approval: '111111' });
  });
  it('reads the "Transaction from" format', () => {
    expect(readSms(SMS_GBP)).toMatchObject({ date: '2026-12-15', time: '07:39', cur: 'GBP', fx: 13.99, card: '2222', party: 'Netflix.com' });
  });
  it('splits a paste of several messages and ignores declines', () => {
    expect(splitMessages(`${SMS_USD} ${SMS_GBP}`)).toHaveLength(2);
    const { rows, skipped } = readSmsText(`${SMS_USD}\n\nYour transaction for 5 USD at X on 01.12.26 was declined.`);
    expect(rows).toHaveLength(1);
    expect(skipped).toBe(1);
  });
  it('reads an MVR SMS through the general fallback', () => {
    expect(readSms('Card 3333 used for MVR 45.00 at CITY CAFE on 12/12/2026 10:05')).toMatchObject({ mvr: 45, cur: 'MVR', party: 'CITY CAFE', date: '2026-12-12' });
  });
});

describe('importing without doubles', () => {
  const mib = readStatement(MIB, '90400000000001000.csv').rows;
  const bml = readStatement(BML, '7700000005678.csv').rows;

  it('skips a statement uploaded twice', () => {
    const first = asRecords(planImport([], mib));
    const again = planImport(first, mib);
    expect(again.dup).toBe(4);
    expect(again.create).toHaveLength(0);
  });

  it('still knows a row you turned round when its statement comes again', () => {
    const first = asRecords(planImport([], mib));
    first[0].data = { ...first[0].data, readDir: first[0].data.dir, dir: first[0].data.dir === 'in' ? 'out' : 'in' };
    const again = planImport(first, mib);
    expect(again.dup).toBe(4);
    expect(again.create).toHaveLength(0);
  });

  it('skips the same SMS pasted twice, even in one paste', () => {
    const plan = planImport([], readSmsText(`${SMS_USD}\n\n${SMS_USD}`).rows);
    expect(plan.create).toHaveLength(1);
    expect(plan.dup).toBe(1);
  });

  it('merges an SMS in GBP with the statement row charged in MVR days later', () => {
    const stored = asRecords(planImport([], bml));
    const plan = planImport(stored, readSmsText(SMS_GBP).rows);
    expect(plan.merged).toBe(1);
    expect(plan.create).toHaveLength(0);
    const net = plan.update.find((u) => u.title === 'Netflix');
    expect(net.data).toMatchObject({ date: '2026-12-15', time: '07:39', mvr: 337.7, cur: 'GBP', fx: 13.99, sources: ['statement', 'sms'] });
  });

  it('merges the other way round too: SMS first, statement later', () => {
    const stored = asRecords(planImport([], readSmsText(SMS_USD).rows));
    const plan = planImport(stored, mib);
    expect(plan.merged).toBe(1);
    const g = plan.update.find((u) => u.title === 'Google One');
    expect(g.data).toMatchObject({ date: '2026-12-08', time: '02:21', mvr: 154.04, fx: 9.99, cur: 'USD' });
    expect(plan.create).toHaveLength(3);
  });

  it('does not merge a different amount from the same merchant', () => {
    const big = SMS_USD.replace('9.99 USD', '99.99 USD').replace('111111', '999999');
    const stored = asRecords(planImport([], readSmsText(big).rows));
    expect(planImport(stored, mib).merged).toBe(0);
  });

  it('marks a transfer seen leaving one account and arriving in the other as your own', () => {
    const all = asRecords(planImport([], [...mib, ...bml]));
    const own = all.filter((t) => t.data.ownAuto).map((t) => [t.data.bank, t.data.dir, t.data.mvr]);
    expect(own).toEqual([['MIB', 'out', 3000], ['BML', 'in', 3000]]);
  });

  it('does not pair the same amount to and from two different people', () => {
    const t = (id, dir, account, time, party) => ({ id, data: { kind: 'transfer', type: 'Internet banking transfer', dir, account, party, mvr: 200, date: '2026-12-16', time } });
    expect(ownTransfers([t('a', 'out', 'A', '15:17', 'Friend One'), t('b', 'in', 'B', '11:22', 'Friend Two')]).size).toBe(0);
  });

  it('marks a pair with your name on both sides and that name elsewhere; never a pair whose names differ', () => {
    const t = (id, dir, account, time, party, mvr = 3000) => ({ id, data: { kind: 'transfer', type: 'Favara', dir, account, party, mvr, date: '2026-12-10', time } });
    const own = ownTransfers([
      t('a', 'out', 'A', '17:41', 'TEST.OWNER'), t('b', 'in', 'B', '17:41', 'Test Owner'),
      t('c', 'out', 'B', '20:00', 'TEST OWNER', 800), t('d', 'out', 'B', '20:05', 'Someone Else', 800),
      t('e', 'out', 'A', '09:00', 'Friend One', 500), t('f', 'in', 'B', '09:02', 'Friend Two', 500),
      t('g', 'out', 'B', '21:00', 'Test Owner Moosa', 900),
    ]);
    expect(Object.fromEntries(own)).toEqual({ a: 'pair', b: 'pair', c: 'learned' });
    expect(own.learned).toEqual(['TEST.OWNER', 'Test Owner']);
    // Not yours: never marked.
    const never = ownTransfers([t('a', 'out', 'A', '17:41', 'TEST.OWNER'), t('b', 'in', 'B', '17:41', 'Test Owner')], { notOwn: ['Test Owner'] });
    expect(never.size).toBe(0);
  });

  it('marks transfers with a name from Settings, word for word', () => {
    const t = (id, party) => ({ id, data: { kind: 'transfer', dir: 'in', party, mvr: 5, account: 'X', date: '2026-12-01' } });
    const own = ownTransfers([t('a', 'TEST OWNER'), t('b', 'T. Owner'), t('c', 'Test Owner Ali'), t('d', 'Owner')], { ownNames: ['Test Owner'] });
    expect([...own.keys()].sort()).toEqual(['a', 'b']);
    expect(own.get('a')).toBe('name');
  });

  it('knows one person written two ways, and not a relative', () => {
    expect(sameName('A.NAFAAH', 'Ahmed Nafaah')).toBe(true);
    expect(sameName('AHMED NAFAAH MOHA', 'Ahmed Nafaah Mohamed')).toBe(true);
    expect(sameName('Ahmed Ali', 'Ahmed Ali Moosa')).toBe(false);
    expect(sameName('Ahmed Ali', 'Ahmed Hassan')).toBe(false);
  });
});

describe('places and checking', () => {
  const rec = (id, title, data) => ({ id, title, data: { dir: 'out', kind: 'card', mvr: 100, cur: 'MVR', date: '2026-12-05', ...data } });

  it('treats LTD and Limited as one place, older rules included', () => {
    expect(merchantKey('State Electric Company LTD')).toBe(merchantKey('State Electric Company Limited'));
    expect(merchantKey('The Company')).toBe('the company');
    const rules = rulesFrom([{ data: { key: 'state electric company ltd', cat: 'rent', amount: 12000 } }]);
    expect(autoCategory({ title: 'State Electric Company Limited', dir: 'out', kind: 'transfer', mvr: 12000 }, rules)).toBe('rent');
  });

  it('suggests places that look like one, but not ones kept apart', () => {
    const ts = [
      rec('a', 'Peoples Choice'), rec('b', 'Peoples Choice'), rec('c', 'PEOPLESCHOICE'),
      rec('d', 'Seagull Grocery'), rec('e', 'Seagull Grocery Hulhumale'), rec('f', 'Corner Cafe'),
    ];
    const got = placeSuggestions(ts).map((p) => [p.a.title, p.b.title]);
    expect(got).toEqual([['Peoples Choice', 'PEOPLESCHOICE'], ['Seagull Grocery', 'Seagull Grocery Hulhumale']]);
    expect(placeSuggestions(ts, { placeApart: ['peoples choice|peopleschoice'] })).toHaveLength(1);
  });

  it('puts a new import under the name a place was joined to', () => {
    const rows = [{ key: 'k1', source: 'statement', date: '2026-12-02', dir: 'out', mvr: 50, cur: 'MVR', kind: 'card', party: 'PEOPLESCHOICE', account: 'X' }];
    const plan = planImport([], rows, { settings: { placeAlias: { peopleschoice: 'Peoples Choice' } } });
    expect(plan.create[0].title).toBe('Peoples Choice');
  });

  it('asks only about big amounts still counted, until checked', () => {
    const fin = {
      settings: { reviewOver: 5000, rates: {} },
      txns: [
        rec('a', 'Car Dealer', { mvr: 8000 }),
        rec('b', 'Salary', { mvr: 20000, dir: 'in' }),
        rec('c', 'Me', { mvr: 9000, kind: 'transfer', ownAuto: true, ownWhy: 'pair' }),
        rec('d', 'Passed', { mvr: 50000, dir: 'in', passWith: 'x' }),
        rec('e', 'Big But Checked', { mvr: 9000, checked: true }),
        rec('f', 'Coffee', { mvr: 40 }),
      ],
    };
    const c = toCheck(fin);
    expect(c.big.map((t) => t.id)).toEqual(['a', 'b']);
    expect(c.total).toBe(2);
  });

  it("gives what the accounts held at the end of a month, from the statements", () => {
    const st = (id, account, date, balance, seq = 0) => rec(id, id, { account, date, balance, seq, sources: ['statement'] });
    const ts = [
      st('a', 'MIB', '2026-11-10', 9000), st('b', 'MIB', '2026-11-28', 8000, 1), st('c', 'BML', '2026-11-20', 1000),
      st('d', 'MIB', '2026-12-04', 7000), st('e', 'BML', '2026-12-20', 3000),
    ];
    expect(bankBalance(ts, '2026-11')).toMatchObject({ total: 9000, change: null, asOf: '2026-11-28' });
    expect(bankBalance(ts, '2026-12')).toMatchObject({ total: 10000, change: 1000 });
    expect(bankBalance(ts, '2026')).toMatchObject({ total: 10000 });
    expect(bankBalance(ts, '2026-10')).toBe(null);
  });
});

describe('your categories', () => {
  it('renames, adds and combines categories; a combined one counts under the other', () => {
    applyCategories({ catNames: { food: 'Eating out', other: 'Nope' }, catCustom: [{ id: 'c-kids', label: 'Kids' }], catMerge: { home: 'shopping', shopping: 'c-kids', gone: 'missing' } });
    expect(cats.CAT.food.label).toBe('Eating out');
    expect(cats.CAT.other.label).toBe('Other');
    expect(cats.PICKABLE.map((c) => c.id)).toContain('c-kids');
    expect(cats.PICKABLE.map((c) => c.id)).not.toContain('home');
    expect(cats.resolveCat('home')).toBe('c-kids');
    expect(cats.resolveCat('nothing')).toBe('other');
    const s = monthSummary([{ id: 'a', title: 'Hardware', data: { dir: 'out', mvr: 50, date: '2026-12-01', cat: 'home' } }], '2026-12', {});
    expect(s.cats[0].id).toBe('c-kids');
    applyCategories({});
    expect(cats.resolveCat('home')).toBe('home');
  });
});

describe('categories', () => {
  it('tidies names and knows brands', () => {
    expect(displayName('SEAGULL GROCERY')).toBe('Seagull Grocery');
    expect(displayName('ANTHROPIC* CLAUDE SUB')).toBe('Claude (Anthropic)');
    expect(displayName('Netflix.com')).toBe('Netflix');
    expect(displayName('MWSC')).toBe('MWSC');
    expect(displayName('BAYARIND*BAYARIND')).toBe('Bayarind');
  });
  it('sorts by words, then your rules first', () => {
    expect(autoCategory({ party: 'VILLA FUEL', dir: 'out', kind: 'card' })).toBe('transport');
    expect(autoCategory({ party: 'STATE ELECTRIC COMPANY LTD', dir: 'out', kind: 'transfer' })).toBe('bills');
    expect(autoCategory({ party: 'Test Friend', dir: 'out', kind: 'transfer' })).toBe('transfers');
    expect(autoCategory({ party: 'Q-MART', dir: 'out', kind: 'card' })).toBe('groceries');
    expect(autoCategory({ party: 'SOME SHOP', title: 'Some Shop', dir: 'out', kind: 'card' }, { 'some shop': 'home' })).toBe('home');
  });
  it('moves everything from a merchant when a rule is added, except ones set by hand', () => {
    const ts = [
      { id: 'a', title: 'Corner', data: { party: 'CORNER', dir: 'out', kind: 'card', cat: 'other' } },
      { id: 'b', title: 'Corner', data: { party: 'CORNER', dir: 'out', kind: 'card', cat: 'food', catSet: true } },
    ];
    expect(recategorise(ts, { corner: 'groceries' })).toEqual([{ id: 'a', data: { ...ts[0].data, cat: 'groceries' } }]);
  });
});

describe('summary', () => {
  const all = asRecords(planImport([], [...readStatement(MIB, '90400000000001000.csv').rows, ...readStatement(BML, '7700000005678.csv').rows]));
  it('counts spending and income, leaving own transfers out', () => {
    const s = monthSummary(all, '2026-12', {});
    expect(s.spent).toBeCloseTo(2500 + 154.04 + 1500 + 337.7, 2);
    expect(s.income).toBe(0);
    expect(s.cats[0]).toMatchObject({ id: 'transfers', total: 2500 });
    expect(s.daily[2]).toBeCloseTo(2500, 2);
  });
  it('keeps November spending in November', () => {
    expect(monthSummary(all, '2026-11', {}).spent).toBeCloseTo(120.5, 2);
  });
  it('knows each account’s latest balance', () => {
    expect(balances(all).map((b) => [b.account, b.balance])).toEqual([['BML ··5678', 1662.3], ['MIB ··1000', 4225.46]]);
  });
});

describe('subscriptions', () => {
  const sub = (data, title = 'Netflix') => ({ id: 's', title, data: { cycle: 'monthly', ...data } });
  it('rolls the renewal forward, keeping the day of the month', () => {
    expect(nextRenewal(sub({ start: '2026-01-31' }), '2026-02-10')).toBe('2026-02-28');
    expect(nextRenewal(sub({ start: '2026-01-31' }), '2026-03-01')).toBe('2026-03-31');
    expect(nextRenewal(sub({ start: '2025-03-05', cycle: 'yearly' }), '2026-12-19')).toBe('2027-03-05');
  });
  it('converts at the card rate learned from a matched pair, else Settings', () => {
    const stored = asRecords(planImport([], readStatement(BML, 'x.csv').rows));
    const merged = planImport(stored, readSmsText(SMS_GBP).rows).update;
    const learned = learnedRates(merged);
    expect(learned['card:2222'].GBP).toBeCloseTo(24.1387, 3);
    expect(subMvr(sub({ amount: 13.99, currency: 'GBP' }), { learned }, 'card:2222').value).toBeCloseTo(337.7, 1);
    // Another card hasn't shown its rate: the general one.
    expect(subMvr(sub({ amount: 13.99, currency: 'GBP' }), { learned }, 'card:9999').value).toBeCloseTo(286.8, 1);
    expect(subMvr(sub({ amount: 9.99, currency: 'USD' }), {}).value).toBe(154.05);
  });
  it('is charged on the card its last charge came through, unless you picked one', () => {
    const charges = [{ data: { card: '2222', bank: 'BML' } }];
    expect(subScope(sub({}), charges)).toBe('card:2222');
    expect(subScope(sub({ scope: 'bank:MIB' }), charges)).toBe('bank:MIB');
  });
  it('finds its charges and suggests ones not added yet', () => {
    const all = asRecords(planImport([], [...readStatement(MIB, 'a.csv').rows, ...readStatement(BML, 'b.csv').rows]));
    expect(chargesFor(sub({}, 'Netflix'), all)).toHaveLength(1);
    expect(suggestions(all, [sub({}, 'Netflix')]).map((s) => s.name)).toEqual(['Google One']);
  });
  it('splits charges between two subscriptions of one name by amount', () => {
    const charge = (id, date, fx) => ({ id, title: 'Google One', data: { dir: 'out', kind: 'card', party: 'GOOGLE ONE', date, cur: 'USD', fx, mvr: fx * 15.42 } });
    const txns = [charge('a', '2026-11-03', 1.99), charge('b', '2026-11-20', 9.99), charge('c', '2026-12-03', 1.99), charge('d', '2026-12-20', 9.99)];
    const small = { id: 's1', title: 'Google One', data: { amount: 1.99, currency: 'USD' } };
    const big = { id: 's2', title: 'Google One', data: { amount: 9.99, currency: 'USD' } };
    const subs = [small, big];
    expect(chargesFor(small, txns, subs).map((t) => t.id)).toEqual(['c', 'a']);
    expect(chargesFor(big, txns, subs).map((t) => t.id)).toEqual(['d', 'b']);
    // With only the small one added, the other price is offered as a second subscription.
    const cat = (t) => ({ ...t, data: { ...t.data, cat: 'subscriptions', catSet: true } });
    expect(suggestions(txns.map(cat), [small]).map((s) => s.amount)).toEqual([9.99]);
  });
});

describe('rates per card and bank', () => {
  it('keeps USD at 15.42 unless a card or bank says otherwise', () => {
    expect(rateFor('USD', {})).toBe(15.42);
    const settings = { rateBy: { 'card:1111': { USD: 15.9 }, 'bank:BML': { USD: 15.7 } }, cards: { 2222: 'BML' } };
    expect(rateFor('USD', settings, 'card:1111')).toBe(15.9);
    expect(rateFor('USD', settings, 'card:2222')).toBe(15.7); // its bank's
    expect(rateFor('USD', settings, 'card:3333')).toBe(15.42);
    expect(mvrOf({ fx: 10, cur: 'USD', card: '1111', mvr: null }, settings)).toEqual({ value: 159, est: true });
  });
  it('takes what the bank charged over any rate', () => {
    expect(mvrOf({ fx: 10, cur: 'USD', card: '1111', mvr: 160.4 }, {})).toEqual({ value: 160.4, est: false });
  });
});

describe('a year, and money for others', () => {
  const t = (id, dir, mvr, date, account = 'A', extra = {}) => ({ id, title: id, data: { dir, mvr, date, account, kind: 'transfer', cur: 'MVR', cat: dir === 'in' ? 'income' : 'transfers', ...extra } });
  it('sums a year by month', () => {
    const s = monthSummary([t('a', 'out', 100, '2026-01-05'), t('b', 'out', 50, '2026-12-05'), t('c', 'out', 9, '2025-12-31')], '2026', {});
    expect(s.year).toBe(true);
    expect(s.spent).toBe(150);
    expect(s.buckets[0]).toBe(100);
    expect(s.buckets[11]).toBe(50);
  });
  it('cancels out money in and the same amount out, close by: neither is spending or money in', () => {
    const all = [
      t('in', 'in', 54050, '2026-12-09'), t('out', 'out', 54050, '2026-12-09', 'B'),
      t('small', 'in', 200, '2026-12-09'), t('small2', 'out', 200, '2026-12-10'),
      t('coffee', 'out', 80, '2026-12-09'), t('pay', 'in', 15000, '2026-12-01'),
      t('own', 'out', 3000, '2026-12-05', 'A', { ownAuto: true }), t('own2', 'in', 3000, '2026-12-05', 'B'),
    ];
    const ps = passPairs(all);
    expect(Object.fromEntries(ps)).toEqual({ in: 'out', out: 'in', small: 'small2', small2: 'small' });
    const s = monthSummary(withPairs(all), '2026-12', {});
    expect(s.spent).toBe(80);
    expect(s.income).toBe(15000 + 3000);
    expect(s.passed).toBe(54250);
    expect(s.moved).toBe(3000);
    // Counted by you: both halves count again.
    all[0].data.passOk = 'out';
    all[1].data.passOk = 'in';
    expect(passPairs(all).has('in')).toBe(false);
    expect(withPairs(all).filter((x) => counts(x.data)).map((x) => x.id)).toContain('out');
  });
  it('pairs a small amount only within a day, a big one within a few, the closest first', () => {
    const small = [t('i', 'in', 300, '2026-11-12'), t('o', 'out', 300, '2026-11-14')];
    expect(passPairs(small).size).toBe(0);
    const more = [
      t('in2', 'in', 23000, '2026-11-12', 'MIB'), t('far', 'out', 23000, '2026-11-20', 'BML'),
      t('out2', 'out', 23000, '2026-11-14', 'BML'), t('late', 'out', 23000, '2026-11-15', 'MIB'),
    ];
    expect(passPairs(more).get('in2')).toBe('out2');
  });
});

describe('deleted transactions', () => {
  it('are offered back by a statement that has them, never added twice', () => {
    const rows = readStatement(MIB, 'a.csv').rows;
    const stored = asRecords(planImport([], rows));
    const gone = stored[0];
    const plan = planImport(stored.slice(1), rows, { deleted: keyIndex([gone], (r) => r.id) });
    expect(plan.create).toHaveLength(0);
    expect(plan.revive).toEqual([gone.id]);
  });
});

describe('rent and an amount rule', () => {
  const stelco = (mvr) => ({ party: 'STATE ELECTRIC COMPANY LTD', title: 'State Electric Company', dir: 'out', kind: 'transfer', mvr });
  it('tells rent from the electricity bill paid to the same company by amount', () => {
    const rules = rulesFrom([
      { data: { key: 'state electric company', cat: 'bills' } },
      { data: { key: 'state electric company', cat: 'rent', amount: 9000 } },
    ]);
    expect(autoCategory(stelco(9000), rules)).toBe('rent');
    expect(autoCategory(stelco(9000.004), rules)).toBe('rent');
    expect(autoCategory(stelco(9000.5), rules)).toBe('bills');
    expect(autoCategory(stelco(1500), rules)).toBe('bills');
    expect(autoCategory(stelco(1500))).toBe('bills');
  });
  it('a transfer that says rent is rent', () => {
    expect(autoCategory({ party: 'Sample Landlord', title: 'HOUSE RENT DEC', dir: 'out', kind: 'transfer' })).toBe('rent');
    expect(autoCategory({ party: 'CURRENT ACCOUNT', dir: 'out', kind: 'transfer' })).toBe('transfers');
  });
});

// What the phone sends (functions/_lib/phoneSms.js keeps a message only when readSms reads it).
describe('SMS from the phone', () => {
  it('keeps a card transaction', () => {
    const r = readSms('Transaction from 1234 on 19/12/26 at 21:00:42 for MVR22.00 at CAFE EXAMPLE was processed. Reference No:100000000001, Approval Code:111111.');
    expect(r).toMatchObject({ date: '2026-12-19', time: '21:00', mvr: 22, cur: 'MVR', party: 'CAFE EXAMPLE', approval: '111111', dir: 'out' });
  });
  it('drops an OTP from the same number', () => {
    expect(readSms('<#> BML Internet Banking: Your One Time Password is 123456. It will expire after use or after 20/12/2026 10:16:42 MVT. Do not share your OTP. abcDEF123')).toBeNull();
  });
});

describe('POS purchase SMS', () => {
  const pos = (amt, code) => `Your POS PURCHASE from ***1234 for ${amt} MVR at SHOP EXAMPLE, MV on 20.12.26 16:54 was processed successfully. Approval Code: ${code}`;
  it('reads it like an e-commerce one', () => {
    expect(readSms(pos('36.00', '111111'))).toMatchObject({ date: '2026-12-20', time: '16:54', mvr: 36, cur: 'MVR', party: 'SHOP EXAMPLE', card: '1234', approval: '111111' });
  });
  it('splits two pasted on one line', () => {
    expect(readSmsText(`${pos('36.00', '111111')} ${pos('12.50', '222222')}`).rows).toHaveLength(2);
  });
});

describe('an ATM stamp', () => {
  it('is read year first, never its time as a day', () => {
    expect(dayFirst('2026-03-31 14-03-14')).toEqual({ date: '2026-03-31', time: '14:03' });
    expect(dayFirst('31-03-2026 14-03-14')).toEqual({ date: '2026-03-31', time: '14:03' });
  });
});

describe('a transfer between banks posted days later', () => {
  const row = (id, dir, account, date, party, raw) => ({ id, data: { date, time: null, dir, mvr: 500, account, kind: 'transfer', party, type: 'Favara', raw, own: null } });
  const items = [
    row('out', 'out', 'MIB ··1000', '2026-04-24', 'A.OWNER', 'MADVIPS20260424145857 5e4cc976fc8 | BML - A.OWNER'),
    row('friend', 'in', 'BML ··5001', '2026-04-25', 'SOME FRIEND', 'SOME FRIEND · Internet Banking'),
    row('in', 'in', 'BML ··5001', '2026-04-26', 'Test Owner', 'MIB - Test Owner · MADVIPS202604241458575e4cc976fc8'),
  ];
  it('matches by the transfer number, and leaves another person’s money alone', () => {
    const own = ownTransfers(items, { ownNames: ['Test Owner'], accounts: { list: [], cardOwner: new Map(), byKey: new Map([['MIB ··1000', {}], ['BML ··5001', {}]]) } });
    expect([own.has('out'), own.has('in'), own.has('friend')]).toEqual([true, true, false]);
  });
});
