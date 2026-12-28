/**
 * Reading bank statements (CSV) and transaction SMS into one shape:
 *
 *   { date 'YYYY-MM-DD', time 'HH:MM' | null, dir 'out' | 'in', mvr (MVR amount or null),
 *     cur (the charge's currency), fx (the amount in it when not MVR), kind 'card' | 'transfer' | 'other',
 *     party (merchant or person, as written), note, bank, account, card, balance, ref, key, source, raw }
 *
 * `key` is what makes a second import of the same row a no-op: the bank's own reference for a
 * statement row, the approval code for an SMS. Matching an SMS to its statement row (they
 * share no number) is match.js's job.
 */

import { CARD_RATE } from './money';

/* ------------------------------- CSV ------------------------------------ */

/** RFC 4180-ish: quoted fields, doubled quotes, commas and newlines inside quotes. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const s = String(text || '').replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== '')) rows.push(row);
  return rows;
}

export const num = (v) => {
  const n = parseFloat(String(v ?? '').replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? n : 0;
};

const round2 = (n) => Math.round(n * 100) / 100;

/* ------------------------------- dates ---------------------------------- */

/**
 * A day written day-first: 03-12-2026, 15/12/26, 19.12.26 — and the time after it when
 * there is one (19-34-08, 07:39:41, 02:21).
 */
export function dayFirst(str) {
  // An ATM's stamp is year first (2026-03-31 14-03-14): read it whole, or its time looks like a day.
  const atm = String(str || '').match(/\b(\d{4})-(\d{2})-(\d{2}) (\d{2})-(\d{2})-\d{2}\b/);
  if (atm) return { date: `${atm[1]}-${atm[2]}-${atm[3]}`, time: `${atm[4]}:${atm[5]}` };
  const m = String(str || '').match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b(?:\s+(?:at\s+)?(\d{1,2})[-:.](\d{2})(?:[-:.](\d{2}))?)?/);
  if (!m) return null;
  const [, d, mo, y, hh, mm] = m;
  const year = y.length === 2 ? `20${y}` : y;
  if (+mo < 1 || +mo > 12 || +d < 1 || +d > 31) return null;
  return {
    date: `${year}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`,
    time: hh != null && +hh < 24 ? `${hh.padStart(2, '0')}:${mm}` : null,
  };
}

/** 2026-12-01 00:00:00 or 2026/12/13 → 2026-12-01. */
const isoDay = (v) => {
  const m = String(v || '').match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : null;
};

const earliest = (...days) => days.filter(Boolean).sort()[0] || null;

/* ----------------------------- statements ------------------------------- */

const kindOf = (type) => (
  /pos|purchase|e-?com|card/i.test(type) ? 'card'
    : /transfer|favara|ips|remit/i.test(type) ? 'transfer'
      : 'other'
);

/** "BML - SAMPLE PERSON NAME, Deposit ref…" → "SAMPLE PERSON NAME". */
const cleanParty = (s) => String(s || '')
  .replace(/^(BML|MIB|SBI|HBL|CBM|MCB|BOC|ADK)\s*-\s*/i, '')
  .replace(/,.*$/, '')
  .replace(/\s+/g, ' ')
  .trim();

/** The account number in a statement's file name (they're named after it): last four digits. */
export function accountFromName(fileName) {
  const m = String(fileName || '').match(/\d{8,}/);
  return m ? m[0].slice(-4) : null;
}

const header = (row) => row.map((h) => h.trim().toLowerCase().replace(/\s+/g, ' '));

/**
 * MIB: POSTED DATE, VALUE DATE, TRANSACTION TYPE, REFERENCE, DESCRIPTION, AMOUNT (signed),
 * RUNNING BALANCE. The description is "when | who | acquirer"; a card payment's who is
 * "terminal@MERCHANT". The posted date of a card payment is the day it was made (the
 * description's stamp is when it settled), so the day is the earliest of the three.
 */
