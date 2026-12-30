import { linkSplit } from './split';
import { tieMove, untieMove, release, keepOne, dropGone, turnRound } from './ties';
import { useMemo } from 'react';
import { useRepo } from '../../core/db/repo';
import { planImport, ruleKeyOf } from './match';
import { merchantKey, amountKey, autoCategory, displayName } from './categories';
import { manual, txnFields, moveFields, cashStart } from './entry';
import { movesOf, nowParts, keyFor, inMvr, CASH } from './balance';
import { financeFrom, planRecords, TXN, SUB, RULE, SETTINGS, IMPORT, ACCOUNT, TRIP, GOAL, WIDGET, DEBT, PAY_TX } from './load';
import { syncPay, payWith, unpay } from './payties';

/**
 * Finance's records. A transaction is one `finance.txn` (title = the merchant or person as
 * shown, data = match.js's stored shape); `finance.sub` a subscription; `finance.rule` "this
 * merchant is always that category"; one `finance.settings` holds rates, your names and cards;
 * a `finance.account` an account you named, added or corrected (balance.js);
 * a `finance.import` per import (its files and the transactions it added, so it can be undone).
 */
export { TXN, SUB, RULE, SETTINGS, IMPORT, ACCOUNT, TRIP, GOAL, WIDGET };

export function useFinance() {
  const repo = useRepo();
  return useMemo(() => ({ repo, ...financeFrom(repo.all) }), [repo]);
}

/** Plan an import against what's stored (nothing written). */
export const plan = (fin, rows, decided) => planImport(fin.txns, rows, { settings: fin.settings, rules: fin.rules, deleted: fin.deletedByKey, decided });

/**
 * Write a plan: new records and changed ones in one bulk write. With `log` (an import), the
 * deleted ones it had are brought back when `revive`, and a finance.import record notes it.
 */
export async function applyPlan(fin, p, log = null) {
  return fin.repo.bulkWrite(planRecords(fin, p, log, (type, fields) => fin.repo.draft(type, fields)));
}

/** Undo an import: its transactions go (soft — Bring back puts them back). Ones it joined stay joined. */
export function undoImport(fin, imp) {
  const now = new Date().toISOString();
  const ids = new Set([...(imp.data.created || []), ...(imp.data.revived || [])]);
  const gone = fin.txns.filter((t) => ids.has(t.id)).map((t) => ({ ...t, deletedAt: now, updatedAt: now }));
  return fin.repo.bulkWrite([...gone, { ...imp, data: { ...imp.data, undoneAt: now }, updatedAt: now }]);
}

export function redoImport(fin, imp) {
  const now = new Date().toISOString();
  const ids = new Set([...(imp.data.created || []), ...(imp.data.revived || [])]);
  const back = fin.deleted.filter((t) => ids.has(t.id)).map((t) => ({ ...t, deletedAt: null, updatedAt: now }));
  return fin.repo.bulkWrite([...back, { ...imp, data: { ...imp.data, undoneAt: null }, updatedAt: now }]);
}

/** Restore deleted transactions. */
export function restore(fin, ids) {
  const now = new Date().toISOString();
  const set = new Set(ids);
  return fin.repo.bulkWrite(fin.deleted.filter((t) => set.has(t.id)).map((t) => ({ ...t, deletedAt: null, updatedAt: now })));
}

/** Leave several out of the summary at once (or put them back), e.g. both halves of a pass-through. */
export function setSkip(fin, ids, skip, extra = {}) {
  const now = new Date().toISOString();
  const set = new Set(ids);
  return fin.repo.bulkWrite(fin.txns.filter((t) => set.has(t.id)).map((t) => ({ ...t, data: { ...t.data, skip, ...extra }, updatedAt: now })));
}

/** Work out own transfers and categories again (after your names or a rule changed). */
export function refresh(fin, overrides = {}) {
  const next = { ...fin, ...overrides };
  return applyPlan(next, planImport(next.txns, [], { settings: next.settings, rules: next.rules }));
}

export function saveSettings(fin, patch) {
  const { repo, settingsRec } = fin;
  if (settingsRec) return repo.update(settingsRec.id, { data: { ...settingsRec.data, ...patch } });
  return repo.create(SETTINGS, { title: 'Finance settings', data: patch });
}

