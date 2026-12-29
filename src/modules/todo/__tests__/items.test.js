import { describe, it, expect } from 'vitest';
import {
  REMINDER, TASK, allItems, dayIso, deleteItem, fieldsOf, group, itemFor, parseQuick, place, saveItem, setHigh, tagsOf, toggleItem,
} from '../items';
import { actPatches, finish } from '../act';

const NOW = new Date(2026, 10, 15, 9, 30); // Sunday 15 Nov 2026, 9:30 local
const at = (d, h = 0, m = 0) => new Date(2026, 10, d, h, m).toISOString();
const BLANK = { title: 'x', notes: '', when: null, extra: [], due: '', rule: null, alarm: false, steps: [], high: false, tags: [], home: 'auto' };

function fakeRepo() {
  let n = 0;
  const recs = [];
  return {
    recs,
    live: (type) => recs.filter((r) => r.type === type && !r.deletedAt),
    query: ({ type }) => recs.filter((r) => r.type === type && !r.deletedAt),
    get: (id) => recs.find((r) => r.id === id) || null,
    create: (type, f) => { const r = { id: `r${++n}`, type, links: [], data: {}, tags: [], notes: '', home: 'auto', dueAt: null, doneAt: null, deletedAt: null, createdAt: `2026-11-01T00:00:0${n}Z`, ...f }; recs.push(r); return r; },
    update: (id, patch) => { const i = recs.findIndex((r) => r.id === id); recs[i] = { ...recs[i], ...patch }; return recs[i]; },
    softDelete: (id) => { const i = recs.findIndex((r) => r.id === id); recs[i] = { ...recs[i], deletedAt: 'now' }; },
  };
}
const titles = (l) => l.map((i) => i.title);

describe('parseQuick', () => {
  it('reads tag, important and a trailing day', () => {
    expect(parseQuick('Pay water bill #home ! tomorrow', NOW)).toEqual({ title: 'Pay water bill', tag: 'home', high: true, due: '2026-11-16' });
    expect(parseQuick('Call Ali today', NOW).due).toBe('2026-11-15');
    expect(parseQuick('  Tomorrow  ', NOW)).toEqual({ title: 'Tomorrow', tag: '', high: false, due: '' });
  });
});

describe('one list from two kinds of record', () => {
  it('shows a task and its reminder once, and a reminder whose task is gone by itself', () => {
    const repo = fakeRepo();
    const t = repo.create(TASK, { title: 'Report', dueAt: dayIso('2026-11-20') });
    repo.create(REMINDER, { title: 'Report', dueAt: at(18, 9), links: [{ rel: 'task', id: t.id }] });
    repo.create(REMINDER, { title: 'Lost', dueAt: at(18, 9), links: [{ rel: 'task', id: 'gone' }] });
    repo.create(REMINDER, { title: 'Milk' });
    const items = allItems(repo);
    expect(titles(items)).toEqual(['Report', 'Lost', 'Milk']);
    expect(items[0]).toMatchObject({ due: dayIso('2026-11-20'), next: at(18, 9) });
    expect(itemFor(repo, repo.recs[1]).id).toBe(t.id);
  });

  it('puts each under its day', () => {
    const p = (due, next) => place({ due, next }, NOW);
    expect(p(null, null)).toEqual({ late: false, day: '' });
    expect(p(null, at(15, 9))).toEqual({ late: true, day: '2026-11-15' }); // half an hour ago
    expect(p(null, at(15))).toEqual({ late: false, day: '2026-11-15' }); // no time: all of today
    expect(p(null, at(14))).toEqual({ late: true, day: '2026-11-14' });
    expect(p(dayIso('2026-11-15'), null)).toEqual({ late: false, day: '2026-11-15' });
    expect(p(dayIso('2026-11-14'), at(20, 9))).toEqual({ late: true, day: '2026-11-14' });
    // Due Friday, reminded Wednesday: there on Wednesday, and today once the reminder has come.
    expect(p(dayIso('2026-11-20'), at(18, 9))).toEqual({ late: false, day: '2026-11-18' });
    expect(p(dayIso('2026-11-20'), at(14, 9))).toEqual({ late: false, day: '2026-11-15' });
  });

  it('groups by day and time, with counts for the tiles', () => {
    const repo = fakeRepo();
    const add = (title, f) => repo.create(REMINDER, { title, ...f });
    add('evening', { dueAt: at(15, 20) }); add('whole day', { dueAt: at(15) }); add('noon', { dueAt: at(15, 12) });
    add('plain'); add('flagged', { data: { priority: 'high' }, tags: ['home'] });
    add('friday', { dueAt: at(20, 8) }); add('missed', { dueAt: at(13, 8) }); add('done', { doneAt: at(14) });
    const g = group(allItems(repo), NOW);
    expect(titles(g.today)).toEqual(['noon', 'evening', 'whole day']);
    expect(titles(g.any)).toEqual(['flagged', 'plain']);
    expect([titles(g.late), titles(g.soon), titles(g.high), titles(g.done)]).toEqual([['missed'], ['friday'], ['flagged'], ['done']]);
    expect(g.days.map(([d]) => d)).toEqual(['2026-11-15', '2026-11-20']);
    expect(tagsOf(allItems(repo))).toEqual(['home']);
  });
});