function readMib(rows, h, acct) {
  const col = (name) => h.indexOf(name);
  const c = {
    posted: col('posted date'), value: col('value date'), type: col('transaction type'),
    ref: col('reference'), desc: col('description'), amount: col('amount'), bal: col('running balance'),
  };
  const out = [];
  rows.forEach((r, i) => {
    const type = (r[c.type] || '').trim();
    if (!type || type.startsWith('**')) return; // B/F balance
    const amount = num(r[c.amount]);
    if (!amount) return;
    const desc = (r[c.desc] || '').trim();
    const parts = desc.split('|').map((p) => p.trim());
    const stamp = dayFirst(parts[0]);
    const date = earliest(isoDay(r[c.posted]), isoDay(r[c.value]), stamp?.date);
    const kind = kindOf(type);
    let party = parts[1] || type;
    let note = '';
    if (party.includes('@')) party = party.slice(party.indexOf('@') + 1);
    else if (kind === 'transfer') {
      // Favara rows carry an IPS id first and the person / bank after it.
      if (/^[A-Z0-9]{14,}(\s|$)/.test(party) && parts[2]) party = parts[2];
      else if (parts[2]) note = parts[2];
    }
    out.push({
      date, time: stamp && stamp.date === date ? stamp.time : null,
      dir: amount < 0 ? 'out' : 'in', mvr: round2(Math.abs(amount)), cur: 'MVR', fx: null,
      kind, party: cleanParty(party), note, bank: 'MIB', account: acct ? `MIB ··${acct}` : 'MIB', card: null,
      balance: c.bal >= 0 ? num(r[c.bal]) : null, seq: i, book: isoDay(r[c.value]) || date,
      ref: (r[c.ref] || '').trim(), type, raw: desc, source: 'statement',
    });
  });
  return out;
}

/**
 * BML: Posted Date, Effective Date, Transaction Code Description, Reference Number,
 * FT Reference Number, Transaction Description 1-3, Debit Amount, Credit Amount, Running Balance.
 * The descriptions move about by type (a transfer has the stamp first, a Favara credit last,
 * a purchase "15-12-2026 142483"); the day the money moved is the date written in them.
 */
function readBml(rows, h, acct) {
  const col = (name) => h.indexOf(name);
  const c = {
    posted: col('posted date'), eff: col('effective date'), type: col('transaction code description'),
    ref: col('reference number'), ft: col('ft reference number'),
    d1: col('transaction description 1'), d2: col('transaction description 2'), d3: col('transaction description 3'),
    debit: col('debit amount'), credit: col('credit amount'), bal: col('running balance'),
  };
  const out = [];
  rows.forEach((r, i) => {
    const debit = num(r[c.debit]);
    const credit = num(r[c.credit]);
    if (!debit && !credit) return;
    const type = (r[c.type] || '').trim();
    const d = [r[c.d1], r[c.d2], r[c.d3]].map((x) => (x || '').trim());
    const stamp = d.map(dayFirst).find(Boolean);
    const date = earliest(stamp?.date, isoDay(r[c.posted]), isoDay(r[c.eff]));
    const isWho = (x) => x && !dayFirst(x) && !/^\d+$/.test(x) && !/^internet banking$/i.test(x);
    const party = [d[1], d[0], d[2]].find(isWho) || type;
    out.push({
      date, time: stamp && stamp.date === date ? stamp.time : null,
      dir: debit ? 'out' : 'in', mvr: round2(debit || credit), cur: 'MVR', fx: null,
      kind: kindOf(type), party: cleanParty(party), note: '', bank: 'BML', account: acct ? `BML ··${acct}` : 'BML', card: null,
      balance: c.bal >= 0 ? num(r[c.bal]) : null, seq: i, book: isoDay(r[c.posted]) || date,
      ref: (r[c.ref] || r[c.ft] || '').trim(), type, raw: d.filter(Boolean).join(' · '), source: 'statement',
    });
  });
  return out;
}

/**
 * Any statement this knows: picks the layout from the header row. Returns { bank, rows } or
 * throws with a message for the screen. `account` ({ bank, last4 }) is the one it was uploaded for:
 * used when the file's name doesn't say, and refused when the file is another bank's or account's.
 */
