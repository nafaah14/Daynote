import { describe, expect, it } from 'vitest';
import { actPatch, snoozeDue, snoozedTo } from '../act';
import { NO_WHEN, inMinutes, pickDay, pickTime, withTime } from '../../../core/quickwhen';
import { lateToTell } from '../../tasks/lib/tasks';

const DUE = '2026-12-25T06:00:00.000Z';
const NOW = new Date('2026-12-25T06:05:00.000Z');
const rec = (data = {}, over = {}) => ({ id: 'r1', dueAt: DUE, doneAt: null, deletedAt: null, data: { rule: null, pushedAt: 'x', ...data }, ...over });

describe("a notification's buttons", () => {
  it('done finishes it once, never a later date or twice', () => {
    expect(actPatch(rec(), { action: 'done', due: DUE }, NOW)).toEqual({ doneAt: NOW.toISOString() });
    expect(actPatch(rec({}, { doneAt: 'x' }), { action: 'done', due: DUE }, NOW)).toBeNull();
    expect(actPatch(rec({}, { dueAt: '2026-12-26T06:00:00.000Z' }), { action: 'done', due: DUE }, NOW)).toBeNull();
  });

  it("a monthly one keeps the device's own day, wherever it is worked out", () => {
    // 1 Jan 00:00 in Maldives is still 31 Dec in UTC.
    const p = actPatch(rec({ rule: { freq: 'monthly', interval: 1 } }, { dueAt: '2026-12-31T19:00:00.000Z' }),
      { action: 'done', tz: -300 }, new Date('2026-12-31T19:01:00.000Z'));
    expect(p.dueAt).toBe('2027-01-31T19:00:00.000Z');
    expect(p.data.pushedAt).toBeNull();
  });

  it('snooze tells again once, when it ends', () => {
    const s = { ...rec(), ...actPatch(rec(), { action: 'snooze', minutes: 30, due: DUE }, NOW) };
    expect(snoozedTo(s)).toBe('2026-12-25T06:35:00.000Z');
    expect(snoozeDue(s, '2026-12-25T06:34:00.000Z')).toBe(false);
    expect(snoozeDue(s, '2026-12-25T06:35:00.000Z')).toBe(true);
    expect(snoozeDue({ ...s, data: { ...s.data, alarmSnoozePushed: s.data.alarmSnoozeUntil } }, '2026-12-25T06:40:00.000Z')).toBe(false);
    expect(snoozeDue({ ...s, dueAt: '2026-12-26T06:00:00.000Z' }, '2026-12-26T06:00:00.000Z')).toBe(false);
  });
});

describe("the add bar's day and time", () => {
  const now = new Date('2026-12-25T13:00');
  it('a time alone is today, or tomorrow once passed', () => {
    expect(pickTime(NO_WHEN, '15:00', now)).toEqual({ day: '2026-12-25', time: '15:00' });
    expect(pickTime(NO_WHEN, '08:00', now)).toEqual({ day: '2026-12-26', time: '08:00' });
  });
  it('the same choice again takes it off; today drops a passed time', () => {
    expect(pickDay({ day: '2026-12-26', time: '08:00' }, '2026-12-26', now)).toEqual(NO_WHEN);
    expect(pickDay({ day: '2026-12-26', time: '08:00' }, '2026-12-25', now)).toEqual({ day: '2026-12-25', time: '' });
    expect(pickTime({ day: '2026-12-26', time: '08:00' }, '08:00', now)).toEqual({ day: '2026-12-26', time: '' });
  });
  it('in an hour can be tomorrow', () => {
    expect(inMinutes(60, new Date('2026-12-25T23:30'))).toEqual({ day: '2026-12-26', time: '00:30' });
  });
});

describe('a task with a reminder', () => {
  it('is told about by one of them', () => {
    const now = new Date('2026-12-25T13:00');
    const t = { id: 't1', dueAt: new Date('2026-12-24T00:00').toISOString(), doneAt: null };
    const r = (over) => ({ dueAt: new Date('2026-12-24T09:00').toISOString(), doneAt: null, links: [{ rel: 'task', id: 't1' }], ...over });
    expect(lateToTell([t], [], now)).toEqual([t]);
    expect(lateToTell([t], [r()], now)).toEqual([]);
    expect(lateToTell([t], [r({ doneAt: 'x' })], now)).toEqual([t]);
  });
});

describe("a task's reminder from its add bar", () => {
  const at = (h) => new Date(`2026-12-29T${h}`);
  it('gets a time when only a day was picked', () => {
    expect(withTime({ day: '2026-12-30', time: '' }, at('21:00'))).toEqual({ day: '2026-12-30', time: '08:00' });
    expect(withTime({ day: '2026-12-29', time: '' }, at('09:30'))).toEqual({ day: '2026-12-29', time: '12:00' });
    expect(withTime({ day: '2026-12-29', time: '' }, at('20:10'))).toEqual({ day: '2026-12-29', time: '21:10' });
  });
  it('leaves nothing, and a picked time, alone', () => {
    expect(withTime(NO_WHEN)).toBe(NO_WHEN);
    const w = { day: '2026-12-29', time: '15:00' };
    expect(withTime(w)).toBe(w);
  });
});
