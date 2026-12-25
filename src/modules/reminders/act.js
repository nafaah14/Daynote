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
 * What finishing it writes; a repeating one rolls on to its next date instead. `tz` is the
 * device's getTimezoneOffset(): the server runs in UTC, where "a month later" can be another day.
 */
export function donePatch(rec, { now = new Date(), tz } = {}) {
  const rule = rec.data?.rule;
  if (!rule?.freq || !rec.dueAt) return { doneAt: now.toISOString() };
  const here = new Date(rec.dueAt).getTimezoneOffset();
  const shift = (here - (tz ?? here)) * 60_000;
  const next = nextFutureOccurrence(new Date(Date.parse(rec.dueAt) + shift).toISOString(), rule, new Date(now.getTime() + shift));
  // The next date is a fresh one: it pushes and rings again.
  return {
    dueAt: new Date(Date.parse(next) - shift).toISOString(),
    doneAt: null,
    data: { ...rec.data, lastDoneAt: now.toISOString(), pushedAt: null, alarmSnoozeUntil: null, alarmSnoozePushed: null },
  };
}

/**
 * What a notification's button writes, or null when there is nothing to do: already done, deleted,
 * or moved to another date since (`due` is the date the notification was for).
 */
export function actPatch(rec, { action, minutes, due, tz }, now = new Date()) {
  if (!rec || rec.deletedAt || rec.doneAt || (due && rec.dueAt !== due)) return null;
  if (action === 'done') return donePatch(rec, { now, tz });
  return { data: snoozedData(rec, minutes, now.getTime()) };
}
