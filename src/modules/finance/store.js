import { useMemo } from 'react';
import { useRepo } from '../../core/db/repo';
import { planImport, rulesFrom, ownTransfers, ruleKeyOf } from './match';
import { DEFAULT_RATES, learnedRates, withPairs } from './money';
import { merchantKey, amountKey, applyCategories } from './categories';

/**
 * Finance's records. A transaction is one `finance.txn` (title = the merchant or person as
 * shown, data = match.js's stored shape); `finance.sub` a subscription; `finance.rule` "this
 * merchant is always that category"; one `finance.settings` holds rates, your names and cards;
 * a `finance.import` per import (its files and the transactions it added, so it can be undone).
 */
export const TXN = 'finance.txn';
export const SUB = 'finance.sub';
export const RULE = 'finance.rule';
export const SETTINGS = 'finance.settings';
export const IMPORT = 'finance.import';

const byWhen = (a, b) => `${b.data.date}${b.data.time || ''}`.localeCompare(`${a.data.date}${a.data.time || ''}`) || (b.data.seq ?? 0) - (a.data.seq ?? 0);

export function useFinance() {
  const repo = useRepo();
  return useMemo(() => {
    // Same amount in and out → both cancel out (passWith), worked out fresh every time.
    const txns = withPairs(repo.query({ type: TXN }).sort(byWhen));
    const subs = repo.query({ type: SUB });
    const ruleRecs = repo.query({ type: RULE });
    const settingsRec = repo.query({ type: SETTINGS })[0] || null;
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
      learned: learnedRates(txns),
    };
    // Deleted transactions are kept (soft delete): listed to restore, and a statement that has them
    // again offers them back instead of adding them twice.
    const deleted = repo.all.filter((r) => r.type === TXN && r.deletedAt).sort(byWhen);
    const deletedByKey = new Map(deleted.flatMap((r) => (r.data?.keys || []).map((k) => [k, r.id])));
    const imports = repo.query({ type: IMPORT }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const learnedNames = ownTransfers(txns, settings).learned;
    return { repo, txns, subs, ruleRecs, rules: rulesFrom(ruleRecs), settingsRec, settings, deleted, deletedByKey, imports, learnedNames };
  }, [repo]);
}

/** Plan an import against what's stored (nothing written). */
export const plan = (fin, rows) => planImport(fin.txns, rows, { settings: fin.settings, rules: fin.rules, deleted: fin.deletedByKey });

/**
 * Write a plan: new records and changed ones in one bulk write. With `log` (an import), the
 * deleted ones it had are brought back when `revive`, and a finance.import record notes it.
 */
export async function applyPlan(fin, p, log = null) {
  const now = new Date().toISOString();
  const byId = new Map([...fin.txns, ...(fin.deleted || [])].map((t) => [t.id, t]));
  const created = p.create.map((c) => fin.repo.draft(TXN, { title: c.title, data: c.data }));
  const revived = log?.revive ? p.revive.map((id) => ({ ...byId.get(id), deletedAt: null, updatedAt: now })) : [];
  const list = [
    ...created,
    ...p.update.map((u) => ({ ...byId.get(u.id), title: u.title ?? byId.get(u.id).title, data: u.data, updatedAt: now })),
    ...revived,
  ];
  if (log) {
    list.push(fin.repo.draft(IMPORT, {
      title: log.files.length ? log.files.join(', ') : `${log.sms} SMS`,
      data: {
        files: log.files, sms: log.sms, created: created.map((r) => r.id), revived: revived.map((r) => r.id),
        merged: p.merged, dup: p.dup, undoneAt: null,
      },
    }));
  }
  return fin.repo.bulkWrite(list);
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
export async function joinPlaces(fin, from, name) {
  const now = new Date().toISOString();
  const moved = fin.txns.filter((t) => merchantKey(t.title) === from).map((t) => ({ ...t, title: name, updatedAt: now }));
  const placeAlias = { ...fin.settings.placeAlias, [from]: name };
  // Anything joined into `from` earlier goes to the new name as well.
  Object.keys(placeAlias).forEach((k) => { if (merchantKey(placeAlias[k]) === from) placeAlias[k] = name; });
  saveSettings(fin, { placeAlias });
  await fin.repo.bulkWrite(moved);
  const byId = new Map(moved.map((t) => [t.id, t]));
  return refresh(fin, { txns: fin.txns.map((t) => byId.get(t.id) || t), settings: { ...fin.settings, placeAlias } });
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