export function readStatement(text, fileName = '', account = null) {
  const all = parseCsv(text);
  const at = all.findIndex((r) => {
    const h = header(r);
    return (h.includes('transaction type') && h.includes('amount')) || (h.includes('debit amount') && h.includes('credit amount'));
  });
  if (at < 0) throw new Error(`${fileName || 'This file'}: not a statement layout Finance knows yet (MIB or BML CSV).`);
  const h = header(all[at]);
  const body = all.slice(at + 1);
  const named = accountFromName(fileName);
  const isBml = h.includes('debit amount');
  if (account && ((account.bank && account.bank !== (isBml ? 'BML' : 'MIB')) || (named && account.last4 && named !== account.last4))) {
    throw new Error(`this is a statement of ${isBml ? 'BML' : 'MIB'}${named ? ` ··${named}` : ''}, not ${account.key}. Upload it from Import instead.`);
  }
  const acct = named || account?.last4 || null;
  const rows = isBml ? readBml(body, h, acct) : readMib(body, h, acct);
  return { bank: rows[0]?.bank || (h.includes('debit amount') ? 'BML' : 'MIB'), rows: rows.map(withKey) };
}

/* ------------------------ credit card statement -------------------------- */

const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** A PDF's words ([{ page, x, y, s }]) as lines of words, top to bottom. */
function pdfLines(items) {
  const lines = [];
  [...items].filter((i) => i.s.trim()).sort((a, b) => a.page - b.page || b.y - a.y || a.x - b.x).forEach((i) => {
    const l = lines[lines.length - 1];
    if (l && l.page === i.page && Math.abs(l.y - i.y) <= 2) l.parts.push(i);
    else lines.push({ page: i.page, y: i.y, parts: [i] });
  });
  return lines.map((l) => l.parts.sort((a, b) => a.x - b.x));
}

const isAmount = (s) => /^-?[\d,]+\.\d{2}$/.test(s);
const isBankDay = (s) => /^\d{4}\/\d{2}\/\d{2}$/.test(s);
/** The bank's own numbers under a row's type: FT26001FJ4ZX\B26, then BLAZ… / MADVIPS… / RB… / an ATM's. */
const isFtRef = (s) => /^FT\w+\\\w+$/i.test(s);
const isRef = (s) => /^[A-Z0-9]{12,}$/i.test(s) && /\d/.test(s);

/**
 * BML's account statement (PDF): the same rows as its CSV, so it is read by the same code and
 * gets the same keys. A row is "posted | type | value date | debit or credit | balance" with the
 * reference and description lines under it. Every balance must follow from the one before.
 */