describe('saving', () => {
  const step = { id: 's', text: 'Call', done: false };

  it('keeps an item one reminder record, whatever else it has', () => {
    const repo = fakeRepo();
    const id = saveItem(repo, null, { ...BLANK, when: at(16, 8), steps: [step], high: true, tags: ['car'], rule: { freq: 'weekly', interval: 1 } });
    expect(repo.recs).toHaveLength(1);
    expect(repo.get(id)).toMatchObject({ type: REMINDER, dueAt: at(16, 8), tags: ['car'], data: { priority: 'high', steps: [step], rule: { freq: 'weekly' } } });
    // The same date again: what was sent stays sent. Another date: a fresh one.
    repo.update(id, { data: { ...repo.get(id).data, pushedAt: 'p', alarmSnoozeUntil: 's' } });
    const f = fieldsOf(itemFor(repo, repo.get(id)));
    saveItem(repo, itemFor(repo, repo.get(id)), { ...f, title: 'y' });
    expect(repo.get(id).data.pushedAt).toBe('p');
    saveItem(repo, itemFor(repo, repo.get(id)), { ...f, when: at(17, 8) });
    expect(repo.get(id).data).not.toHaveProperty('pushedAt');
    expect(repo.get(id).data).not.toHaveProperty('alarmSnoozeUntil');
  });

  it('a due day of its own makes it a task with that reminder, losing nothing', () => {
    const repo = fakeRepo();
    const r = saveItem(repo, null, { ...BLANK, title: 'Passport', notes: 'bring photos', when: at(18, 9), steps: [step], tags: ['home'] });
    const f = fieldsOf(itemFor(repo, repo.get(r)));
    const id = saveItem(repo, itemFor(repo, repo.get(r)), { ...f, due: '2026-11-20' });
    expect(repo.get(id)).toMatchObject({ type: TASK, notes: 'bring photos', dueAt: dayIso('2026-11-20'), tags: ['home'], data: { steps: [step] } });
    expect(repo.get(r)).toMatchObject({ title: 'Passport', notes: '', dueAt: at(18, 9), links: [{ rel: 'task', id }] });
    expect(repo.get(r).data).not.toHaveProperty('steps');
    expect(allItems(repo)).toHaveLength(1);
    expect(fieldsOf(allItems(repo)[0])).toEqual({ ...f, due: '2026-11-20' });
  });

  it('adds, moves and removes a task\'s reminders', () => {
    const repo = fakeRepo();
    const id = saveItem(repo, null, { ...BLANK, when: at(16, 8), extra: [{ at: at(17, 8) }] });
    expect(repo.live(REMINDER)).toHaveLength(2);
    const item = () => itemFor(repo, repo.get(id));
    const f = fieldsOf(item());
    expect(f).toMatchObject({ when: at(16, 8), extra: [{ at: at(17, 8) }] });
    saveItem(repo, item(), { ...f, when: at(17, 8), extra: [] });
    expect(repo.live(REMINDER).map((r) => r.dueAt)).toEqual([at(17, 8)]);
    saveItem(repo, item(), { ...f, when: null, extra: [] });
    expect(repo.live(REMINDER)).toEqual([]);
    expect(repo.get(id).type).toBe(TASK);
  });

  it('important can be set from the list without touching the rest', () => {
    const repo = fakeRepo();
    const id = saveItem(repo, null, { ...BLANK, when: at(16, 8), alarm: true });
    setHigh(repo, itemFor(repo, repo.get(id)), true);
    expect(repo.get(id)).toMatchObject({ dueAt: at(16, 8), data: { alarm: true, priority: 'high' } });
  });

  it('deletes a task with its reminders', () => {
    const repo = fakeRepo();
    const id = saveItem(repo, null, { ...BLANK, when: at(16, 8), due: '2026-11-20' });
    deleteItem(repo, itemFor(repo, repo.get(id)));
    expect(repo.recs.every((r) => r.deletedAt)).toBe(true);
  });
});

