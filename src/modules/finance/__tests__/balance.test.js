import { describe, it, expect } from 'vitest';
import { buildAccounts, positions, movesOf, compare, looseCards, breakdown, isWithdrawal, isCardPayment, keyFor } from '../balance';
import { planImport } from '../match';
import { readStatement, readCardStatement, readPdfStatement, readSms } from '../parse';
import { counts, monthSummary } from '../money';
import { maybeYours } from '../review';

// Made-up accounts and amounts.
const A = 'MIB ··1000';
const S = 'MIB ··2000';
const B = 'BML ··5678';
const K = 'Card ··3456';
let n = 0;
const txn = (d) => ({ id: `t${++n}`, title: d.title || 'X', createdAt: d.createdAt || '2026-12-20T00:00:00Z', data: { dir: 'out', cur: 'MVR', fx: null, kind: 'other', party: '', sources: ['statement'], seq: 0, ...d } });
const st = (account, date, dir, mvr, balance, more = {}) => txn({ account, bank: account.slice(0, 3), date, book: date, dir, mvr, balance, ...more });
const sms = (card, date, mvr, more = {}) => txn({ account: `Card ··${card}`, card, date, mvr, kind: 'card', sources: ['sms'], balance: null, ...more });
const acc = (data, title) => ({ id: `a-${data.key}`, title: title || data.key, data });
const at = (recs, txns, settings = {}, until = null) => {
  const ctx = buildAccounts(recs, txns, settings);
  const p = positions(ctx, txns, settings, until, '2026-12-23');
  return { ctx, ...p, of: (k) => p.accounts.find((a) => a.key === k) };
};

describe('balances', () => {
  it('is the statement’s last balance, less what isn’t on it yet', () => {
    const ts = [
      st(A, '2026-12-01', 'in', 1000, 5000), st(A, '2026-12-14', 'out', 200, 4800, { card: '1111', kind: 'card' }),
      sms('1111', '2026-12-20', 312), sms('1111', '2026-12-12', 50), sms('1111', '2026-11-20', 75),
    ];
    const p = at([], ts);
    // 312 after it and 50 still pending; 75 made weeks before its last day never came.
    expect(p.of(A)).toMatchObject({ balance: 4438, statementTo: '2026-12-14', old: false });
    expect(p.of(A).since.map((r) => r.t.data.mvr)).toEqual([312, 50]);
  });

  it('finds the last row of the day whichever way the file is written, and across files', () => {
    const up = [st(A, '2026-12-14', 'out', 100, 900, { seq: 1 }), st(A, '2026-12-14', 'out', 300, 600, { seq: 2 })];
    const down = [st(A, '2026-12-14', 'out', 300, 600, { seq: 1 }), st(A, '2026-12-14', 'out', 100, 900, { seq: 2 })];
    expect(at([], up).of(A).balance).toBe(600);
    expect(at([], down).of(A).balance).toBe(600);
  });

  it('counts from a balance you typed, until a later statement', () => {
    const rec = acc({ key: A, kind: 'bank', bank: 'MIB', last4: '1000', cards: ['1111'], anchor: { date: '2026-12-16', time: '12:00', at: '2026-12-16T07:00:00Z', balance: 3000 } });
    const before = st(A, '2026-12-14', 'out', 10, 9999);
    const ts = [before, sms('1111', '2026-12-15', 40), sms('1111', '2026-12-16', 5, { time: '09:00' }), sms('1111', '2026-12-16', 25, { time: '18:00' }), sms('1111', '2026-12-18', 100)];
    expect(at([rec], ts).of(A).balance).toBe(2875);
    expect(at([rec], [...ts, st(A, '2026-12-30', 'out', 1, 2500)]).of(A).balance).toBe(2500);
  });

  it('a credit card is what you owe, taken off the total', () => {
    const recs = [acc({ key: K, kind: 'card', bank: 'BML', last4: '3456', anchor: { date: '2026-12-10', time: '10:00', at: '2026-12-10T05:00:00Z', balance: -1000 } }, 'Credit card')];
    const p = at(recs, [st(A, '2026-12-14', 'in', 100, 5000), sms('3456', '2026-12-15', 500)]);
    expect(p.of(K).balance).toBe(-1500);
    expect(p).toMatchObject({ have: 5000, owe: 1500, total: 3500 });
  });

  it('knows the start of a month from the statement that begins in it', () => {
    const ts = [st(A, '2026-12-02', 'out', 100, 900, { seq: 1 }), st(A, '2026-12-02', 'out', 50, 850, { seq: 2 }), st(A, '2026-12-09', 'in', 500, 1350)];
    expect(at([], ts, {}, '2026-11-30').of(A).balance).toBe(1000);
    expect(at([], ts, {}, '2026-12-05').of(A).balance).toBe(850);
    expect(at([], ts, {}, '2026-08-31').of(A).balance).toBe(null);
  });

  it('works back from today’s balance on an account just added', () => {
    const rec = acc({ key: K, kind: 'card', last4: '3456', anchor: { date: '2026-12-23', time: '12:00', at: '2026-12-23T07:00:00Z', balance: -800 } });
    expect(at([rec], [sms('3456', '2026-12-10', 300)], {}, '2026-11-30').of(K).balance).toBe(-500);
  });
});

