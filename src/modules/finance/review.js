import { merchantKey, words } from './categories';
import { mvrOf, counts } from './money';
import { sameName } from './match';

/**
 * To check: only what can't be worked out. Transfers between your own accounts and money that
 * came in and went straight out are left out automatically (match.js, money.js passPairs) —
 * never asked. What's left:
 *  - big amounts still counted, in or out (Settings → Ask me to check, MVR 5,000 by default);
 *  - places that look like one place written two ways.
 * A transaction stops being asked about once it's `checked` (a button here, or saving it).
 */

/** Why a transfer is between your accounts, in words. */
export const OWN_WHY = {
  pair: 'Left one of your accounts and reached another at the same time, with your name on both',
  name: 'Your name, from Settings',
  learned: 'Your name, as seen on a transfer between your accounts',
  card: 'Paying your credit card',
  move: 'The other side of a move between your accounts',
  tied: 'You tied it to its other side',
};

export function toCheck(fin) {
  const over = fin.settings.reviewOver;
  const big = over > 0
    ? fin.txns.filter((t) => !t.data.checked && !t.data.catSet && counts(t.data) && mvrOf(t.data, fin.settings).value >= over)
    : [];
  const places = placeSuggestions(fin.txns, fin.settings);
  return { big, places, total: big.length + places.length };
}

const longWords = (s) => words(s).trim().split(' ').filter((w) => w.length >= 4 && !/\d/.test(w));

/**
 * People you moved money with whose name shares a word with yours but isn't quite it: maybe
 * your account, maybe a relative. One per name, the biggest first; yes or no is remembered.
 */
export function maybeYours(fin) {
  const { ownNames = [], notOwn = [] } = fin.settings;
  const mine = new Set([...ownNames, ...(fin.learnedNames || [])].flatMap(longWords));
  if (!mine.size) return [];
  const by = new Map();
  fin.txns.forEach((t) => {
    const d = t.data;
    if (d.kind !== 'transfer' || !d.party || !counts(d) || d.own === false || notOwn.some((n) => sameName(n, d.party))) return;
    if (!longWords(d.party).some((w) => mine.has(w))) return;
    const g = by.get(d.party) || { party: d.party, count: 0, total: 0, last: t };
    g.count++;
    g.total += mvrOf(d, fin.settings).value;
    by.set(d.party, g);
  });
  return [...by.values()].sort((a, b) => b.total - a.total);
}

/** Is one place's key another's, cut short by the bank, or the same words run together? */
function alike(a, b) {
  if (a.flat === b.flat) return true;
  const [s, l] = a.flat.length <= b.flat.length ? [a, b] : [b, a];
  if (s.flat.length >= 8 && l.flat.startsWith(s.flat)) return true;
  const A = new Set(a.toks);
  const B = new Set(b.toks);
  const shared = [...A].filter((w) => B.has(w)).length;
  return shared >= 2 && shared / new Set([...A, ...B]).size >= 0.6;
}

/**
 * Places that look like one: "Peoples Choice" / "PEOPLESCHOICE", "Ahmed Ali Moha" / "Ahmed Ali
 * Mohamed", "Seagull Grocery Male" / "Seagull Grocery". Endings like LTD / Limited are already
 * one place (merchantKey). Pairs you kept apart aren't asked again. Most-used first.
 */
export function placeSuggestions(txns, settings = {}) {
  const apart = new Set(settings.placeApart || []);
  const by = new Map();
  txns.forEach((t) => {
    const key = merchantKey(t.title);
    if (!key) return;
    const g = by.get(key) || { key, title: t.title, count: 0 };
    g.count++;
    by.set(key, g);
  });
  const list = [...by.values()].map((g) => ({
    ...g, flat: g.key.replace(/ /g, ''), toks: g.key.split(' ').filter((w) => w.length >= 3),
  }));
  const out = [];
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const [a, b] = list[i].count >= list[j].count ? [list[i], list[j]] : [list[j], list[i]];
      const id = [a.key, b.key].sort().join('|');
      if (!apart.has(id) && alike(a, b)) out.push({ id, a, b });
    }
  }
  return out.sort((x, y) => (y.a.count + y.b.count) - (x.a.count + x.b.count)).slice(0, 30);
}
