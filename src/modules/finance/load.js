/**
 * Finance's records made ready to work with, and a plan turned back into records — no React, so
 * the app (store.js) and the server (the home-screen widget's approve) work from the same code.
 */
import { planImport, rulesFrom, ownTransfers, keyIndex } from './match';
import { DEFAULT_RATES, learnedRates, withPairs } from './money';
import { applySplits } from './split';
import { applyCategories } from './categories';
import { buildAccounts, markCardPayments } from './balance';
import { refsOf } from './ties';
import { applyDebts, debtTxns } from './debts';

export const TXN = 'finance.txn';
export const SUB = 'finance.sub';
export const RULE = 'finance.rule';
export const SETTINGS = 'finance.settings';
export const IMPORT = 'finance.import';
export const ACCOUNT = 'finance.account';
export const TRIP = 'finance.trip';
export const GOAL = 'finance.goal';
/** Money to get back, or to return (debts.js). */
export const DEBT = 'finance.debt';
/** The Payments module's records, tied to transactions in payties.js. */
export const PAY_ITEM = 'payments.item';
export const PAY_TX = 'payments.tx';
/** The figures the phone's home screen draws (figures.js). */
export const WIDGET = 'finance.widget';

const byWhen = (a, b) => `${b.data.date}${b.data.time || ''}`.localeCompare(`${a.data.date}${a.data.time || ''}`) || (b.data.seq ?? 0) - (a.data.seq ?? 0);

/** Everything Finance knows, from every record (deleted ones too). */
export function financeFrom(all) {
  const query = ({ type }) => all.filter((r) => r.type === type && !r.deletedAt);
    // Same amount in and out → both cancel out (passWith), worked out fresh every time.
    const debtRecs = query({ type: DEBT });
    const debtOf = debtTxns(debtRecs);
    let txns = withPairs(query({ type: TXN }).sort(byWhen), debtOf);
    const subs = query({ type: SUB });
    const ruleRecs = query({ type: RULE });
    const settingsRec = query({ type: SETTINGS })[0] || null;
    const s = settingsRec?.data || {};
    // Your category names, added and combined categories, before anything reads CAT.
    applyCategories(s);
    const settings = {
      rates: { ...DEFAULT_RATES, ...(s.rates || {}) },
      userRates: s.rates || {},
      ownNames: s.ownNames || [],
      notOwn: s.notOwn || [],
      cards: s.cards || {},
      rateBy: s.rateBy || {},
      // Ask to check anything this big (MVR) after an import; 0 = never.
      reviewOver: s.reviewOver ?? 5000,
      // Places you joined: key → the name they go under; pairs you said aren't one place.
      placeAlias: s.placeAlias || {},
      placeApart: s.placeApart || [],
      catNames: s.catNames || {},
      catCustom: s.catCustom || [],
      catMerge: s.catMerge || {},
      catGroups: s.catGroups || [],
      // Groups of charges you said aren't subscriptions: [{ service, mvr }] (subs.js).
      notSubs: s.notSubs || [],
      // Reports you saved: [{ name, f, by }] (report.js).
      reports: s.reports || [],
      // Monthly limits: [{ cat, amount }] (savemath.js).
      limits: s.limits || [],
      // Phone notifications about them (workers/send-reminders), on unless turned off.
      limitNotify: s.limitNotify !== false,
      learned: learnedRates(txns),
    };
    // Your part of split bills and what you paid for others (split.js).
    txns = applySplits(txns, settings);
    // What's lent, borrowed and paid back (debts.js).
    const owed = applyDebts(txns, debtRecs, settings);
    txns = owed.txns;
    const debts = owed.debts;
    const accountRecs = query({ type: ACCOUNT });
    const trips = query({ type: TRIP });
    const goals = query({ type: GOAL });
    const widgetRec = query({ type: WIDGET }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] || null;
    settings.accounts = buildAccounts(accountRecs, txns, settings);
    txns = markCardPayments(settings.accounts, txns, settings);
    // Deleted transactions are kept (soft delete): listed to restore, and a statement that has them
    // again offers them back instead of adding them twice.
    const deleted = all.filter((r) => r.type === TXN && r.deletedAt).sort(byWhen);
    const deletedByKey = keyIndex(deleted, (r) => r.id);
    const imports = query({ type: IMPORT }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const learnedNames = ownTransfers(txns, settings).learned;
    // Each transaction's short number (ties.js).
    const refs = refsOf([...txns, ...deleted]);
    return {
      debts, debtOf, payItems: query({ type: PAY_ITEM }), payTx: query({ type: PAY_TX }), payGone: all.filter((r) => r.type === PAY_TX && r.deletedAt),
      txns, refs, subs, trips, goals, widgetRec, accountRecs, ruleRecs, rules: rulesFrom(ruleRecs), settingsRec, settings, deleted, deletedByKey, imports, learnedNames,
    };
}

/** A plan's records, ready to write; `draft(type, fields)` makes a new one (schema.js). */
export function planRecords(fin, p, log, draft) {
  const now = new Date().toISOString();
  const byId = new Map([...fin.txns, ...(fin.deleted || [])].map((t) => [t.id, t]));
  const created = p.create.map((c) => draft(TXN, { title: c.title, data: c.data }));
  const revived = log?.revive ? p.revive.map((id) => ({ ...byId.get(id), deletedAt: null, updatedAt: now })) : [];
  const list = [
    ...created,
    ...p.update.map((u) => ({ ...byId.get(u.id), title: u.title ?? byId.get(u.id).title, data: u.data, updatedAt: now })),
    ...revived,
  ];
  if (log) {
    list.push(draft(IMPORT, {
      title: log.files.length ? log.files.join(', ') : `${log.sms} SMS`,
      data: {
        files: log.files, sms: log.sms, created: created.map((r) => r.id), revived: revived.map((r) => r.id),
        merged: p.merged, dup: p.dup, undoneAt: null,
      },
    }));
  }
  return list;
}

/** Plan an import against what's stored (nothing written). */
export const plan = (fin, rows, decided) => planImport(fin.txns, rows, { settings: fin.settings, rules: fin.rules, deleted: fin.deletedByKey, decided });