function readAccountPdf(items, account) {
  const lines = pdfLines(items);
  const all = lines.map((l) => l.map((p) => p.s.trim()).join(' ')).join('\n');
  const no = (all.match(/Account Number:?\s*(\d{8,})/i) || [])[1];
  const credit = lines.flat().find((p) => p.s.trim() === 'Credit');
  const debit = lines.flat().find((p) => p.s.trim() === 'Debit');
  if (!/account statement/i.test(all) || !no || !credit || !debit) return null;
  const currency = (all.match(/Currency:?\s*([A-Z]{3})\b/i) || [])[1];
  if (currency !== 'MVR') throw new Error(`this account is in ${currency || 'another currency'}; only MVR accounts are read.`);
  const last4 = no.slice(-4);
  if (account && ((account.bank && account.bank !== 'BML') || (account.last4 && account.last4 !== last4))) {
    throw new Error(`this is a statement of BML ··${last4}, not ${account.key}. Upload it from Import instead.`);
  }

  const found = [];
  let row = null;
  lines.forEach((parts) => {
    const cells = parts.map((p) => p.s.trim());
    if (isBankDay(cells[0]) && cells.length >= 5 && isAmount(cells[cells.length - 1]) && isAmount(cells[cells.length - 2])) {
      // Which of the two money columns: the one the number sits nearer.
      const amount = parts[parts.length - 2];
      const isIn = Math.abs(amount.x - credit.x) < Math.abs(amount.x - debit.x);
      row = { posted: cells[0], type: cells[1], value: cells[cells.length - 3], amount: num(cells[cells.length - 2]), isIn, balance: num(cells[cells.length - 1]), under: [] };
      found.push(row);
    } else if (row && parts.length === 1 && parts[0].x > 100 && parts[0].x < 200) row.under.push(cells[0]);
    else row = null;
  });

  // Every page ends with its own; the last is the statement's.
  const end = num([...all.matchAll(/End Balance\s*:?\s*(-?[\d,]+\.\d{2})/gi)].pop()?.[1]);
  const follows = found.every((r, i) => !i || Math.abs(found[i - 1].balance + (r.isIn ? r.amount : -r.amount) - r.balance) < 0.005);
  if (!found.length || !follows || Math.abs(found[found.length - 1].balance - end) > 0.005) {
    throw new Error("its rows don't add up to its balances, so nothing was read.");
  }

  const h = ['posted date', 'effective date', 'transaction code description', 'reference number', 'ft reference number',
    'transaction description 1', 'transaction description 2', 'transaction description 3', 'debit amount', 'credit amount', 'running balance'];
  const rows = found.map((r) => {
    const rest = [...r.under];
    const ft = isFtRef(rest[0] || '') ? rest.shift() : '';
    const ref = isRef(rest[0] || '') ? rest.shift() : '';
    return [r.posted, r.value, r.type, ref, ft, rest[0] || '', rest[1] || '', rest.slice(2).join(' '),
      r.isIn ? '' : String(r.amount), r.isIn ? String(r.amount) : '', String(r.balance)];
  });
  return { bank: 'BML', rows: readBml(rows, h, last4).map(withKey) };
}

/**
 * MIB's account statement (PDF): the same rows as its CSV, so it is read by the same code and
 * gets the same keys. A row is "posted | value date | type | debit or credit | balance" with the
 * reference and description under the type, wrapped as they fit. Which way the money went is
 * what the balance did; the debits must add up to the statement's total.
 */
function readMibPdf(items, account) {
  const lines = pdfLines(items);
  const all = lines.map((l) => l.map((p) => p.s.trim()).join(' ')).join('\n');
  const head = lines.find((l) => ['Posted Date', 'Value Date', 'Description'].every((t) => l.some((p) => p.s.trim() === t)));
  const no = (all.match(/\bAccount(?:\s+No)?\s*:\s*(\d{15,})/i) || [])[1];
  if (!/statement of account/i.test(all) || !head || !no) return null;
  if (!/Maldivian Rufiyaa|\bMVR\b/i.test(all)) throw new Error('only MVR accounts are read.');
  const last4 = no.slice(-4);
  if (account && ((account.bank && account.bank !== 'MIB') || (account.last4 && account.last4 !== last4))) {
    throw new Error(`this is a statement of MIB ··${last4}, not ${account.key}. Upload it from Import instead.`);
  }

  // What is under a row starts where the Description heading does; footers and page headers don't.
  const descX = head.find((p) => p.s.trim() === 'Description').x;
  const found = [];
  let row = null;
  lines.forEach((parts) => {
    const cells = parts.map((p) => p.s.trim());
    const day = /^(\d{4}-\d{2}-\d{2})(?:\s+(\d{4}-\d{2}-\d{2}))?$/.exec(cells[0]);
    if (day && cells.length >= 3 && isAmount(cells[cells.length - 1]) && isAmount(cells[cells.length - 2])) {
      const value = day[2] || cells[1];
      row = { posted: day[1], value, amount: num(cells[cells.length - 2]), balance: num(cells[cells.length - 1]), text: cells.slice(day[2] ? 1 : 2, -2) };
      found.push(row);
    } else if (row && Math.abs(parts[0].x - descX) <= 3) row.text.push(cells.join(' '));
  });

  const bad = () => new Error("its rows don't add up to its balances, so nothing was read.");
  let out = 0;
  const rows = [];
  found.forEach((r, i) => {
    const text = r.text.join(' ').replace(/\s+/g, ' ').trim();
    // Kept, so the rows are numbered as in the CSV; readMib skips it.
    if (text.startsWith('**')) { rows.push([r.posted, r.value, text, '', '', '0', String(r.balance)]); return; }
    const change = i ? round2(r.balance - found[i - 1].balance) : null;
    if (change == null || Math.abs(Math.abs(change) - r.amount) > 0.005) throw bad();
    if (change < 0) out += r.amount;
    const [, type = text, ref = '', desc = ''] = /^(.*?)\s+(\d+-\d{5,})\s*\|\s*(.*)$/.exec(text) || [];
    // The PDF breaks the line where the CSV has its first " | ", after the date and time.
    rows.push([r.posted, r.value, type, ref, desc.replace(/^([\d-]{10} [\d-]{8}) (?!\|)/, '$1 | '), String(change), String(r.balance)]);
  });
  const total = (all.match(/^Total\s+([\d,]+\.\d{2})/m) || [])[1];
  if (!total || Math.abs(out - num(total)) > 0.005) throw bad();

  const h = ['posted date', 'value date', 'transaction type', 'reference', 'description', 'amount', 'running balance'];
  return { bank: 'MIB', rows: readMib(rows, h, last4).map(withKey) };
}

