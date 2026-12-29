import { startOfDay } from '../../core/dates';
import { finish } from './act.js';

/**
 * To do is one list over two kinds of record, both older than the page:
 *   reminders.task  one day and time that tells you (repeats, rings as an alarm)
 *   tasks.task      a due day, with any number of reminders linked to it (`links: [{ rel: 'task', id }]`)
 * Nothing is converted: `compose` reads both as items, a task and its reminders being one. A new item
 * is a reminder record, which the phone's home screen also shows, unless it needs a due day of its own
 * or a second reminder; then it is a task. Steps, tags, details and Important fit on either.
 */
export const REMINDER = 'reminders.task';
export const TASK = 'tasks.task';

/** Due days are whole days, stored as local midnight. */
export const dayIso = (ymd) => (ymd ? new Date(`${ymd}T00:00:00`).toISOString() : null);
export const ymdOf = (iso) => (iso ? new Date(iso).toLocaleDateString('en-CA') : '');
export const addDays = (n, from = new Date()) => {
  const d = startOfDay(from); d.setDate(d.getDate() + n); return d.toLocaleDateString('en-CA');
};

export const isLate = (t, now = new Date()) => !t.doneAt && !!t.dueAt && new Date(t.dueAt) < startOfDay(now);

/** A reminder with no time (local midnight) is for the whole day, so it's passed when the day is. */
const allDay = (iso) => { const d = new Date(iso); return !d.getHours() && !d.getMinutes(); };
export const gone = (iso, now = new Date()) => (allDay(iso) ? new Date(iso) < startOfDay(now) : new Date(iso) < now);

/**
 * "Pay water bill #home ! tomorrow" → title, tag, important and due day.
 * A trailing today / tomorrow / tmr sets the day.
 */