/**
 * "This merchant is always this category" — or, with `amount`, only its payments of that
 * amount (rent and a bill to the same company). Drop the rule with cat null.
 */
export function setRule(fin, title, cat, amount = null) {
  const key = merchantKey(title);
  const amt = amount != null ? Math.round(amount * 100) / 100 : null;
  const ruleKey = amt != null ? amountKey(key, amt) : key;
  const existing = fin.ruleRecs.find((r) => ruleKeyOf(r) === ruleKey);
  if (!cat) {
    if (existing) fin.repo.softDelete(existing.id);
  } else if (existing) fin.repo.update(existing.id, { data: { ...existing.data, cat } });
  else fin.repo.create(RULE, { title, data: { key, cat, ...(amt != null ? { amount: amt } : {}) } });
  const rules = { ...fin.rules };
  if (cat) rules[ruleKey] = cat;
  else delete rules[ruleKey];
  return rules;
}

/**
 * Checked: a transaction you've looked at, so To check stops asking. With `patch`, also what
 * you decided (own: true / false for a transfer that may be between your accounts).
 */
export function markChecked(fin, ids, patch = {}) {
  const now = new Date().toISOString();
  const set = new Set(ids);
  return fin.repo.bulkWrite(fin.txns.filter((t) => set.has(t.id)).map((t) => ({ ...t, data: { ...t.data, ...patch, checked: true }, updatedAt: now })));
}

/**
 * Join two places: every transaction of `from` (a place key) takes the name `name`, and later
 * imports put that place's new ones under it too. Categories follow the joined place's rules.
 */
export const joinPlaces = (fin, from, name) => combinePlaces(fin, [from], name);

/** Several places (by key) under one name, at once. */
export async function combinePlaces(fin, keys, name) {
  const now = new Date().toISOString();
  const from = new Set(keys);
  const moved = fin.txns.filter((t) => from.has(merchantKey(t.title))).map((t) => ({ ...t, title: name, updatedAt: now }));
  const placeAlias = { ...fin.settings.placeAlias };
  // Anything combined into one of them earlier goes to the new name as well.
  Object.keys(placeAlias).forEach((k) => { if (from.has(merchantKey(placeAlias[k]))) placeAlias[k] = name; });
  keys.forEach((k) => { placeAlias[k] = name; });
  saveSettings(fin, { placeAlias });
  await fin.repo.bulkWrite(moved);
  const byId = new Map(moved.map((t) => [t.id, t]));
  return refresh(fin, { txns: fin.txns.map((t) => byId.get(t.id) || t), settings: { ...fin.settings, placeAlias } });
}

/** Takes one name back out of a combined place: its rows show as the bank wrote them again. */
export async function splitPlace(fin, key) {
  const now = new Date().toISOString();
  const { [key]: into, ...placeAlias } = fin.settings.placeAlias;
  if (!into) return null;
  const moved = fin.txns
    .filter((t) => merchantKey(t.title) === merchantKey(into) && t.data.party && merchantKey(displayName(t.data.party)) === key)
    .map((t) => ({ ...t, title: displayName(t.data.party), updatedAt: now }));
  // Not offered to be combined again.
  const placeApart = [...fin.settings.placeApart, [key, merchantKey(into)].sort().join('|')];
  saveSettings(fin, { placeAlias, placeApart });
  await fin.repo.bulkWrite(moved);
  const byId = new Map(moved.map((t) => [t.id, t]));
  return refresh(fin, { txns: fin.txns.map((t) => byId.get(t.id) || t), settings: { ...fin.settings, placeAlias, placeApart } });
}

/** "These two aren't one place" — stops suggesting the pair. */
export function keepApart(fin, a, b) {
  return saveSettings(fin, { placeApart: [...fin.settings.placeApart, [a, b].sort().join('|')] });
}

/** One half of a cancelled-out pair: counted (`ok` = the other half's id) or not (false). */
export function setPassOk(fin, t, ok) {
  return fin.repo.update(t.id, { data: { ...t.data, passOk: ok } });
}

/**
 * v1.17: own transfers and same-amount pairs are decided automatically, so what To check and the
 * transaction screen decided about them before goes: own set by hand, "count both", pairs left
 * out together, and checked marks. Categories, notes and anything you left out alone stay.
 * Returns the transactions as written.
 */