/** A PDF statement: MIB's or BML's account statement, or BML's credit card statement. */
export function readPdfStatement(items, fileName = '', account = null) {
  return readMibPdf(items, account) || readAccountPdf(items, account) || readCardStatement(items, fileName, account);
}

/** BML prints the shop in 25 letters, then the town: one that fills them runs into the town. */
function shopName(parts) {
  const text = parts[0].replace(/\s+/g, ' ').trim();
  if (parts.length > 2 || text.length <= 25) return text;
  return text[25] === ' ' || text[24] === ' ' ? text.slice(0, 25).trim() : text.slice(0, text.lastIndexOf(' ', 25)).trim();
}

/** USD at the card's rate in MVR. Shops here charge whole rufiyaa, so one within the rounding of a cent is it. */
function cardMvr(usd) {
  const v = usd * CARD_RATE;
  const whole = Math.round(v);
  return whole > 0 && Math.abs(v - whole) <= CARD_CENT ? whole : round2(v);
}
/** How far a cent of rounding on the card can move the MVR amount. */
export const CARD_CENT = 0.08;

/**
 * BML's credit card statement (PDF), from its words with their places: [{ page, x, y, s }].
 * A row is "date | shop, town, country (original amount) | USD amount", payments with a minus.
 * Rows carry `billed` (the USD on the bill), `balance` (USD, minus = owed) and `stTo` (the
 * statement's date: it covers up to there). The rows must add up to its total.
 */