export function parseQuick(text, now = new Date()) {
  let tag = '';
  let high = false;
  let due = '';
  const words = [];
  for (const w of text.trim().split(/\s+/)) {
    if (/^#\S+/.test(w) && !tag) tag = w.slice(1);
    else if (/^!+$/.test(w)) high = true;
    else words.push(w);
  }
  const last = (words[words.length - 1] || '').toLowerCase();
  if (words.length > 1 && last === 'today') { due = addDays(0, now); words.pop(); }
  else if (words.length > 1 && (last === 'tomorrow' || last === 'tmr')) { due = addDays(1, now); words.pop(); }
  return { title: words.join(' '), tag, high, due };
}

const taskIdOf = (r) => (r.links || []).find((l) => l.rel === 'task')?.id;
const byDue = (a, b) => (a.dueAt || '9').localeCompare(b.dueAt || '9');
const repeats = (r) => !!r.data?.rule?.freq && !!r.dueAt;

function toItem(task, reminders, now) {
  const rec = task || reminders[0];
  const open = reminders.filter((r) => !r.doneAt && (r.dueAt || !task)).sort(byDue);
  // The form's own day and time: the one that repeats, else the first.
  const main = task ? open.find(repeats) || open[0] || null : rec;
  const next = open.find((r) => r.dueAt && !gone(r.dueAt, now)) || open.filter((r) => r.dueAt).pop();
  return {
    id: rec.id, rec, task: task || null, main, open,
    title: rec.title, notes: rec.notes || '', tags: rec.tags || [], home: rec.home, steps: rec.data?.steps || [],
    high: rec.data?.priority === 'high', done: !!rec.doneAt, doneAt: rec.doneAt,
    due: task?.dueAt || null,
    next: (task ? next?.dueAt : rec.dueAt) || null,
    nextRec: (task ? next : rec) || null,
    rule: main?.data?.rule || null, alarm: !!main?.data?.alarm,
  };
}

/** Every item, from the two kinds of record. A reminder whose task is gone stands by itself. */
export function compose(tasks, reminders, now = new Date()) {
  const linked = new Map(tasks.map((t) => [t.id, []]));
  const alone = [];
  for (const r of reminders) (linked.get(taskIdOf(r)) || alone).push(r);
  return [
    ...tasks.map((t) => toItem(t, linked.get(t.id), now)),
    ...alone.map((r) => toItem(null, [r], now)),
  ];
}

export const allItems = (repo) => compose(repo.query({ type: TASK }), repo.query({ type: REMINDER }));

/** The item a record belongs to: a linked reminder is its task. */
export function itemFor(repo, rec) {
  if (!rec) return null;
  const id = rec.type === TASK ? rec.id : taskIdOf(rec);
  const task = id && repo.get(id);
  if (task && !task.deletedAt) return toItem(task, repo.query({ type: REMINDER }).filter((r) => taskIdOf(r) === id), new Date());
  return rec.type === TASK ? null : toItem(null, [rec], new Date());
}

/**
 * Where it stands: late, or the day it belongs under ('' = any time). A due day decides what is late;
 * a reminder that has come while the due day is still ahead puts it under today.
 */
export function place(item, now = new Date()) {
  const today = ymdOf(now.toISOString());
  const { due, next } = item;
  if (due ? isLate({ dueAt: due }, now) : next && gone(next, now)) return { late: true, day: ymdOf(due || next) };
  if (due && next && gone(next, now)) return { late: false, day: today };
  return { late: false, day: [ymdOf(due), ymdOf(next)].filter(Boolean).sort()[0] || '' };
}

/** Open items split the way you'd look at them; `days` is [[day, items]] in order, done ones newest first. */
export function group(items, now = new Date()) {
  const today = ymdOf(now.toISOString());
  const at = (i) => (i.next && !allDay(i.next) ? i.next : i.next || i.due ? 'z' : '');
  const rows = items.filter((i) => !i.done).map((i) => ({ i, ...place(i, now) }))
    .sort((a, b) => a.day.localeCompare(b.day)
      || (a.day ? at(a.i).localeCompare(at(b.i)) : 0)
      || b.i.high - a.i.high
      || (a.i.rec.createdAt || '').localeCompare(b.i.rec.createdAt || ''));
  const pick = (f) => rows.filter(f).map((x) => x.i);
  const days = [...new Set(rows.filter((x) => !x.late && x.day).map((x) => x.day))]
    .map((d) => [d, pick((x) => !x.late && x.day === d)]);
  return {
    late: pick((x) => x.late),
    today: pick((x) => !x.late && x.day === today),
    soon: pick((x) => !x.late && x.day > today),
    any: pick((x) => !x.late && !x.day),
    high: pick((x) => x.i.high),
    done: items.filter((i) => i.done).sort((a, b) => b.doneAt.localeCompare(a.doneAt)),
    days,
  };
}

export const tagsOf = (items) => [...new Set(items.flatMap((i) => i.tags).filter(Boolean))].sort();

/** Late tasks to tell about: not one whose own reminder came due and is still open, as that told already. */
export function lateToTell(tasks, reminders, now = new Date()) {
  const told = new Set(reminders.filter((r) => !r.doneAt && r.dueAt && new Date(r.dueAt) <= now).map(taskIdOf));
  return tasks.filter((t) => isLate(t, now) && !told.has(t.id));
}

/* ------------------------------- writing ------------------------------- */

/** What was already sent, stopped or snoozed belongs to the date it was for. */
function dataFor(rec, at, fields) {
  const { pushedAt, alarmStopped, alarmSnoozeUntil, alarmSnoozePushed, ...data } = rec?.data || {};
  const told = rec && rec.dueAt === at ? { pushedAt, alarmStopped, alarmSnoozeUntil, alarmSnoozePushed } : {};
  for (const k of Object.keys(told)) if (told[k] == null) delete told[k];
  return { ...data, ...told, ...fields };
}

/**
 * Saves the form (or the add bar). `item` null = new. Fields: title, notes, when (ISO or null),
 * extra ([{ id?, at }], the other reminders), due ('YYYY-MM-DD' or ''), rule, alarm, steps, high, tags, home.
 */
export function saveItem(repo, item, f) {
  const old = item?.rec;
  const priority = f.high ? 'high' : old?.data?.priority === 'low' ? 'low' : 'normal';
  const shared = { title: f.title, notes: f.notes, tags: f.tags, home: f.home };
  const rings = { rule: f.when ? f.rule : null, alarm: !!f.when && f.alarm };

  if (!item?.task && !f.due && !f.extra.length) {
    const patch = { ...shared, dueAt: f.when, data: dataFor(old, f.when, { ...rings, priority, steps: f.steps }) };
    return old ? (repo.update(old.id, patch), old.id) : repo.create(REMINDER, patch).id;
  }

  const fields = { ...shared, dueAt: dayIso(f.due), data: { ...item?.task?.data, priority, steps: f.steps } };
  const id = item?.task ? (repo.update(item.task.id, fields), item.task.id) : repo.create(TASK, fields).id;
  const open = item?.open || [];
  const want = [
    ...(f.when ? [{ rec: item?.main, at: f.when, ...rings }] : []),
    ...f.extra.map((x) => { const rec = open.find((r) => r.id === x.id); return { rec, at: x.at, rule: rec?.data?.rule || null, alarm: !!rec?.data?.alarm }; }),
  ];
  const kept = new Set(want.map((w) => w.rec?.id));
  open.filter((r) => !kept.has(r.id)).forEach((r) => repo.softDelete(r.id));
  for (const { rec, at, rule, alarm } of want) {
    const { steps: _steps, priority: _priority, ...data } = dataFor(rec, at, { rule, alarm }); // the task's now
    const patch = {
      title: f.title, dueAt: at, data, notes: '', tags: [], home: 'auto',
      links: [...(rec?.links || []).filter((l) => l.rel !== 'task'), { rel: 'task', id }],
    };
    if (rec) repo.update(rec.id, patch); else repo.create(REMINDER, patch);
  }
  return id;
}

/** The form's fields for an item, so one thing about it can be changed from the list. */
export const fieldsOf = (item) => ({
  title: item.title, notes: item.notes, when: item.main?.dueAt || null,
  extra: item.open.filter((r) => r.dueAt && r.id !== item.main?.id).map((r) => ({ id: r.id, at: r.dueAt })),
  due: ymdOf(item.due), rule: item.rule, alarm: item.alarm, steps: item.steps, high: item.high, tags: item.tags, home: item.home,
});

export const setHigh = (repo, item, high) =>
  repo.update(item.id, { data: { ...item.rec.data, priority: high ? 'high' : 'normal' } });

/** Ticked: finished with its reminders, or on to its next date when it repeats. Ticked again: open. */
export function toggleItem(repo, item) {
  if (item.done) { repo.update(item.id, { doneAt: null }); return; }
  finish(item.task, item.task ? item.open : [item.rec]).forEach(({ id, patch }) => repo.update(id, patch));
}

export function deleteItem(repo, item) {
  if (item.task) repo.query({ type: REMINDER }).filter((r) => taskIdOf(r) === item.id).forEach((r) => repo.softDelete(r.id));
  repo.softDelete(item.id);
}
