import { describe, it, expect } from 'vitest';
import { couldMatch, planImport } from '../match.js';

// Made-up shop and amounts.
const sms = (more = {}) => ({ date: '2026-12-01', time: '10:00', dir: 'out', mvr: 80, cur: 'MVR', fx: null, kind: 'card', party: 'CORNER BAKERY', account: 'Card ··1111', card: '1111', bank: 'BML', sources: ['sms'], keys: ['sms:1'], ...more });
const st = { source: 'statement', key: 'st:1', date: '2026-12-03', book: '2026-12-03', time: null, dir: 'out', mvr: 80, cur: 'MVR', fx: null, kind: 'card', party: 'CORNER BAKERY', account: 'BML ··2000', bank: 'BML', card: null, balance: 10, raw: 'x' };

describe('a day you set yourself', () => {
  it('still joins its statement row by the bank’s day, and stays', () => {
    const d = sms({ date: '2026-10-15', time: null, dateSet: true, readDate: '2026-12-01' });
    expect(couldMatch(d, { ...st, statementDate: st.date })).toBe(true);
    const p = planImport([{ id: 'a', title: 'Corner Bakery', data: d }], [st]);
    expect(p).toMatchObject({ merged: 1, fresh: 0 });
    expect(p.update[0].data).toMatchObject({ date: '2026-10-15', statementDate: '2026-12-03', readDate: '2026-12-01' });
  });

  it('stays when the bank’s message joins one you typed', () => {
    const d = sms({ date: '2026-12-02', time: null, dateSet: true, sources: ['manual'], keys: ['manual:1'], account: 'BML ··2000', card: null });
    const p = planImport([{ id: 'a', title: 'Bakery', data: d }], [{ ...sms(), source: 'sms', key: 'sms:9', raw: 'x' }]);
    expect(p.merged).toBe(1);
    expect(p.update[0].data).toMatchObject({ date: '2026-12-02', readDate: '2026-12-01' });
  });
});
