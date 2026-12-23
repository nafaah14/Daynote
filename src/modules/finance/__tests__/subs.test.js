import { describe, it, expect } from 'vitest';
import { serviceOf, owners, chargesFor, chargesBySub, suggestions, renewalOf, quietSince, priceChange, guessCycle, joined, merged, keeping, priceIn } from '../subs';

// Made-up charges, in the spellings banks use.
let n = 0;
const ch = (party, date, mvr, d = {}) => ({ id: `c${++n}`, title: party, data: { dir: 'out', kind: 'card', party, date, mvr, cur: 'MVR', fx: null, account: 'MIB ··1000', bank: 'MIB', cat: 'subscriptions', ...d } });
const sub = (id, title, data) => ({ id, title, data: { cycle: 'monthly', ...data } });
const ids = (l) => l.map((t) => t.id);

describe('one service, many spellings', () => {
  it('knows it', () => {
    expect(['GOOGLE *GOOGLE*ONE 22M', 'Googlegoogle One', 'Google One'].map((x) => serviceOf(x).label)).toEqual(['Google One', 'Google One', 'Google One']);
    expect(['ANTHROPIC* CLAUDE SUB', 'Claude (Anthropic)', 'Claude.Ai Subscription', 'CLAUDE.AI'].map((x) => serviceOf(x).key)).toEqual(['claude', 'claude', 'claude', 'claude']);
    expect(['Googlespotify Music', 'Googletoddler Drawin', 'Some App 12M'].map((x) => serviceOf(x).label)).toEqual(['Spotify', 'Toddler Drawin', 'Some App']);
  });
});

describe('charges by name and price', () => {
  const small = [ch('Google One', '2026-12-05', 55.28), ch('Google One', '2026-11-05', 57.34)];
  const big = [ch('Googlegoogle One', '2026-11-19', 170.34), ch('Google One', '2026-10-19', 170.34)];
  const claude = [ch('Claude.Ai Subscription', '2026-12-04', 308.4), ch('Claude (Anthropic)', '2026-11-04', null, { cur: 'USD', fx: 20 })];
  const all = [...small, ...big, ...claude];

  it('groups what isn’t added yet by service and price, whatever the spelling', () => {
    expect(suggestions(all, []).map((g) => [g.name, g.count, g.currency, g.amount])).toEqual([
      ['Google One', 2, 'MVR', 55.28], ['Claude', 2, 'USD', 20], ['Google One', 2, 'MVR', 170.34],
    ]);
  });
  it('keeps two of one name apart by price, though the statement only has MVR', () => {
    const a = sub('a', 'Google One', { amount: 3.49, currency: 'USD' });
    expect(ids(chargesFor(a, all, [a]))).toEqual(ids(small));
    expect(suggestions(all, [a]).map((g) => g.mvr)).toEqual([308.4, 170.34]);
    const b = sub('b', 'Google One 2 TB', { amount: 10.99, currency: 'USD' });
    expect(ids(chargesBySub([a, b], all).get('b'))).toEqual(ids(big));
  });
  it('takes any price when it varies, but not one another subscription has', () => {
    const any = sub('a', 'Google One', { amount: 1, currency: 'USD', varies: true });
    const b = sub('b', 'Google One', { amount: 170, currency: 'MVR' });
    expect(ids(chargesBySub([any, b], all).get('a'))).toEqual(ids(small));
  });
  it('does what you say: in, out, not a subscription', () => {
    const a = sub('a', 'Google One', { amount: 55, currency: 'MVR', add: [big[0].id], drop: [small[1].id] });
    expect(ids(chargesFor(a, all, [a]))).toEqual([small[0].id, big[0].id]);
    expect(suggestions(all, [], { notSubs: [{ service: 'google one', mvr: 168 }] })).toHaveLength(2);
  });
  it('works a price back from MVR only when it has to', () => {
    expect(priceIn({ mvr: 154.2, cur: 'MVR', fx: null }, 'USD')).toBe(10);
    expect(priceIn({ mvr: 171, cur: 'USD', fx: 10 }, 'USD')).toBe(10);
    expect(priceIn({ mvr: 171, cur: 'MVR', fx: null, billed: 9.99 }, 'USD')).toBe(9.99);
  });
});