export async function resetDecisions(fin) {
  const now = new Date().toISOString();
  const changed = [];
  const txns = fin.txns.map((t) => {
    const d = t.data;
    if (d.own == null && !d.passOk && !d.pairWith && !d.checked) return t;
    const data = { ...d, own: null, passOk: false, checked: false, pairWith: null, skip: d.pairWith ? false : d.skip };
    const next = { ...t, data, updatedAt: now };
    changed.push(next);
    return next;
  });
  if (changed.length) await fin.repo.bulkWrite(changed);
  return txns;
}

/**
 * A place's name and category in one go. A new name renames every transaction of it (and later
 * imports, like joinPlaces); the name of another place combines the two. `cat` becomes the
 * place's rule: past and future transactions there (ones you set one by one too) go in it.
 */
export async function editPlace(fin, key, { name, cat }) {
  const now = new Date().toISOString();
  const renamed = name && merchantKey(name) !== key ? name : null;
  const title = renamed || name;
  let settings = fin.settings;
  if (renamed || (name && fin.txns.some((t) => merchantKey(t.title) === key && t.title !== name))) {
    const placeAlias = { ...fin.settings.placeAlias, [key]: name };
    Object.keys(placeAlias).forEach((k) => { if (merchantKey(placeAlias[k]) === key) placeAlias[k] = name; });
    settings = { ...settings, placeAlias };
    saveSettings(fin, { placeAlias });
  }
  const moved = fin.txns
    .filter((t) => merchantKey(t.title) === key)
    .map((t) => ({ ...t, title: title || t.title, data: cat ? { ...t.data, catSet: false } : t.data, updatedAt: now }));
  await fin.repo.bulkWrite(moved);
  const rules = cat ? setRule(fin, title || moved[0]?.title || key, cat) : fin.rules;
  const byId = new Map(moved.map((t) => [t.id, t]));
  return refresh(fin, { txns: fin.txns.map((t) => byId.get(t.id) || t), settings, rules });
}

/** Category names, added, combined and grouped categories (Finance settings). */
export function saveCategories(fin, { catNames, catCustom, catMerge, catGroups }) {
  return saveSettings(fin, { catNames, catCustom, catMerge, catGroups });
}

/* ------------------------------ accounts -------------------------------- */

/** The accounts as they'd be with this record, for working transactions out before it is read back. */
const withRecord = (fin, rec, txns = fin.txns) => ({
  ...fin.settings, accounts: buildAccounts([...fin.accountRecs.filter((r) => r.id !== rec.id), rec], txns, fin.settings),
});

/**
 * Add or change an account by its key, then work own transfers out again (a credit card's
 * payments become moves once the card is here). Returns the record.
 */
export async function saveAccount(fin, key, { name, ...patch }) {
  const now = new Date().toISOString();
  const cur = fin.accountRecs.find((r) => r.data.key === key);
  const seen = fin.settings.accounts.byKey.get(key);
  const rec = cur
    ? { ...cur, title: name ?? cur.title, data: { ...cur.data, ...patch }, updatedAt: now }
    : fin.repo.draft(ACCOUNT, { title: name || seen?.name || key, data: { key, kind: seen?.kind || 'bank', bank: seen?.bank || null, last4: seen?.last4 || null, currency: seen?.currency || 'MVR', cards: [], anchor: null, ...patch } });
  await fin.repo.bulkWrite([rec]);
  await refresh(fin, { settings: withRecord(fin, rec) });
  return rec;
}

export const addAccount = (fin, { kind, bank, last4, name, balance, currency = 'MVR' }) => {
  const key = keyFor(kind, bank, last4);
  return saveAccount(fin, key, {
    name: name || key, kind, currency, bank: kind === 'cash' ? null : bank, last4: kind === 'cash' ? null : last4, closed: false,
    ...(balance != null ? { anchor: { ...nowParts(), balance } } : {}),
  });
};

/** "The bank shows this": the balance counts from here. */
export const correctBalance = (fin, key, balance) => saveAccount(fin, key, { anchor: { ...nowParts(), balance }, checkedAt: new Date().toISOString() });
/** It matched: only when that was is kept. */
export const markBalanceChecked = (fin, key) => saveAccount(fin, key, { checkedAt: new Date().toISOString() });

