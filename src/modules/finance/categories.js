import {
  ShoppingBasket, Coffee, Fuel, Plane, Receipt, Repeat, HeartPulse, ShoppingBag, Hammer,
  Send, ArrowDownLeft, ArrowLeftRight, CircleDashed, KeyRound, Tag, Briefcase, Clock, Undo2, TrendingUp,
} from 'lucide-react';

/**
 * Spending categories and the words that put a merchant in one. Checked in order, first hit
 * wins; your own choices (rules, set from a transaction) always come first. Words are matched
 * against the merchant's name in capitals with punctuation turned into spaces.
 */
export const CATEGORIES = [
  { id: 'groceries', label: 'Groceries', icon: ShoppingBasket, words: ['GROCERY', 'GROCERIES', 'SUPERMART', 'SUPERMARKET', 'MART', 'STOCKMAN', 'PEOPLES CHOICE', 'UFANVELI', 'HAIYTHARI', 'YELEE', 'FRESH', 'MINI MARKET', 'STO '] },
  { id: 'food', label: 'Food & drink', icon: Coffee, words: ['CAFE', 'COFFEE', 'BISTRO', 'BAKERY', 'RESTAURANT', 'SAIKOTARI', 'MARRY BROWN', 'BURGER', 'PIZZA', 'KFC', 'DOMINO', 'HOTAA', 'GRILL', 'KITCHEN', 'TEA', 'JUICE', 'DINER', 'EATS', 'FOOD'] },
  { id: 'subscriptions', label: 'Subscriptions', icon: Repeat, words: ['NETFLIX', 'SPOTIFY', 'GOOGLE ONE', 'GOOGLE', 'YOUTUBE', 'APPLE COM', 'ICLOUD', 'ANTHROPIC', 'CLAUDE', 'OPENAI', 'CHATGPT', 'CLOUDFLARE', 'MICROSOFT', 'ADOBE', 'DISNEY', 'PRIME VIDEO', 'CANVA', 'NOTION', 'GITHUB', 'DROPBOX'] },
  { id: 'bills', label: 'Bills & utilities', icon: Receipt, words: ['OOREDOO', 'DHIRAAGU', 'MWSC', 'STELCO', 'STATE ELECTRIC', 'FENAKA', 'MEDIANET', 'WAMCO', 'WATER', 'INSURANCE'] },
  // Rent can go to the same company as a bill (STELCO): an amount rule (set from a payment)
  // tells the two apart — see autoCategory.
  { id: 'rent', label: 'Rent', icon: KeyRound, words: ['RENT', 'RENTAL', 'HOUSE RENT', 'FLAT RENT'] },
  { id: 'transport', label: 'Fuel & transport', icon: Fuel, words: ['FUEL', 'PETROL', 'TAXI', 'FERRY', 'MTCC', 'UBER', 'PARKING', 'SPEED'] },
  { id: 'travel', label: 'Travel', icon: Plane, words: ['TRAVEL', 'TOURS', 'AIRLINE', 'AIRWAYS', 'MALDIVIAN', 'HOTEL', 'BOOKING', 'AGODA', 'AIRBNB', 'EXPEDIA', 'EMIRATES', 'SRILANKAN', 'INDIGO'] },
  { id: 'health', label: 'Health', icon: HeartPulse, words: ['PHARMACY', 'OPTICAL', 'EYE CARE', 'EYECARE', 'CLINIC', 'HOSPITAL', 'ADK', 'IGMH', 'TREE TOP', 'MEDICAL', 'DENTAL', 'HEALTH'] },
  { id: 'shopping', label: 'Shopping', icon: ShoppingBag, words: ['RELIANCE', 'BLINKIT', 'AMAZON', 'ALIEXPRESS', 'SHEIN', 'TEMU', 'STORE', 'SHOP', 'FIHAARA', 'FASHION'] },
  { id: 'home', label: 'Home & hardware', icon: Hammer, words: ['BUILDERS', 'HARDWARE', 'ALMOZA', 'FURNITURE', 'ELECTRONICS', 'HOME'] },
  { id: 'transfers', label: 'Sent to people', icon: Send },
  // Money in (`in`): its own kinds; 'income' is whatever none of them says.
  { id: 'salary', label: 'Salary', icon: Briefcase, in: true, words: ['SALARY', 'PAYROLL', 'WAGES'] },
  { id: 'allowance', label: 'Overtime & allowance', icon: Clock, in: true, words: ['OVERTIME', 'ALLOWANCE', 'BONUS', 'INCENTIVE'] },
  { id: 'refund', label: 'Refunds', icon: Undo2, in: true, words: ['REFUND', 'REVERSAL', 'CASHBACK'] },
  { id: 'returns', label: 'Dividends & interest', icon: TrendingUp, in: true, words: ['DIVIDEND', 'INTEREST'] },
  { id: 'income', label: 'Other money in', icon: ArrowDownLeft, in: true },
  { id: 'own', label: 'Between my accounts', icon: ArrowLeftRight },
  { id: 'other', label: 'Other', icon: CircleDashed },
];