describe('joining, changing and stopping', () => {
  const old = [ch('Spotify', '2026-08-14', null, { cur: 'USD', fx: 4.99 }), ch('Spotify', '2026-07-14', null, { cur: 'USD', fx: 4.99 })];
  const now = [ch('Googlespotify Music', '2026-10-14', null, { cur: 'USD', fx: 7.99 }), ch('Googlespotify Music', '2026-09-14', null, { cur: 'USD', fx: 7.99 })];
  const all = [...now, ...old];
  const s = () => sub('s', 'Spotify', { amount: 4.99, currency: 'USD' });

  it('a new price joined to it becomes its price, and the old charges stay', () => {
    const [g] = suggestions(all, [s()]);
    expect(g.ids).toEqual(ids(now));
    const next = { ...s(), data: joined(s(), chargesFor(s(), all), g, {}) };
    expect(next.data.amount).toBe(7.99);
    expect(ids(chargesFor(next, all, [next]))).toEqual(ids(all));
    expect(priceChange(next, chargesFor(next, all, [next]))).toEqual({ from: 4.99, to: 7.99 });
    const later = ch('Spotify', '2026-11-14', null, { cur: 'USD', fx: 7.99 });
    expect(owners([next], [later]).get(later.id)).toBe('s');
  });
  it('an older price joined to it changes nothing but its history', () => {
    const cur = sub('s', 'Spotify', { amount: 7.99, currency: 'USD' });
    const [g] = suggestions(all, [cur]);
    expect(joined(cur, chargesFor(cur, all), g, {}).amount).toBe(7.99);
  });
  it('a stopped one keeps its charges from a new one at the same price, and takes no later ones', () => {
    const off = { ...s(), data: { ...keeping(s(), old), active: false, until: '2026-08-14' } };
    const again = sub('a', 'Spotify', { amount: 4.99, currency: 'USD' });
    const later = ch('Spotify', '2026-12-14', null, { cur: 'USD', fx: 4.99 });
    const by = chargesBySub([again, off], [...old, later]);
    expect([ids(by.get('s')), ids(by.get('a'))]).toEqual([ids(old), [later.id]]);
    const g = suggestions([...old, later], [off])[0];
    expect(joined(off, old, g, {})).toMatchObject({ active: true, until: null });
  });
  it('merging two keeps every charge and both names', () => {
    const b = sub('b', 'Music app', { amount: 7.99, currency: 'USD', add: ids(now) });
    const data = merged(s(), old, b, now);
    expect(data.add.sort()).toEqual(ids(all).sort());
    expect(data.names).toContain('music app');
  });
});

describe('renewals', () => {
  const a = sub('a', 'Netflix', { amount: 9.99, currency: 'GBP', start: '2026-01-15' });
  it('follows the last charge', () => {
    expect(renewalOf(a, [ch('Netflix', '2026-12-17', 200)], '2026-12-23')).toBe('2027-01-17');
    expect(renewalOf(a, [ch('Netflix', '2026-12-23', 200)], '2026-12-23')).toBe('2027-01-23');
    expect(renewalOf(a, [], '2026-12-10')).toBe('2026-12-15');
    expect(renewalOf({ ...a, data: { ...a.data, start: null } }, [])).toBe(null);
  });
  it('calls it quiet only when its account is known well past the due day', () => {
    const last = ch('Netflix', '2026-09-15', 200);
    expect(quietSince(a, [last], [last, ch('Shop', '2026-10-01', 5)])).toBe(null);
    expect(quietSince(a, [last], [last, ch('Shop', '2026-12-20', 5, { account: 'BML ··1' })])).toBe(null);
    expect(quietSince(a, [last], [last, ch('Shop', '2026-12-20', 5)])).toBe('2026-09-15');
  });
  it('guesses how often', () => {
    expect([guessCycle(['2026-12-05']), guessCycle(['2026-12-05', '2026-11-05', '2026-10-06']), guessCycle(['2026-12-05', '2025-12-04']), guessCycle(['2026-12-15', '2026-12-08'])])
      .toEqual(['monthly', 'monthly', 'yearly', 'weekly']);
  });
});