describe('moves between accounts', () => {
  const card = acc({ key: K, kind: 'card', bank: 'MIB', last4: '3456', anchor: { date: '2026-12-01', time: '00:00', at: '2026-12-01T00:00:00Z', balance: -2000 } }, 'Credit card');
  const pay = () => ({ key: 'st:MIB:9', source: 'statement', date: '2026-12-16', book: '2026-12-16', dir: 'out', mvr: 2000, cur: 'MVR', fx: null, kind: 'card', type: 'Credit Card Payment', party: 'Credit Card Payment', bank: 'MIB', account: A, balance: 500 });
  const asRecs = (p) => p.create.map((c, i) => ({ id: `r${i}`, title: c.title, data: c.data }));

  it('paying a credit card is spending until the card is an account, then a move that lowers what you owe', () => {
    const before = asRecs(planImport([], [pay()], { settings: {} }));
    expect(counts(before[0].data)).toBe(true);
    const accounts = buildAccounts([card], before);
    const [u] = planImport(before, [], { settings: { accounts } }).update;
    expect(u.data).toMatchObject({ ownAuto: true, ownWhy: 'card' });
    const after = [{ ...before[0], data: u.data }];
    expect(monthSummary(after, '2026-12', {}).spent).toBe(0);
    expect(at([card], after).of(K).balance).toBe(0);
    expect(movesOf(accounts, after)).toMatchObject([{ from: A, to: K, amount: 2000, both: false }]);
  });

  it('never counts the card’s own row of that payment, nor adds it twice', () => {
    const accounts = buildAccounts([card], []);
    const inRow = { ...pay(), key: 'st:MIB:10', date: '2026-12-17', book: '2026-12-17', dir: 'in', type: 'Payment', party: 'Payment', account: K, balance: null };
    const recs = asRecs(planImport([], [pay(), inRow], { settings: { accounts } }));
    expect(recs.every((r) => !counts(r.data))).toBe(true);
    const [m] = movesOf(buildAccounts([card], recs), recs);
    expect(m).toMatchObject({ from: A, to: K, both: true });
    expect(at([card], recs).of(K).balance).toBe(0);
  });

  it('puts a move you typed on both accounts, and joins the statement row when it comes', () => {
    const recs = [acc({ key: S, kind: 'savings', bank: 'MIB', last4: '2000', anchor: { date: '2026-12-01', time: '00:00', at: '2026-12-01T00:00:00Z', balance: 100 } })];
    const mv = txn({ account: A, bank: 'MIB', date: '2026-12-18', dir: 'out', mvr: 400, kind: 'transfer', party: 'Savings', own: true, other: S, sources: ['manual'], keys: ['manual:1'] });
    const old = st(A, '2026-12-14', 'in', 1, 1000);
    const p = at(recs, [old, mv]);
    expect([p.of(A).balance, p.of(S).balance, p.total]).toEqual([600, 500, 1100]);
    const row = { key: 'st:MIB:7', source: 'statement', date: '2026-12-18', book: '2026-12-18', dir: 'out', mvr: 400, cur: 'MVR', fx: null, kind: 'transfer', type: 'Transfer', party: 'SOMEONE', bank: 'MIB', account: A, balance: 600 };
    const plan = planImport([old, mv], [row], { settings: { accounts: buildAccounts(recs, [old, mv]) } });
    expect(plan.create).toHaveLength(0);
    const joined = plan.update.find((u) => u.id === mv.id).data;
    expect(joined).toMatchObject({ own: true, other: S, sources: ['manual', 'statement'], balance: 600 });
    expect(at(recs, [old, { ...mv, data: joined }]).total).toBe(1100);
  });

  it('cash you took out is spent, unless it goes to Cash', () => {
    const recs = [acc({ key: 'Cash', kind: 'cash', anchor: { date: '2026-12-14', time: '23:59', at: '2026-12-20T00:00:00Z', balance: 0 } })];
    const w = st(A, '2026-12-15', 'out', 500, 500, { type: 'ATM Withdrawal' });
    expect(isWithdrawal(w.data)).toBe(true);
    expect(counts(w.data)).toBe(true);
    const kept = { ...w, data: { ...w.data, own: true, other: 'Cash' } };
    const coffee = txn({ account: 'Cash', kind: 'cash', date: '2026-12-16', mvr: 45, sources: ['manual'] });
    expect(counts(kept.data)).toBe(false);
    expect(at(recs, [kept, coffee]).of('Cash').balance).toBe(455);
  });

  it('knows a card payment from a payment by card', () => {
    expect(isCardPayment({ dir: 'out', type: 'Credit Card Payment', party: 'X' })).toBe(true);
    expect(isCardPayment({ dir: 'out', type: 'POS Payment', party: 'SEAGULL GROCERY' })).toBe(false);
  });
});