/**
 * Yours on top of the built-in ones (Finance settings: `catNames` renames, `catCustom` adds
 * [{id, label}], `catMerge` combines one into another — from → to). Applied by
 * applyCategories (store.js) on every load: CAT and PICKABLE are live exports, so every screen
 * shows the names you gave, and catOf counts a combined category under the one it went into.
 */
// Never renamed or combined: the switch and the fallback.
export const FIXED = new Set(['own', 'other']);
export let CAT = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));
/** What you can pick for a transaction (Between my accounts is a switch, not a category). */
export let PICKABLE = CATEGORIES.filter((c) => c.id !== 'own');
let MERGE = {};
/**
 * Groups of categories (`catGroups` [{id, label, cats}]): Where it went shows a group as one row
 * with its categories under it. A category is in one group at most; the categories keep working
 * on their own everywhere else.
 */
export let GROUPS = [];

export function applyCategories(s = {}) {
  const names = s.catNames || {};
  const merge = { ...(s.catMerge || {}) };
  const all = [
    ...CATEGORIES.filter((c) => c.id !== 'other'),
    ...(s.catCustom || []).map((c) => ({ id: c.id, label: c.label, icon: Tag, custom: true })),
    CATEGORIES.find((c) => c.id === 'other'),
  ].map((c) => (names[c.id] && !FIXED.has(c.id) ? { ...c, label: names[c.id] } : c));
  CAT = Object.fromEntries(all.map((c) => [c.id, c]));
  // A chain (a → b → c) ends where it stops; one pointing at a missing category is dropped.
  MERGE = {};
  Object.keys(merge).forEach((from) => {
    let to = merge[from];
    for (let i = 0; i < 10 && merge[to]; i++) to = merge[to];
    if (to !== from && CAT[to]) MERGE[from] = to;
  });
  PICKABLE = all.filter((c) => c.id !== 'own' && !MERGE[c.id]);
  const seen = new Set();
  GROUPS = (s.catGroups || []).map((g) => ({
    id: g.id,
    label: String(g.label || '').trim() || 'Group',
    cats: (g.cats || []).filter((id) => CAT[id] && !MERGE[id] && !FIXED.has(id) && !seen.has(id) && seen.add(id)),
  }));
  return all;
}

/** The categories to offer for money going `dir`: its own, yours, and Other. */
export const pickableFor = (dir) => PICKABLE.filter((c) => c.custom || c.id === 'other' || (dir === 'in' ? c.in : !c.in));

/** The group a category is in, or null. */
export const groupOf = (id) => GROUPS.find((g) => g.cats.includes(id)) || null;

/** The category a stored id counts under: itself, or the one you combined it into. */
export const resolveCat = (id) => MERGE[id] || (CAT[id] ? id : 'other');

/** "GOOGLE *GOOGLE*ONE 18M" → " GOOGLE GOOGLE ONE 18M " — words separated, padded for whole-word tests. */
export const words = (s) => ` ${String(s || '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim()} `;

const has = (hay, w) => hay.includes(` ${w.trim()} `) || (w.length >= 6 && hay.includes(w.trim()));