/** What a balance check found missing: one transaction on that account. No name = not known yet. */
export function addMissing(fin, acc, { dir, amount, date, name, cat }) {
  const known = !!name?.trim();
  const title = known ? displayName(name) : 'Not known yet';
  const data = manual({
    date, dir, mvr: inMvr(amount, acc.currency), ...(acc.currency === 'USD' ? { cur: 'USD', fx: amount, billed: amount } : {}), kind: acc.kind === 'cash' ? 'cash' : 'other', party: known ? name.trim() : '', unknown: !known,
    account: acc.key, bank: acc.bank, keys: [`manual:${Date.now()}`],
  });
  const auto = known ? autoCategory({ ...data, title }, fin.rules) : dir === 'in' ? 'income' : 'other';
  Object.assign(data, { cat: cat || auto, catSet: !!cat && cat !== auto });
  return fin.repo.create(TXN, { title, data });
}

/** One you added by tapping (QuickAdd). A statement or SMS that shows it joins it (match.js). */
export function addTxn(fin, { dir, amount, cur, date, name, cat, method, account, note }) {
  return fin.repo.create(TXN, txnFields(fin, { dir, amount, cur, date, name, cat, method, account, note }, nowParts()));
}

/** Money you moved between two of your accounts. The statements' own rows join it when they come. */
export async function addMove(fin, { from, to, amount, date }) {
  if (to === CASH) await ensureCash(fin, date);
  const rec = fin.repo.draft(TXN, moveFields(fin, { from, to, amount, date }));
  await fin.repo.bulkWrite([rec]);
  await refresh(fin, { txns: [rec, ...fin.txns] });
}

/** Write changed transactions, then work own transfers and categories out again with them. */
export async function writeAnd(fin, changed, overrides = {}) {
  const now = new Date().toISOString();
  const byId = new Map(changed.map((t) => [t.id, { ...t, updatedAt: now }]));
  await fin.repo.bulkWrite([...byId.values()]);
  await refresh(fin, { ...overrides, txns: fin.txns.map((t) => byId.get(t.id) || t) });
}
/** `changed` with this patch on `t` too. */
const patched = (changed, t, patch) => [...changed.filter((x) => x.id !== t.id), { ...t, data: { ...t.data, ...patch } }];

/** Ties between transactions (ties.js): the two sides of a move, tied or not by you. */
export const saveTie = (fin, a, b) => writeAnd(fin, tieMove(fin, a.id, b.id));
export const saveUntie = (fin, a, b) => writeAnd(fin, untieMove(fin, a.id, b.id));
export const saveKeepOne = (fin, t, keep) => writeAnd(fin, keepOne(fin.txns, t.id, keep));
export const clearGone = (fin, t) => writeAnd(fin, dropGone(fin.txns, t.id));

/** The other way round than it was read, or back. */
export async function saveTurn(fin, t) {
  // The other way round it can't be what it was in Owed.
  const debt = fin.debts.find((d) => d.id === fin.debtOf.get(t.id)?.id);
  if (debt) await outOfDebt(fin, debt, t.id);
  const cat = autoCategory({ ...t.data, dir: t.data.dir === 'in' ? 'out' : 'in', title: t.title }, fin.rules);
  return writeAnd(fin, turnRound(fin.txns, t.id, { cat, at: new Date().toISOString() }));
}
export const turnRight = (fin, t) => fin.repo.update(t.id, { data: { ...t.data, turnOk: true } });

/** The account at the other end of a move (null = not known). */
export async function setOther(fin, t, other) {
  await writeAnd(fin, patched(release(fin.txns, t.id), t, { own: true, other, moveWith: null, settled: false }));
}

/** A move that turned out to be a payment to or from someone else: spending or money in again. */
export async function notMine(fin, t) {
  await writeAnd(fin, patched(release(fin.txns, t.id), t, { own: false, other: null, moveWith: null, checked: true }));
}

/** Right as it is, though the other account's statement doesn't show it. */
export const settleMove = (fin, t) => fin.repo.update(t.id, { data: { ...t.data, settled: true } });

