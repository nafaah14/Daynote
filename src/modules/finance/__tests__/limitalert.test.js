import fs from 'node:fs';
import { describe, it, expect } from 'vitest';
import { limitAlerts, monthAt } from '../limitalert';

// Made-up limits and messages.
const now = '2026-12-23T10:00:00Z';
const lim = (cat, spent, amount, name = cat) => ({ cat, name, spent, amount });
const sms = (mvr, at = 'SOME CAFE', day = '23/12/26', ref = '1') => `Transaction from 1111 on ${day} at 14:05:00 for MVR${mvr} at ${at} was processed. Reference No:${ref}, Approval Code:${ref}.`;
const run = (o) => limitAlerts({ figures: { month: '2026-12', limits: [lim('food', 1500, 2000, 'Food')] }, now, ...o });

describe('limit notifications', () => {
  it('say so once at 80% and once when passed', () => {
    expect(run({}).alerts).toEqual([]);
    const a = run({ waiting: [sms('150.00')] });
    expect(a.alerts).toEqual([{ cat: 'food', title: 'Food: 82% of your limit', body: 'MVR 1,650.00 of 2,000.00 spent in December. 350.00 left.' }]);
    expect(run({ waiting: [sms('150.00')], sent: a.sent }).alerts).toEqual([]);
    const b = run({ waiting: [sms('150.00'), sms('400.00', 'SOME CAFE', '23/12/26', '2')], sent: a.sent });
    expect(b.alerts[0]).toMatchObject({ title: 'Food: over your limit', body: 'MVR 2,050.00 spent in December, 50.00 over 2,000.00.' });
    expect(run({ waiting: [sms('900.00')] }).alerts).toHaveLength(1);
  });
  it('count a message only in its own category, by your rules, once', () => {
    expect(run({ waiting: [sms('900.00', 'VILLA FUEL')] }).alerts).toEqual([]);
    expect(run({ waiting: [sms('900.00', 'VILLA FUEL')], rules: [{ title: 'Villa Fuel', data: { key: 'villa fuel', cat: 'food' } }] }).alerts).toHaveLength(1);
    expect(run({ waiting: [sms('60.00'), sms('60.00')] }).alerts).toEqual([]);
    const all = { figures: { month: '2026-12', limits: [lim('all', 700, 1000), lim('g-1', 700, 1000)] }, settings: { catGroups: [{ id: 'g-1', label: 'Eating', cats: ['food'] }] } };
    expect(run({ ...all, waiting: [sms('200.00')] }).alerts.map((x) => x.cat)).toEqual(['all', 'g-1']);
    expect(run({ ...all, waiting: [sms('200.00', 'VILLA FUEL')] }).alerts.map((x) => x.cat)).toEqual(['all']);
  });
  it('start afresh with a new month or a new amount', () => {
    const sent = { month: '2026-12', limits: { food: { level: 2, amount: 2000 } } };
    expect(monthAt('2026-12-31T20:00:00Z')).toBe('2027-01');
    const jan = run({ now: '2027-01-02T00:00:00Z', sent });
    expect(jan).toMatchObject({ alerts: [], sent: { month: '2027-01', limits: {} } });
    expect(run({ sent, figures: { month: '2026-12', limits: [lim('food', 1500, 1600, 'Food')] } }).alerts).toHaveLength(1);
  });
  it('need no screen code: the server runs all of it', () => {
    const seen = new Set();
    const walk = (f) => {
      if (seen.has(f)) return;
      seen.add(f);
      const src = fs.readFileSync(`src/modules/finance/${f}`, 'utf8');
      expect(src, f).not.toMatch(/from '(react|lucide-react)/);
      [...src.matchAll(/from '\.\/([\w]+)'/g)].forEach((m) => walk(`${m[1]}.js`));
    };
    walk('limitalert.js');
    walk('parse.js');
  });
});