/** Merchants better known by a brand than by what the card network prints. */
const BRANDS = [
  ['GOOGLE ONE', 'Google One'], ['NETFLIX', 'Netflix'], ['SPOTIFY', 'Spotify'], ['YOUTUBE', 'YouTube'],
  ['ANTHROPIC', 'Claude (Anthropic)'], ['OPENAI', 'ChatGPT (OpenAI)'], ['CHATGPT', 'ChatGPT (OpenAI)'],
  ['CLOUDFLARE', 'Cloudflare'], ['APPLE COM', 'Apple'], ['ICLOUD', 'iCloud'], ['MICROSOFT', 'Microsoft'],
  ['ADOBE', 'Adobe'], ['BLINKIT', 'Blinkit'], ['RELIANCE RETAIL', 'Reliance Retail'], ['AMAZON', 'Amazon'],
  ['GITHUB', 'GitHub'], ['CANVA', 'Canva'], ['DISNEY', 'Disney+'],
];

const SMALL = new Set(['and', 'of', 'the', 'by', '&']);

/** The name to show: a known brand, else the merchant tidied (SEAGULL GROCERY → Seagull Grocery). */
export function displayName(party) {
  const raw = String(party || '').trim();
  if (!raw) return 'Unknown';
  const w = words(raw);
  const brand = BRANDS.find(([k]) => w.includes(` ${k} `));
  if (brand) return brand[1];
  // "BAYARIND*BAYARIND" → one word; a word printed twice in a row is shown once.
  const tidy = raw.replace(/[*_]+/g, ' ').replace(/\s+/g, ' ').trim()
    .split(' ').filter((x, i, a) => i === 0 || x.toLowerCase() !== a[i - 1].toLowerCase()).join(' ');
  if (tidy !== tidy.toUpperCase()) return tidy;
  return tidy.toLowerCase().split(' ')
    .map((x, i) => (i > 0 && SMALL.has(x) ? x
      // MWSC, ADK, BML: short words without a vowel are initials, kept in capitals.
      : /^[a-z]{2,5}$/.test(x) && !/[aeiouy]/.test(x) ? x.toUpperCase()
        : x.replace(/(^|[.'-])([a-z])/g, (_, a, b) => a + b.toUpperCase())))
    .join(' ');
}

/** Company endings that don't tell two places apart (State Electric Company LTD / Limited). */
const ENDINGS = new Set(['LTD', 'LIMITED', 'PVT', 'PRIVATE', 'PTE', 'CO', 'COMPANY', 'INC', 'PLC', 'LLC', 'CORP', 'CORPORATION', 'THE']);

/**
 * The key a place (merchant or person) is grouped, filtered and ruled by: its words in small
 * letters without company endings, so "STATE ELECTRIC COMPANY LTD" and "State Electric Company
 * Limited" are one place. A rule's stored key goes through it again, so older rules still match.
 */
export const merchantKey = (name) => {
  const all = words(name).trim().split(' ').filter(Boolean);
  const kept = all.filter((w) => !ENDINGS.has(w));
  return (kept.length ? kept : all).join(' ').toLowerCase();
};

/** The name a place is shown under: the one you joined it to, else the tidied name. */
export const placeName = (party, settings = {}) => {
  const n = displayName(party);
  return settings.placeAlias?.[merchantKey(n)] || n;
};

/** The key of an amount rule: "this merchant, for exactly this MVR amount". */
export const amountKey = (key, mvr) => `${key}@${(Math.round(mvr * 100) / 100).toFixed(2)}`;

/**
 * The category for a transaction, before anything you set by hand:
 * your rules, then money in / transfers, then the word lists.
 */
export function autoCategory(t, rules = {}) {
  const key = merchantKey(t.title || displayName(t.party));
  // An amount rule first (rent to STELCO vs its electricity bill), then the merchant's rule.
  // A shop's rule is for what you pay there, not for money it sends back.
  const fits = (id) => id && (t.dir !== 'in' || CAT[id]?.in || CAT[id]?.custom);
  if (t.mvr != null && fits(rules[amountKey(key, t.mvr)])) return rules[amountKey(key, t.mvr)];
  if (fits(rules[key])) return rules[key];
  const hay = words(`${t.party} ${t.title || ''}${t.dir === 'in' ? ` ${t.type || ''} ${t.note || ''}` : ''}`);
  const hit = CATEGORIES.find((c) => !c.in === (t.dir !== 'in') && c.words?.some((w) => has(hay, w)));
  if (t.dir === 'in') return hit?.id || 'income';
  // A transfer is to a person unless it pays a bill (the electricity company, the telco).
  if (t.kind === 'transfer') return hit?.id === 'bills' || hit?.id === 'rent' ? hit.id : 'transfers';
  return hit ? hit.id : 'other';
}