/** Closed on the pinned card, or back on it. It stays unsettled either way. */
export const setUnpinned = (fin, txns, unpinned) => fin.repo.bulkWrite(txns.map((t) => ({ ...t, data: { ...t.data, unpinned }, updatedAt: new Date().toISOString() })));
/** A split bill or a payment for someone else, and the money that pays it back. kind null = undo. */
export async function saveSplit(fin, payments, kind, backIds, dropped) {
  const now = new Date().toISOString();
  const changed = linkSplit(fin.txns, [].concat(payments), kind, backIds, dropped);
  await fin.repo.bulkWrite(changed.map((t) => ({ ...t, updatedAt: now })));
}

export const removeTxn = (fin, t) => fin.repo.softDelete(t.id);

/** Cash is an account from the first money put in it: empty the day before. */
export async function ensureCash(fin, date) {
  if (fin.settings.accounts.byKey.has(CASH)) return;
  await saveAccount(fin, CASH, { name: CASH, ...cashStart(date) });
}

/** Whether a name on your transfers is you: moves from now on (yes), or someone else (no). */
export async function answerName(fin, party, yes) {
  const patch = yes ? { ownNames: [...fin.settings.ownNames, party] } : { notOwn: [...fin.settings.notOwn, party] };
  saveSettings(fin, patch);
  if (yes) await refresh(fin, { settings: { ...fin.settings, ...patch } });
}

export const moves = (fin) => movesOf(fin.settings.accounts, fin.txns, fin.settings);

/* ------------------------------- owed, and monthly payments ------------------------------- */

/** Writes records, with new entries for Payments. */
const writePay = (fin, { write, drafts }) => {
  const now = new Date().toISOString();
  return fin.repo.bulkWrite([...write.map((r) => ({ ...r, updatedAt: now })), ...drafts.map((d) => fin.repo.draft(PAY_TX, d))]);
};
export const savePay = (fin, t, item) => writePay(fin, payWith(fin, t, item));
export const saveUnpay = (fin, t, itemId) => writePay(fin, unpay(fin, t, itemId));
/** Connects a monthly payment to who pays it (null: not any more; its entries stay). */
export async function connectPay(fin, item, match, refuse = []) {
  const next = { ...item, data: { ...item.data, match } };
  const no = new Map(refuse.map((t) => [t.id, { ...t, data: { ...t.data, notPay: [...new Set([...(t.data.notPay || []), item.id])] } }]));
  const after = { ...fin, payItems: fin.payItems.map((i) => (i.id === item.id ? next : i)), txns: fin.txns.map((t) => no.get(t.id) || t) };
  const plan1 = syncPay(after);
  const by = new Map([...no.values(), next, ...plan1.write].map((r) => [r.id, r]));
  await writePay(fin, { write: [...by.values()], drafts: plan1.drafts });
}
let syncing = false;
/** Payments follows the bank: run after anything changed. Returns what it logged. */
export async function followBank(fin) {
  if (syncing || !fin.payItems.some((i) => i.data.match)) return [];
  const p = syncPay(fin);
  if (!p.write.length && !p.drafts.length) return [];
  syncing = true;
  try { await writePay(fin, p); } finally { syncing = false; }
  return p.drafts;
}

/** What a debt is stored as: without what's worked out on load. */
const stored = ({ sum: _sum, ...r }) => r;
export const saveDebt = (fin, debt, { person, ...patch }) => (debt
  ? fin.repo.update(debt.id, { title: person ?? debt.title, data: { ...stored(debt).data, ...patch, person: person ?? debt.data.person } })
  : fin.repo.create(DEBT, { title: person, data: { paid: [], not: [], off: 0, txnId: null, due: null, monthly: null, note: '', person, ...patch } }));
export const addRepayments = (fin, debt, parts) => saveDebt(fin, debt, { paid: [...(debt.data.paid || []), ...parts] });
export const dropRepayment = (fin, debt, id) => saveDebt(fin, debt, { paid: (debt.data.paid || []).filter((p) => (p.txnId || p.id) !== id) });
export const notRepayment = (fin, debt, id) => saveDebt(fin, debt, { not: [...(debt.data.not || []), id] });
export const removeDebt = (fin, debt) => fin.repo.softDelete(debt.id);
/** A transaction out of the debt it's in: one paying it back, or the one it began with (the debt stays). */
export const outOfDebt = (fin, debt, id) => (debt.data.txnId === id ? saveDebt(fin, debt, { txnId: null }) : dropRepayment(fin, debt, id));
