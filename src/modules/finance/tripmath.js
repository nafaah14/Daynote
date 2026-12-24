import { countedOf, counts, catOf } from './money';
import { accountName } from './report';

/**
 * A trip or a plan (finance.trip): what you expect to spend, line by line, and what was spent.
 * Everything you pay on its dates counts by itself; `data.drop` are the ones you took out,
 * `data.add` ones from other days (tickets bought before). A transaction goes on the line you
 * put it on (`data.on`), else the first line that takes its category.
 */

export const KINDS = [
  { id: 'travel', label: 'Travel' },
  { id: 'medical', label: 'Medical' },
  { id: 'other', label: 'Something else' },
];

const EATING = ['food', 'groceries', 'shopping', 'transport'];
export const startLines = (kind) => {
  const list = kind === 'medical' ? [['Flights', ['travel']], ['Hotel', []], ['Medical', ['health']], ['Food, taxis, shopping', EATING]]
    : kind === 'travel' ? [['Flights', ['travel']], ['Hotel', []], ['Food and taxis', ['food', 'groceries', 'transport']], ['Shopping', ['shopping']]]
      : [['Main costs', []]];
  return list.map(([name, cats], i) => ({ id: `l${i + 1}`, name, amount: 0, cats }));
};

/** A payment that could be part of a trip: counted spending. */
export const isSpend = (t) => t.data.dir === 'out' && counts(t.data);

const inDates = (trip, t) => !!trip.data.from && t.data.date >= trip.data.from && t.data.date <= (trip.data.to || trip.data.from);
const newest = (a, b) => `${b.data.date}${b.data.time || ''}`.localeCompare(`${a.data.date}${a.data.time || ''}`);

/** What counts (newest first) and what you took out of its dates. */
export function members(trip, txns) {
  const add = new Set(trip.data.add || []);
  const drop = new Set(trip.data.drop || []);
  const inside = [];
  const out = [];
  txns.forEach((t) => {
    if (!isSpend(t) || !(add.has(t.id) || inDates(trip, t))) return;
    (drop.has(t.id) && !add.has(t.id) ? out : inside).push(t);
  });
  return { inside: inside.sort(newest), out: out.sort(newest) };
}

export const lineOf = (trip, t) => {
  const lines = trip.data.lines || [];
  const put = trip.data.on?.[t.id];
  if (put === '') return null;
  return lines.find((l) => l.id === put) || lines.find((l) => (l.cats || []).includes(catOf(t.data))) || null;
};

/** Planned, spent and left, line by line, and where the money came from. */
export function tripSummary(trip, txns, settings) {
  const { inside, out } = members(trip, txns);
  const value = (t) => countedOf(t.data, settings).value;
  const lines = (trip.data.lines || []).map((l) => ({ ...l, spent: 0 }));
  const by = new Map();
  let spent = 0; let there = 0; let other = 0;
  inside.forEach((t) => {
    const v = value(t);
    spent += v;
    if (inDates(trip, t)) there += v;
    const line = lineOf(trip, t);
    if (line) lines.find((l) => l.id === line.id).spent += v;
    else other += v;
    const name = accountName(t.data, settings.accounts);
    by.set(name, (by.get(name) || 0) + v);
  });
  const planned = lines.reduce((n, l) => n + (l.amount || 0), 0);
  const { from, to } = trip.data;
  const days = from ? Math.round((Date.parse(to || from) - Date.parse(from)) / 86400000) + 1 : 0;
  return {
    inside, out, lines, other, spent, planned, left: planned - spent, days, perDay: days ? there / days : 0,
    paidFrom: [...by.entries()].sort((a, b) => b[1] - a[1]),
  };
}

export const isPast = (trip, today) => (trip.data.to || trip.data.from || '') < today;

/** The one to show first: running now, else the next, else the last one. */
export function mainTrip(trips, today) {
  const sorted = [...trips].sort((a, b) => (a.data.from || '').localeCompare(b.data.from || ''));
  return sorted.find((t) => t.data.from <= today && !isPast(t, today)) || sorted.find((t) => !isPast(t, today)) || sorted[sorted.length - 1] || null;
}
