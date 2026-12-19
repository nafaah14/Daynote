import { merchantKey } from './categories';
import { mvrOf, passThroughs } from './money';

/**
 * To check: what an import leaves for you to look at, until you mark it.
 *  - transfers that may be between your own accounts — the ones marked (should they be left
 *    out?) and the ones only suggested (are they yours?);
 *  - big amounts, in or out (Settings → Ask me to check, MVR 5,000 by default), so money in
 *    gets the same look as spending;
 *  - money that passed through: in from one person and the same amount on to another within
 *    a few days (leave both out, or count them);
 *  - places that look like one place written two ways.
 * A transaction stops being asked about once it's `checked` (a button here, or saving it).
 */

/** Why a transfer is (or may be) between your accounts, in words. */
export const OWN_WHY = {
  pair: 'Left one of your accounts and reached another at the same time, with your name on both',
  name: 'Your name, from Settings',
  'pair-names': 'The same amount left one of your accounts and reached another at that time, but the names differ',
  learned: 'A name seen on a transfer between your accounts',
};

export const isMaybeOwn = (d) => !d.ownAuto && !!d.ownWhy;

export function toCheck(fin) {
  const over = fin.settings.reviewOver;
  const own = [];
  const big = [];
  fin.txns.forEach((t) => {
    const d = t.data;
    if (d.checked) return;
    // Marked or suggested, and not decided by hand (the switch on the transaction).
    if (d.ownWhy && d.own == null) { own.push(t); return; }
    if (over > 0 && !d.skip && !d.catSet && d.own !== true && mvrOf(d, fin.settings).value >= over) big.push(t);
  });
  const passing = passThroughs(fin.txns);
  const inPass = new Set(passing.flatMap((p) => [p.in.id, p.out.id]));
  // A pair is asked about once, as a pair — not again as a big amount.
  const bigOnly = big.filter((t) => !inPass.has(t.id));
  const places = placeSuggestions(fin.txns, fin.settings);
  return { own, big: bigOnly, passing, places, total: own.length + bigOnly.length + passing.length + places.length };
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