describe('cards and checking', () => {
  it('learns which account a debit card is on from an SMS that joined its statement row', () => {
    const ts = [st(B, '2026-12-10', 'out', 60, 940, { card: '7777', kind: 'card', sources: ['sms', 'statement'] }), sms('7777', '2026-12-15', 40), sms('9999', '2026-12-15', 10)];
    const p = at([], ts);
    expect(p.of(B).balance).toBe(900);
    expect(looseCards(p.ctx, ts)).toEqual([{ card: '9999', count: 1, last: '2026-12-15' }]);
  });

  it('uses the bank given for a card only when it has one account there', () => {
    const one = [st(A, '2026-12-01', 'in', 1, 100)];
    expect(buildAccounts([], one, { cards: { 1111: 'MIB' } }).cardOwner.get('1111')).toBe(A);
    expect(buildAccounts([], [...one, st(S, '2026-12-01', 'in', 1, 100)], { cards: { 1111: 'MIB' } }).cardOwner.has('1111')).toBe(false);
  });

  it('says how far off the bank is, and points at the one entry that explains it', () => {
    const ts = [st(A, '2026-12-14', 'out', 1, 1000, { card: '1111', kind: 'card' }), sms('1111', '2026-12-18', 200)];
    const p = at([], ts).of(A);
    expect(compare(p, 800)).toMatchObject({ diff: 0, suspect: null });
    expect(compare(p, 650)).toMatchObject({ diff: -150, dir: 'out', amount: 150, suspect: null });
    expect(compare(p, 1000).suspect.t.data.mvr).toBe(200);
  });

  it('joins one you added by hand to its statement row, under the bank’s name when you had none', () => {
    const mine = txn({ title: 'Not known yet', account: A, bank: 'MIB', date: '2026-12-15', mvr: 200, unknown: true, sources: ['manual'], keys: ['manual:2'], cat: 'other' });
    const row = { key: 'st:MIB:8', source: 'statement', date: '2026-12-17', book: '2026-12-17', dir: 'out', mvr: 200, cur: 'MVR', fx: null, kind: 'card', type: 'POS Payment', party: 'SEAGULL GROCERY', bank: 'MIB', account: A, balance: 10 };
    const p = planImport([mine], [row]);
    expect(p.create).toHaveLength(0);
    expect(p.update[0]).toMatchObject({ title: 'Seagull Grocery', data: { date: '2026-12-17', cat: 'groceries', unknown: false } });
    expect(planImport([mine], [{ ...row, account: B, bank: 'BML' }]).create).toHaveLength(1);
  });

  it('takes an uploaded file for the account it was uploaded to, unless it is another’s', () => {
    const csv = '"POSTED DATE","VALUE DATE","TRANSACTION TYPE",REFERENCE,DESCRIPTION,AMOUNT,"RUNNING BALANCE"\n"2026-12-03 00:00:00","2026-12-03 00:00:00","POS Payment",1-9,"03-12-2026 01-06-09 | -1@SHOP | VISA",-10,90';
    const to = { key: S, bank: 'MIB', last4: '2000' };
    expect(readStatement(csv, 'statement.csv', to).rows[0].account).toBe(S);
    expect(() => readStatement(csv, '90100000001000.csv', to)).toThrow(/not MIB ··2000/);
    expect(() => readStatement(csv, 'x.csv', { key: B, bank: 'BML', last4: '5678' })).toThrow(/statement of MIB/);
    expect(keyFor('card', 'BML', '3456')).toBe(K);
  });

  it('asks about a name close to yours once, never one you answered', () => {
    const t = txn({ kind: 'transfer', party: 'A. SAMPLE', account: B, date: '2026-12-09', mvr: 1500 });
    const fin = { txns: [t], learnedNames: [], settings: { ownNames: ['Test Owner Sample'], notOwn: [], rates: {} } };
    expect(maybeYours(fin).map((g) => g.party)).toEqual(['A. SAMPLE']);
    expect(maybeYours({ ...fin, settings: { ...fin.settings, notOwn: ['A. SAMPLE'] } })).toEqual([]);
  });
});

