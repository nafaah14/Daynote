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
 * throws with a message for the screen.
 */
export function readStatement(text, fileName = '') {
  const all = parseCsv(text);
  const at = all.findIndex((r) => {
    const h = header(r);
    return (h.includes('transaction type') && h.includes('amount')) || (h.includes('debit amount') && h.includes('credit amount'));
  });
  if (at < 0) throw new Error(`${fileName || 'This file'}: not a statement layout Finance knows yet (MIB or BML CSV).`);
  const h = header(all[at]);
  const body = all.slice(at + 1);
  const acct = accountFromName(fileName);
  const rows = h.includes('debit amount') ? readBml(body, h, acct) : readMib(body, h, acct);
  return { bank: rows[0]?.bank || (h.includes('debit amount') ? 'BML' : 'MIB'), rows: rows.map(withKey) };
}

/* -------------------------------- SMS ----------------------------------- */

/** One pasted block can hold many messages: split on blank lines and before each message's opening. */
export function splitMessages(text) {
  return String(text || '')
    .split(/\n\s*\n/)
    .flatMap((b) => b.split(/(?=\bYour [A-Za-z -]+? (?:TRX|PURCHASE) from\b|\bTransaction from\b)/))
    .map((m) => m.replace(/\s+/g, ' ').trim())
    .filter((m) => m.length > 15);
}

const AMOUNT_CUR = /\b([A-Z]{3})\s?([\d,]+(?:\.\d+)?)\b|\b([\d,]+(?:\.\d+)?)\s?([A-Z]{3})\b/;
const CURRENCIES = new Set(['MVR', 'USD', 'GBP', 'EUR', 'INR', 'LKR', 'SGD', 'MYR', 'AED', 'THB', 'AUD', 'CAD', 'JPY', 'CNY', 'SAR', 'QAR', 'TRY', 'CHF', 'NZD', 'HKD', 'BDT', 'PKR']);

/** "GOOGLE *GOOGLE*ONE, US" → "GOOGLE *GOOGLE*ONE 18M"; padding and a trailing country dropped. */
const cleanMerchant = (s) => String(s || '').replace(/,\s*[A-Z]{2}\s*$/, '').replace(/\s+/g, ' ').trim();

/**
 * One transaction SMS → a transaction, or null when it isn't one (OTPs, declines).
 * Knows the two card formats seen so far and falls back to "amount CUR … at MERCHANT … date".
 */
export function readSms(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t || /declin|unsuccessful|not processed|failed|insufficient|\bOTP\b|one[- ]time/i.test(t)) return null;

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