describe('done', () => {
  it('finishes a task with its reminders, and opens again', () => {
    const repo = fakeRepo();
    const id = saveItem(repo, null, { ...BLANK, when: at(16, 8), due: '2026-11-20' });
    toggleItem(repo, itemFor(repo, repo.get(id)));
    expect(repo.recs.every((r) => r.doneAt)).toBe(true);
    expect(itemFor(repo, repo.get(id)).done).toBe(true);
    toggleItem(repo, itemFor(repo, repo.get(id)));
    expect(itemFor(repo, repo.get(id)).done).toBe(false);
  });

  it('a repeating one moves on, due day and all, with its steps to do again', () => {
    const task = { id: 't', dueAt: dayIso('2026-11-20'), data: { steps: [{ id: 's', text: 'a', done: true }] } };
    const rem = { id: 'r', dueAt: at(18, 9), data: { rule: { freq: 'weekly', interval: 1 } } };
    const old = { id: 'o', dueAt: at(17, 9), data: {} };
    const p = Object.fromEntries(finish(task, [rem, old], { now: new Date(2026, 10, 18, 10) }).map((x) => [x.id, x.patch]));
    expect(p.t).toMatchObject({ doneAt: null, dueAt: dayIso('2026-11-27'), data: { steps: [{ done: false }] } });
    expect(p.r).toMatchObject({ doneAt: null, dueAt: at(25, 9) });
    expect(p.o.doneAt).toBeTruthy();
    // Finished two weeks late: still due after its reminder.
    const q = Object.fromEntries(finish(task, [rem], { now: new Date(2026, 11, 3, 10) }).map((x) => [x.id, x.patch]));
    expect(q.r.dueAt).toBe(new Date(2026, 11, 9, 9).toISOString());
    expect(q.t.dueAt).toBe(new Date(2026, 11, 11).toISOString());
  });

  it("Done on a notification finishes the task; Snooze is only that reminder's", () => {
    const task = { id: 't', dueAt: null, doneAt: null, data: {} };
    const r = (id, d) => ({ id, dueAt: at(d, 9), doneAt: null, data: {} });
    const [a, b] = [r('a', 15), r('b', 17)];
    const ask = (x) => actPatches(a, task, [a, b], { due: a.dueAt, ...x }, NOW)?.map((y) => y.id);
    expect(ask({ action: 'done' })).toEqual(['t', 'a', 'b']);
    expect(ask({ action: 'snooze', minutes: 30 })).toEqual(['a']);
    expect(ask({ action: 'done', due: at(1) })).toBeUndefined();
    expect(actPatches(a, null, [], { action: 'done', due: a.dueAt }, NOW)).toEqual([{ id: 'a', patch: { doneAt: NOW.toISOString() } }]);
  });
});
