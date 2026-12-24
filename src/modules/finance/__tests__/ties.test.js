import { describe, it, expect } from 'vitest';
import { financeFrom, plan } from '../load.js';
import { positions } from '../balance.js';
import { isOwn, monthSummary } from '../money.js';
import { unsettled, moveText } from '../settle.js';
import { refOf, refsOf, byRef, tiesOf, moveSide, sidesFor, tieMove, untieMove, release, keepOne, dropGone, turnRound } from '../ties.js';

// Made-up accounts and amounts.
const A = 'MIB ··1000';
const B = 'BML ··2000';
const ME = 'SAMPLE PERSON';
const txn = (id, account, date, dir, mvr, more = {}) => ({
  id, type: 'finance.txn', title: more.party || 'SOMEONE', deletedAt: null, createdAt: `${date}T00:00:00Z`, updatedAt: `${date}T00:00:00Z`,
  data: { date, book: date, time: null, dir, mvr, cur: 'MVR', fx: null, kind: 'transfer', type: 'Transfer', party: 'SOMEONE', account, bank: account.slice(0, 3), card: null, balance: null, seq: 0, sources: ['statement'], keys: [id], own: null, ownAuto: false, skip: false, ...more },
});
const settings = { id: 's', type: 'finance.settings', title: '', deletedAt: null, createdAt: '', updatedAt: '', data: { ownNames: [ME] } };
/** Writes changes and works everything out again, like the app. */
const put = (recs, changed = []) => {
  const by = new Map(recs.map((r) => [r.id, r]));
  changed.forEach((t) => by.set(t.id, t));
  plan(financeFrom([...by.values()]), []).update.forEach((u) => by.set(u.id, { ...by.get(u.id), data: u.data }));
  const all = [...by.values()];
  return { all, fin: financeFrom(all) };
};
const side = (fin, id) => moveSide(fin, id)?.id || null;
const whys = (fin) => unsettled(fin).map((m) => [m.id, m.why]).sort();

// Two the same on one day, so the match can be the wrong one.
const twins = () => [settings,
  txn('out', A, '2026-12-05', 'out', 800, { party: ME, time: '10:00' }),
  txn('in1', B, '2026-12-05', 'in', 800, { party: ME, time: '10:01' }),
  txn('in2', B, '2026-12-06', 'in', 800, { party: 'BLAZ1', time: '09:00' })];

describe('numbers', () => {
  it('are the same every time, and never shared', () => {
    expect(refOf('rec_01ABC')).toBe(refOf('rec_01ABC'));
    const recs = Array.from({ length: 20000 }, (_, i) => ({ id: `rec_01KD${i.toString(36).padStart(20, '0')}`, createdAt: '' }));
    const refs = refsOf(recs);
    expect(new Set(refs.values()).size).toBe(20000);
    expect([...refs.values()].filter((r) => r.length > 5).length).toBeLessThan(30);
  });

  it('find their transaction, with or without #', () => {
    const { fin } = put(twins());
    const no = fin.refs.get('in1');
    expect(byRef(fin, `#${no.toLowerCase()}`).id).toBe('in1');
    expect(byRef(fin, 'abc')).toBe(null);
  });
});

