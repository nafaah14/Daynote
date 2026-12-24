import { CARD_RATE } from './money';
import { autoCategory } from './categories';
import { METHODS } from './quick';
import { addDays, CASH } from './balance';

/**
 * What a typed transaction is stored as. Shared by the app (store.js) and the server, which adds
 * the ones typed on the phone's home screen (functions/_lib/quickAdd.js).
 */

export const manual = (d) => ({
  time: null, cur: 'MVR', fx: null, note: '', type: 'Added by you', bank: null, card: null, balance: null, seq: 0, ref: '',
  sources: ['manual'], cat: null, catSet: false, own: null, ownAuto: false, skip: false, ...d,
});

/** One transaction: { title, data }. `now` = { date, time } where the person is. */
export function txnFields(fin, { dir, amount, cur, date, name, cat, method, account, note }, now) {
  const acc = fin.settings.accounts.byKey.get(account);
  const foreign = cur !== 'MVR';
  // On a card billed in USD, dollars are what it will bill, at the rate you pay it at.
  const billed = acc?.currency === 'USD' && cur === 'USD' ? amount : null;
  const data = manual({
    date, time: date === now.date ? now.time : null, dir, method, kind: METHODS.find((m) => m.id === method).kind,
    mvr: !foreign ? amount : billed != null ? Math.round(billed * CARD_RATE * 100) / 100 : null,
    cur, fx: foreign ? amount : null, ...(billed != null ? { billed } : {}),
    party: name, note: note.trim(), account, bank: acc?.bank || null, keys: [`manual:${Date.now()}`],
  });
  const auto = autoCategory({ ...data, title: name }, fin.rules);
  Object.assign(data, { cat, catSet: cat !== auto });
  return { title: name, data };
}

/** Money moved between two of your accounts: { title, data }. */
export function moveFields(fin, { from, to, amount, date }) {
  const at = fin.settings.accounts.byKey;
  // Cash made just now may not be in this `fin` yet; its key is its name.
  const name = at.get(to)?.name || to;
  return {
    title: `To ${name}`,
    data: manual({ date, dir: 'out', mvr: amount, kind: 'transfer', party: name, account: from, bank: at.get(from)?.bank || null, own: true, other: to, cat: 'transfers', keys: [`manual:${Date.now()}`] }),
  };
}

/** Cash is an account from the first money put in it: empty the day before. */
export const cashStart = (date) => ({ kind: 'cash', anchor: { date: addDays(date, -1), time: '23:59', at: new Date().toISOString(), balance: 0 } });

export { CASH };