describe('a credit card billed in USD', () => {
  // Made-up statement: words with their places, as the PDF gives them.
  const words = (rows, { total = '20.00', card = '400000XXXXXX3456' } = {}) => {
    const out = [];
    const put = (y, ...cells) => cells.forEach(([x, s]) => out.push({ page: 1, x, y, s }));
    put(767, [454, 'Statement Date']); put(753, [459, '10 Dec 2026']); put(723, [440, card]); put(566, [459, '31 Dec 2026']);
    put(546, [60, 'Bank of Maldives VISA Credit Card Statement']); put(491, [60, 'Date'], [156, 'Description'], [480, 'Amount(USD)']);
    put(479, [156, 'Opening Balance'], [520, '10.00']);
    rows.forEach((r, i) => put(468 - i * 11, ...r));
    put(300, [159, 'Total'], [516, total]);
    return out;
  };
  const rows = words([
    [[60, '11/11/26'], [156, 'CORNER SHOP'], [247, 'HULHUMALE'], [313, 'MV'], [520, '4.54']],
    [[60, '14/11/26'], [156, 'VERY LONG SHOP NAME HERE HULHUMALE'], [353, 'MV'], [516, '105.00']],
    [[60, '26/11/26'], [156, 'NETFLIX.COM'], [249, 'LOS GATOS GB (GBP9.99)'], [520, '0.46']],
    [[60, '01/12/26'], [156, 'PAYMENT RECEIVED -  THANK YOU (USD100.00)'], [508, '-100.00']],
  ]);
  const read = () => readCardStatement(rows).rows;
  const asRecs = (p) => p.create.map((c, i) => ({ id: `c${i}`, title: c.title, data: c.data }));
  const bankPay = { key: 'st:BML:1', source: 'statement', date: '2026-11-30', book: '2026-11-30', dir: 'out', mvr: 1542, cur: 'MVR', fx: null, kind: 'card', type: 'Credit Card Payment', party: 'Credit Card Payment', bank: 'BML', account: B, balance: 1000, ref: '1' };

  it('reads each row, its shop, MVR at 15.42 and the running balance owed', () => {
    expect(read().map((r) => [r.date, r.dir, r.party, r.billed, r.mvr, r.balance])).toEqual([
      ['2026-11-11', 'out', 'CORNER SHOP', 4.54, 70, -14.54],
      ['2026-11-14', 'out', 'VERY LONG SHOP NAME HERE', 105, 1619.1, -119.54],
      ['2026-11-26', 'out', 'NETFLIX.COM', 0.46, 7.09, -120],
      ['2026-12-01', 'in', 'Card payment received', 100, 1542, -20],
    ]);
    expect(read()[2]).toMatchObject({ cur: 'GBP', fx: 9.99, account: K, stTo: '2026-12-10' });
    expect(new Set(read().map((r) => r.key)).size).toBe(4);
  });

  it('refuses one whose rows don’t add up, another card’s, and other PDFs', () => {
    expect(() => readCardStatement(words([], { total: '99.00' }))).toThrow(/add up/);
    expect(() => readCardStatement(rows, '', { key: 'Card ··1111', last4: '1111' })).toThrow(/not Card ··1111/);
    expect(() => readCardStatement([{ page: 1, x: 0, y: 0, s: 'Invoice' }])).toThrow(/isn't a statement Finance knows/);
  });

  it('its first statement adds the card and turns the bank’s payment into a move', () => {
    const had = asRecs(planImport([], [bankPay]));
    expect(counts(had[0].data)).toBe(true);
    const p = planImport(had, read());
    const recs = [...asRecs(p), { ...had[0], id: 'bank', data: p.update[0].data }];
    expect(recs.filter((r) => !counts(r.data))).toHaveLength(2);
    const at1 = at([], recs);
    expect(at1.of(K)).toMatchObject({ kind: 'card', currency: 'USD', balance: -20, mvr: -308.4, statementTo: '2026-12-10' });
    expect(at1).toMatchObject({ have: 1000, owe: 308.4, total: 691.6 });
    expect(movesOf(at1.ctx, recs)).toMatchObject([{ from: B, to: K, amount: 1542, both: true }]);
    expect(planImport(recs, read()).create).toHaveLength(0);
  });

  it('a payment since the statement lowers what you owe, in USD', () => {
    const recs = [...asRecs(planImport([], read())), { id: 'p2', title: 'Pay', data: { ...bankPay, date: '2026-12-15', book: '2026-12-15', mvr: 154.2, ownAuto: true, ownWhy: 'card', sources: ['statement'], keys: ['x'] } }];
    expect(at([], recs).of(K).balance).toBe(-10);
  });

  it('joins an SMS in MVR to its USD row, keeping the exact MVR', () => {
    const msg = readSms('Transaction from 3456 on 11/11/26 at 07:39:41 for MVR70.05 at CORNER SHOP was processed. Reference No:1, Approval Code:2.');
    const p = planImport([], [msg, ...read()]);
    expect(p).toMatchObject({ merged: 1, fresh: 4 });
    expect(p.create[0].data).toMatchObject({ mvr: 70.05, billed: 4.54, time: '07:39', account: K });
  });
});

describe('BML account statement as PDF', () => {
  // Made-up statement, laid out as the bank's.
  const words = (end = '1,100.00', currency = 'MVR') => {
    const out = [];
    let y = 800;
    const put = (...cells) => { y -= 9; cells.forEach(([x, s]) => out.push({ page: 1, x, y, s })); };
    put([257, 'Account Statement']); put([60, 'Account Number:'], [130, '7700000005678']); put([60, 'Currency:'], [130, currency]);
    put([60, 'Posting Date'], [130, 'Particulars'], [312, 'Value Date'], [401, 'Debit'], [454, 'Credit'], [505, 'Balance']);
    put([60, '2026/12/01'], [130, 'Favara Credit'], [315, '2026/12/01'], [457, '600.00'], [508, '1,600.00']);
    ['FT26001AAAAA\\MV1', 'MADVIPS20261130000000abcdef', 'MIB - Test Owner', '90400000000001234', '30-11-2026 18-49-01'].forEach((s) => put([130, s]));
    put([60, '2026/12/02'], [130, 'Transfer Debit'], [315, '2026/12/02'], [394, '500.00'], [508, '1,100.00']);
    ['FT26002BBBBB\\B26', 'BLAZ000000000001', '01-12-2026 09-10-00', 'TEST FRIEND', 'Internet Banking'].forEach((s) => put([130, s]));
    put([457, 'End Balance : ' + end]);
    return out;
  };

  it('reads it as the CSV would, under the same keys', () => {
    const { rows } = readPdfStatement(words());
    const csv = [
      'Posted Date,Effective Date,Transaction Code Description,Reference Number,FT Reference Number,Transaction Description 1,Transaction Description 2,Transaction Description 3,Debit Amount,Credit Amount,Running Balance',
      '2026/12/01,2026/12/01,Favara Credit,MADVIPS20261130000000abcdef,FT26001AAAAA\\MV1,MIB - Test Owner,90400000000001234,30-11-2026 18-49-01,,600.00,"1,600.00"',
      '2026/12/02,2026/12/02,Transfer Debit,BLAZ000000000001,FT26002BBBBB\\B26,01-12-2026 09-10-00,TEST FRIEND,Internet Banking,500.00,,"1,100.00"',
    ].join('\n');
    const same = readStatement(csv, '7700000005678.csv').rows;
    const pick = (r) => [r.key, r.date, r.time, r.dir, r.mvr, r.party, r.account, r.balance, r.book];
    expect(rows.map(pick)).toEqual(same.map(pick));
  });

  it('never adds a row twice, even under another reference', () => {
    const { rows } = readPdfStatement(words());
    const stored = planImport([], rows.map((r) => ({ ...r, key: 'old:' + r.key }))).create.map((c, i) => ({ id: 'p' + i, ...c }));
    expect(planImport(stored, rows)).toMatchObject({ dup: 2, fresh: 0 });
  });

  it('refuses rows that don’t add up, another currency and another account', () => {
    expect(() => readPdfStatement(words('999.00'))).toThrow(/add up/);
    expect(() => readPdfStatement(words('1,100.00', 'USD'))).toThrow(/MVR/);
    expect(() => readPdfStatement(words(), '', { key: 'BML ··1111', bank: 'BML', last4: '1111' })).toThrow(/not BML ··1111/);
  });
});

describe('a transfer between two accounts of one bank', () => {
  const side = (account, dir, balance) => ({ key: 'st:BML:BLAZ0001', source: 'statement', date: '2026-12-02', book: '2026-12-02', time: '22:08', dir, mvr: 2500, cur: 'MVR', fx: null, kind: 'transfer', type: 'Transfer', party: 'TEST OWNER', bank: 'BML', account, balance });
  const rows = [side('BML ··1111', 'out', 100), side('BML ··2222', 'in', 5000)];

  it('keeps both sides though the bank gives them one reference, and reads them as a move', () => {
    const p = planImport([], rows);
    expect(p).toMatchObject({ fresh: 2, dup: 0 });
    expect(p.create.map((c) => c.data.ownAuto)).toEqual([true, true]);
    const stored = p.create.map((c, i) => ({ id: 'x' + i, ...c }));
    expect(planImport(stored, rows)).toMatchObject({ fresh: 0, dup: 2 });
    expect(planImport([stored[0]], rows)).toMatchObject({ fresh: 1, dup: 1 });
  });
});

describe('a month, account by account', () => {
  const card = acc({ key: K, kind: 'card', bank: 'BML', last4: '3456', anchor: { date: '2026-11-30', time: '23:00', at: '2026-11-30T18:00:00Z', balance: -100 } });
  const ts = [
    st(A, '2026-11-28', 'in', 10, 1000),
    st(A, '2026-12-02', 'in', 500, 1500), st(A, '2026-12-03', 'out', 200, 1300),
    st(A, '2026-12-04', 'out', 300, 1000, { ownAuto: true, kind: 'transfer' }), st(S, '2026-12-04', 'in', 300, 800, { ownAuto: true, kind: 'transfer' }),
    sms('3456', '2026-12-10', 50), sms('9999', '2026-12-11', 7),
  ];
  const b = () => breakdown(buildAccounts([card], ts), ts, {}, '2026-12', true);

  it('has start, in, spent, moved and end for each, and they add up', () => {
    const r = b().rows.find((x) => x.key === A);
    expect(r).toMatchObject({ start: 1000, came: 500, spent: 200, moved: -300, end: 1000, gap: 0 });
    expect(b().rows.find((x) => x.key === K)).toMatchObject({ start: -100, spent: 50, end: -150, gap: 0 });
  });
  it('counts money on no account apart, so the total spent is the month’s', () => {
    expect(b().loose).toEqual({ came: 0, spent: 7 });
    expect(b().total.spent).toBe(257);
    expect(monthSummary(ts, '2026-12', {}).spent).toBe(257);
  });
  it('says what the transactions don’t explain', () => {
    const gappy = [st(A, '2026-11-28', 'in', 10, 1000), st(A, '2026-12-20', 'out', 100, 600)];
    expect(breakdown(buildAccounts([], gappy), gappy, {}, '2026-12', true).rows[0].gap).toBe(-300);
  });
});
