/**
 * Done and snooze for a reminder, shared by the screen, the notification's buttons
 * (functions/_lib/reminderAct.js) and the reminder sender (workers/send-reminders). Pure.
 *
 * A snooze is `data.alarmSnoozeUntil` for every reminder, not only alarms: the name (and the
 * snooze_until column made from it) is older than snoozing ordinary ones.
 */
import { nextFutureOccurrence } from './recurrence.js';
import { snoozedData } from './alarm.js';

export const SNOOZE_MAX_MIN = 7 * 24 * 60;

/** Snoozed for the date it has now (one left from before a repeat rolled on doesn't count). */
export const snoozedTo = (rec) => {
  const until = rec?.data?.alarmSnoozeUntil;
  return until && rec.dueAt && until >= rec.dueAt ? until : null;
};

/** The sender's: the snooze has ended and nobody was told yet. */
export const snoozeDue = (rec, now) => {
  const until = snoozedTo(rec);
  return !!until && until <= now && !rec.deletedAt && !rec.doneAt
    && rec.data.alarmSnoozePushed !== until && rec.data.alarmStopped !== rec.dueAt;
};

/**
 * What finishing a reminder writes; a repeating one rolls on to its next date instead. `tz` is the
 * device's getTimezoneOffset(): the server runs in UTC, where "a month later" can be another day.
 */
export function donePatch(rec, { now = new Date(), tz } = {}) {
  const rule = rec.data?.rule;
  if (!rule?.freq || !rec.dueAt) return { doneAt: now.toISOString() };
  // The next date is a fresh one: it pushes and rings again, and its steps start over.
  return {
    dueAt: roll(rec.dueAt, rule, now, tz),
    doneAt: null,
    data: { ...rec.data, ...freshSteps(rec), lastDoneAt: now.toISOString(), pushedAt: null, alarmSnoozeUntil: null, alarmSnoozePushed: null },
  };
}

function roll(iso, rule, now, tz) {
  const here = new Date(iso).getTimezoneOffset();
  const shift = (here - (tz ?? here)) * 60_000;
  const next = nextFutureOccurrence(new Date(Date.parse(iso) + shift).toISOString(), rule, new Date(now.getTime() + shift));
  return new Date(Date.parse(next) - shift).toISOString();
}

const freshSteps = (rec) => (rec.data?.steps?.length ? { steps: rec.data.steps.map((s) => ({ ...s, done: false })) } : {});

/**
 * Finishing a whole item: [{ id, patch }] for a task and its reminders, or for one reminder by itself
 * (`task` null). When one of a task's reminders repeats, the task stays open: that reminder and the due
 * day move on, the steps start over, and other reminders that already came are closed.
 */
export function finish(task, reminders, { now = new Date(), tz } = {}) {
  const open = reminders.filter((r) => !r.doneAt && !r.deletedAt);
  const again = open.find((r) => r.data?.rule?.freq && r.dueAt);
  if (!task) return open.map((r) => ({ id: r.id, patch: donePatch(r, { now, tz }) }));
  const at = now.toISOString();
  if (!again) return [{ id: task.id, patch: { doneAt: at } }, ...open.map((r) => ({ id: r.id, patch: { doneAt: at } }))];
  const rolled = donePatch(again, { now, tz });
  const patch = { doneAt: null, data: { ...task.data, ...freshSteps(task) } };
  if (task.dueAt) {
    const { rule } = again.data;
    patch.dueAt = roll(task.dueAt, rule, now, tz);
    // Due on or after its reminder before, and so again.
    for (let n = 0; n < 500 && task.dueAt >= again.dueAt && patch.dueAt < rolled.dueAt; n++) {
      patch.dueAt = roll(patch.dueAt, rule, new Date(Date.parse(patch.dueAt)), tz);
    }
  }
  return [
    { id: task.id, patch }, { id: again.id, patch: rolled },
    ...open.filter((r) => r !== again && (!r.dueAt || r.dueAt <= at)).map((r) => ({ id: r.id, patch: donePatch(r, { now, tz }) })),
  ];
}

/**
 * What a notification's button writes to the item: [{ id, patch }]. Done finishes the whole of it, its
 * task and other reminders too (`task`, `linked` = all of that task's reminders); a snooze is only the
 * reminder's own. Null as in actPatch.
 */
export function actPatches(rec, task, linked, ask, now = new Date()) {
  const patch = actPatch(rec, ask, now);
  if (!patch) return null;
  if (ask.action !== 'done' || !task || task.deletedAt || task.doneAt) return [{ id: rec.id, patch }];
  return finish(task, linked, { now, tz: ask.tz });
}

/**
 * What a notification's button writes to one reminder, or null when there is nothing to do: already done, deleted,
 * or moved to another date since (`due` is the date the notification was for).
 */
export function actPatch(rec, { action, minutes, due, tz }, now = new Date()) {
  if (!rec || rec.deletedAt || rec.doneAt || (due && rec.dueAt !== due)) return null;
  if (action === 'done') return donePatch(rec, { now, tz });
  return { data: snoozedData(rec, minutes, now.getTime()) };
}