describe('ties', () => {
  it('show both sides of a move, matched on its own', () => {
    const { fin } = put(twins());
    expect(side(fin, 'out')).toBe('in1');
    expect(side(fin, 'in1')).toBe('out');
    expect(tiesOf(fin).get('out')[0]).toMatchObject({ kind: 'move', by: 'match' });
  });

  it('show what a split was paid back by, and the other way', () => {
    const { fin } = put([settings, txn('p', A, '2026-12-05', 'out', 500, { split: 'theirs' }), txn('m', A, '2026-12-07', 'in', 500, { paysFor: 'p' })]);
    expect(tiesOf(fin).get('p')).toMatchObject([{ kind: 'paidBy', t: { id: 'm' } }]);
    expect(tiesOf(fin).get('m')).toMatchObject([{ kind: 'pays', t: { id: 'p' } }]);
  });

  it('can be put on the right one; the one left alone stays yours and is pinned', () => {
    const one = put(twins());
    expect(sidesFor(one.fin, one.fin.txns.find((t) => t.id === 'out')).map((t) => t.id)).toEqual(['in1', 'in2']);
    const { fin } = put(one.all, tieMove(one.fin, 'out', 'in2'));
    expect(side(fin, 'out')).toBe('in2');
    expect(tiesOf(fin).get('out')[0].by).toBe('you');
    expect(side(fin, 'in1')).toBe(null);
    expect(whys(fin)).toEqual([['in1', 'which']]);
    expect(isOwn(fin.txns.find((t) => t.id === 'in1').data)).toBe(true);
    expect(monthSummary(fin.txns, '2026-12', fin.settings).income).toBe(0);
    // Working it out again changes nothing.
    expect(plan(fin, []).update).toEqual([]);
  });

  it('beat a transfer number the banks share', () => {
    const ref = { raw: 'MADVIPS20261205000001 abcdef01' };
    const one = put([settings, txn('out', A, '2026-12-05', 'out', 800, { party: ME, ...ref }), txn('in1', B, '2026-12-05', 'in', 800, { party: ME, ...ref }), txn('in2', B, '2026-12-05', 'in', 800, { party: ME })]);
    expect(side(one.fin, 'out')).toBe('in1');
    const { fin } = put(one.all, tieMove(one.fin, 'out', 'in2'));
    expect(side(fin, 'out')).toBe('in2');
  });

  it('say when the amounts differ, until you say it is right', () => {
    const one = put([settings, txn('out', A, '2026-12-05', 'out', 810, { party: ME }), txn('in', B, '2026-12-20', 'in', 800, { party: 'X Y' })]);
    const two = put(one.all, tieMove(one.fin, 'out', 'in'));
    expect(unsettled(two.fin)).toMatchObject([{ id: 'out', why: 'differ', off: 10 }]);
    const t = two.fin.txns.find((x) => x.id === 'out');
    expect(unsettled(put(two.all, [{ ...t, data: { ...t.data, settled: true } }]).fin)).toEqual([]);
  });

  it('undone, they are never matched with each other again and both are pinned', () => {
    const one = put(twins().slice(0, 3));
    const { fin } = put(one.all, untieMove(one.fin, 'out', 'in1'));
    expect(side(fin, 'out')).toBe(null);
    expect(whys(fin)).toEqual([['in1', 'which'], ['out', 'which']]);
  });

  it('are pinned when the other one is deleted, whole again when it is restored', () => {
    const one = put(twins());
    const two = put(one.all, tieMove(one.fin, 'out', 'in2'));
    const gone = two.all.map((r) => (r.id === 'in2' ? { ...r, deletedAt: 'x' } : r));
    expect(whys(financeFrom(gone))).toContainEqual(['out', 'gone']);
    expect(whys(two.fin)).not.toContainEqual(['out', 'gone']);
    // Cleared, it is a move looking for its other side, and finds the first one.
    expect(side(put(gone, dropGone(financeFrom(gone).txns, 'out')).fin, 'out')).toBe('in1');
  });

  it('let go when it turns out not to be this move', () => {
    const one = put(twins());
    const two = put(one.all, tieMove(one.fin, 'out', 'in2'));
    const changed = release(two.fin.txns, 'out');
    expect(changed.every((t) => !t.data.moveWith)).toBe(true);
    expect(changed.map((t) => t.id).sort()).toEqual(['in2', 'out']);
  });

  it('keep both accounts’ balances right', () => {
    const one = put([settings, txn('out', A, '2026-12-05', 'out', 800, { party: ME, balance: 200 }), txn('in', B, '2026-12-06', 'in', 800, { party: 'Q R', balance: 900 })]);
    const { fin } = put(one.all, tieMove(one.fin, 'out', 'in'));
    expect(positions(fin.settings.accounts, fin.txns, fin.settings, null, '2026-12-07').total).toBe(1100);
  });
});

describe('in two things at once', () => {
  const both = () => put([settings, txn('p', A, '2026-12-05', 'out', 500, { split: 'theirs', own: true }), txn('m', A, '2026-12-07', 'in', 500, { paysFor: 'p' })]);
  it('is pinned until one is kept', () => {
    const one = both();
    expect(whys(one.fin)).toEqual([['p', 'twice']]);
    const split = put(one.all, keepOne(one.fin.txns, 'p', 'split')).fin;
    expect(unsettled(split)).toEqual([]);
    const move = put(one.all, keepOne(one.fin.txns, 'p', 'move')).fin;
    expect(whys(move)).toEqual([['p', 'which']]);
    expect(move.txns.find((t) => t.id === 'm').data.paysFor).toBe(null);
  });
});

describe('turning one round', () => {
  it('lets its ties go, keeps what the bank said, and is pinned on a statement', () => {
    const one = put([settings, txn('p', A, '2026-12-05', 'out', 500, { split: 'theirs' }), txn('m', A, '2026-12-07', 'in', 500, { paysFor: 'p' })]);
    const two = put(one.all, turnRound(one.fin.txns, 'p', { cat: 'income', at: '2026-12-08T00:00:00Z' }));
    const p = two.fin.txns.find((t) => t.id === 'p').data;
    expect(p).toMatchObject({ dir: 'in', readDir: 'out', split: null });
    expect(two.fin.txns.find((t) => t.id === 'm').data.paysFor).toBe(null);
    const [m] = unsettled(two.fin);
    expect(m.why).toBe('turned');
    expect(moveText(m, (k) => k)).toContain('the statement says money out');
    const back = put(two.all, turnRound(two.fin.txns, 'p', { cat: 'other', at: 'x' })).fin;
    expect(back.txns.find((t) => t.id === 'p').data).toMatchObject({ dir: 'out', readDir: null, turnedAt: null });
    expect(unsettled(back)).toEqual([]);
  });

  it('one added by you isn’t pinned, and a statement that agrees joins it only once', () => {
    const mine = txn('x', A, '2026-12-05', 'out', 70, { sources: ['manual'], readDir: 'in', party: 'SHOP', kind: 'card' });
    const { fin } = put([settings, mine]);
    expect(unsettled(fin)).toEqual([]);
    const row = { source: 'statement', key: 'st:1', date: '2026-12-05', book: '2026-12-05', time: null, dir: 'out', mvr: 70, cur: 'MVR', fx: null, kind: 'card', party: 'SHOP', account: A, bank: 'MIB', card: null, balance: 10, raw: 'SHOP' };
    const p = plan(fin, [row]);
    expect(p.update[0].data.readDir).toBe(null);
    const again = put([settings, { ...mine, data: p.update[0].data }]);
    expect(plan(again.fin, [row])).toMatchObject({ dup: 1, fresh: 0 });
  });
});