export function readCardStatement(items, fileName = '', account = null) {
  const rows = pdfLines(items).map((l) => l.map((p) => p.s.trim()));
  const all = rows.map((r) => r.join(' ')).join('\n');
  const last4 = (all.match(/\b\d{6}X{4,}(\d{4})\b/i) || [])[1];
  const when = all.match(/\b(\d{1,2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* (\d{4})\b/i);
  if (!/credit card statement/i.test(all) || !last4 || !when) throw new Error('this PDF isn\'t a statement Finance knows yet (MIB or BML account, or BML credit card).');
  if (!/Amount\s*\(USD\)/i.test(all)) throw new Error('this card isn\'t billed in USD, which Finance can\'t read yet.');
  if (account && account.last4 && account.last4 !== last4) throw new Error(`this is a statement of Card ··${last4}, not ${account.key}. Upload it from Import instead.`);
  const stTo = `${when[3]}-${String(MON.indexOf(when[2].toLowerCase()) + 1).padStart(2, '0')}-${when[1].padStart(2, '0')}`;
  const figure = (re) => { const r = rows.find((x) => re.test(x[0]) && isAmount(x[x.length - 1])); return r ? num(r[r.length - 1]) : null; };
  let owed = figure(/^Opening Balance/i);
  const total = figure(/^Total$/i);
  const out = [];
  rows.forEach((r) => {
    const at = /^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(r[0]) && r.length > 2 && isAmount(r[r.length - 1]) && dayFirst(r[0]);
    if (!at || owed == null) return;
    const usd = num(r[r.length - 1]);
    const raw = r.slice(1, -1).join(' ').replace(/\s+/g, ' ');
    // "(GBP9.99)": what it was charged in, when that wasn't rufiyaa.
    const orig = raw.match(/\(([A-Z]{3})\s?([\d,]+(?:\.\d+)?)\)/);
    const paid = usd < 0 && /payment received/i.test(raw);
    const foreign = !paid && orig && orig[1] !== 'MVR';
    owed = round2(owed + usd);
    out.push({
      date: at.date, time: null, dir: usd < 0 ? 'in' : 'out', mvr: foreign ? round2(Math.abs(usd) * CARD_RATE) : cardMvr(Math.abs(usd)), cur: foreign ? orig[1] : 'MVR', fx: foreign ? num(orig[2]) : null,
      kind: paid ? 'other' : 'card', party: paid ? 'Card payment received' : cleanMerchant(shopName(r.slice(1, -1))), note: '',
      bank: 'BML', account: `Card ··${last4}`, card: last4, balance: -owed || 0, billed: Math.abs(usd), stTo, seq: out.length, book: at.date, ref: '',
      type: paid ? 'Card payment received' : 'Credit card', raw, source: 'statement',
    });
  });
  if (total == null || owed == null || Math.abs(owed - total) > 0.005) throw new Error(`${fileName ? '' : 'This statement: '}its rows don't add up to its total, so nothing was read.`);
  return { bank: `BML card ··${last4}`, rows: out.map(withKey) };
}

/* -------------------------------- SMS ----------------------------------- */

/** One pasted block can hold many messages: split on blank lines and before each message's opening. */
export function splitMessages(text) {
  return String(text || '')
    .split(/\n\s*\n/)
    .flatMap((b) => b.split(/(?=\bYour [A-Za-z -]+? (?:TRX|PURCHASE) from\b|\bTransaction from\b|\b[A-Za-z]+ Transfer (?:to|from) your account\b)/))
    .map((m) => m.replace(/\s+/g, ' ').trim())
    .filter((m) => m.length > 15);
}

const AMOUNT_CUR = /\b([A-Z]{3})\s?([\d,]+(?:\.\d+)?)\b|\b([\d,]+(?:\.\d+)?)\s?([A-Z]{3})\b/;
const CURRENCIES = new Set(['MVR', 'USD', 'GBP', 'EUR', 'INR', 'LKR', 'SGD', 'MYR', 'AED', 'THB', 'AUD', 'CAD', 'JPY', 'CNY', 'SAR', 'QAR', 'TRY', 'CHF', 'NZD', 'HKD', 'BDT', 'PKR']);

/** "GOOGLE *GOOGLE*ONE, US" → "GOOGLE *GOOGLE*ONE 18M"; padding and a trailing country dropped. */
const cleanMerchant = (s) => String(s || '').replace(/,\s*[A-Z]{2}\s*$/, '').replace(/\s+/g, ' ').trim();

/**
 * MIB's account messages: "Favara Transfer to your account 90400***01234 for MVR 200.00 was processed on
 * 30/11/2026 17:50:38. Ref. no. 710000000-820000001" (also Salary, and Fund Transfer from your account). They name
 * nobody; the end of the number is the one on the statement's row (`bankRef`), so the two are joined for sure.
 */
function readTransferSms(t) {
  const m = t.match(/\b([A-Za-z]+) Transfer (to|from) your account \d*\*+(\d{4,}) for ([A-Z]{3}) ?([\d,]+(?:\.\d+)?) was processed on (\d{1,2}\/\d{1,2}\/\d{4} \d{1,2}:\d{2})(?::\d{2})?\.?(?: Ref\. ?no\.? ?([\d-]+))?/i);
  if (!m) return null;
  const when = dayFirst(m[6]);
  const value = round2(num(m[5]));
  const cur = m[4].toUpperCase();
  if (!when || !value) return null;
  const salary = /^salary$/i.test(m[1]);
  const type = salary ? 'Salary' : `${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()} transfer`;
  const bankRef = (m[7] || '').match(/(\d{6,})$/)?.[1] || null;
  return withKey({
    date: when.date, time: when.time, dir: m[2].toLowerCase() === 'to' ? 'in' : 'out',
    mvr: cur === 'MVR' ? value : null, cur, fx: cur === 'MVR' ? null : value,
    kind: 'transfer', party: type, note: '', bank: 'MIB', account: `MIB ··${m[3].slice(-4)}`, card: null,
    balance: null, seq: 0, ref: bankRef || '', bankRef, unknown: !salary, type, raw: t, source: 'sms',
  });
}

/** A notification says no time: the phone's (Maldives time) is written after it, so the text is whole on its own. */
export function noticeText(text, at) {
  const t = new Date(Date.parse(at) + 5 * 3600e3).toISOString();
  return `${String(text || '').replace(/\s+/g, ' ').trim()} on ${t.slice(8, 10)}/${t.slice(5, 7)}/${t.slice(0, 4)} ${t.slice(11, 19)}`;
}

/**
 * BML's app notifications, sent by Glass Launcher, with their time added (noticeText):
 *   "You have sent MVR 305.00 from 7705*****5101 to SOMEONE" (or to 7705*****5102, an account: `far`)
 *   "You have received MVR 95.00 from SOMEONE to 7704*****5001"
 *   "You have received MVR 500.00 to your 7704*****5001 from another bank."
 * They carry no number, so a statement's row is joined by account, amount and time (match.js, sameNotice).
 */
export function readNotice(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  const m = t.match(/^You have (sent|received) ([A-Z]{3}) ?([\d,]+(?:\.\d+)?) (.+?)\.? on (\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}:\d{2})$/i);
  if (!m) return null;
  const dir = m[1].toLowerCase() === 'sent' ? 'out' : 'in';
  const ways = dir === 'out'
    ? [/^from (?:your )?\d{2,}\*+(\d{4}) to (.+)$/i]
    : [/^to (?:your )?\d{2,}\*+(\d{4}) from (.+)$/i, /^from (.+) to (?:your )?\d{2,}\*+(\d{4})$/i];
  const at = ways.map((re) => m[4].match(re));
  const last4 = at[0]?.[1] || at[1]?.[2];
  const who = (at[0]?.[2] || at[1]?.[1] || '').trim();
  const when = dayFirst(m[5]);
  const value = round2(num(m[3]));
  if (!last4 || !who || !when || !value) return null;
  const cur = m[2].toUpperCase();
  const other = who.match(/^(?:your )?\d{2,}\*+(\d{4})$/i);
  const unknown = /^another bank$/i.test(who);
  const type = unknown ? 'Favara transfer' : 'Transfer';
  return {
    date: when.date, time: when.time, dir,
    mvr: cur === 'MVR' ? value : null, cur, fx: cur === 'MVR' ? null : value,
    kind: 'transfer', party: unknown ? type : other ? `BML ··${other[1]}` : who, note: '', bank: 'BML', account: `BML ··${last4}`, card: null,
    balance: null, seq: 0, ref: '', notice: true, far: other ? `BML ··${other[1]}` : null, unknown, type, raw: t, source: 'sms', key: `sms:${hash(t)}`,
  };
}

/**
 * One transaction SMS → a transaction, or null when it isn't one (OTPs, declines).
 * Knows the two card formats seen so far and falls back to "amount CUR … at MERCHANT … date".
 */
export function readSms(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t || /declin|unsuccessful|not processed|failed|insufficient|\bOTP\b|one[- ]time/i.test(t)) return null;

  const moved = readNotice(t) || readTransferSms(t);
  if (moved) return moved;

  let card = null; let amount = null; let cur = null; let party = null; let when = null; let approval = null;

  // "Your E-COMMERCE TRX (or POS PURCHASE) from ***1234 for 4.99 USD at GOOGLE *GOOGLE*ONE, US on 19.12.26 02:21 …"
  let m = t.match(/(?:TRX|PURCHASE) from \**(\d{4}) for ([\d,]+(?:\.\d+)?) ([A-Z]{3}) at (.+?) on (\d{1,2}\.\d{1,2}\.\d{2,4} \d{1,2}:\d{2})/i);
  if (m) {
    [, card, amount, cur, party] = m;
    when = dayFirst(m[5]);
  }
  // "Transaction from 5678 on 15/12/26 at 07:39:41 for GBP9.99 at Netflix.com was processed."
  if (!m) {
    m = t.match(/Transaction from \**(\d{4}) on (\d{1,2}\/\d{1,2}\/\d{2,4}) at (\d{1,2}:\d{2}(?::\d{2})?) for ([A-Z]{3}) ?([\d,]+(?:\.\d+)?) at (.+?)\s+was\b/i);
    if (m) {
      [, card, , , cur, amount, party] = m;
      when = dayFirst(`${m[2]} ${m[3]}`);
    }
  }
  if (!m) {
    const a = t.match(AMOUNT_CUR);
    const pick = a && (CURRENCIES.has(a[1]) ? [a[1], a[2]] : CURRENCIES.has(a[4]) ? [a[4], a[3]] : null);
    if (!pick) return null;
    [cur, amount] = pick;
    party = (t.match(/\bat ([^,]+?)(?:\s+on\b|\s+was\b|,|\.\s|$)/i) || [])[1] || null;
    when = dayFirst(t);
    card = (t.match(/(?:card|from|ending)\s*(?:no\.?\s*)?\**(\d{4})\b/i) || [])[1] || null;
    if (!party || !when) return null;
  }
  approval = (t.match(/Approval Code:?\s*(\d+)/i) || [])[1] || null;
  const ref = (t.match(/Reference No:?\s*(\d+)/i) || [])[1] || null;
  const value = round2(num(amount));
  if (!value || !when) return null;
  cur = cur.toUpperCase();
  const dir = /refund|reversal|credited|received/i.test(t) ? 'in' : 'out';
  return withKey({
    date: when.date, time: when.time, dir,
    mvr: cur === 'MVR' ? value : null, cur, fx: cur === 'MVR' ? null : value,
    kind: 'card', party: cleanMerchant(party), note: '', bank: null, account: card ? `Card ··${card}` : 'Card', card,
    balance: null, seq: 0, ref: approval || ref || '', approval, type: 'SMS', raw: t, source: 'sms',
  });
}

/** All the transactions in pasted / uploaded SMS text, and how many messages were not understood. */
export function readSmsText(text) {
  const msgs = splitMessages(text);
  const rows = [];
  let skipped = 0;
  msgs.forEach((m) => {
    const r = readSms(m);
    if (r) rows.push(r);
    else skipped++;
  });
  return { rows, skipped };
}

/* -------------------------------- keys ---------------------------------- */

/** A short stable hash (FNV-1a) for rows with no number of their own. */
export function hash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

function withKey(r) {
  let key;
  if (r.source === 'sms') {
    const amt = `${r.fx ?? r.mvr}${r.cur}`;
    key = r.ref ? `sms:${r.card || ''}:${r.ref}:${amt}` : `sms:${hash(`${r.date}|${r.time}|${amt}|${r.party.toUpperCase()}`)}`;
  } else {
    key = r.ref ? `st:${r.bank}:${r.ref}` : `st:${r.bank}:${hash(`${r.account}|${r.date}|${r.dir}|${r.mvr}|${r.raw}|${r.balance}`)}`;
  }
  return { ...r, key };
}
