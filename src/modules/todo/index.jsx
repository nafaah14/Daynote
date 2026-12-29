import { CheckSquare } from 'lucide-react';
import { useRepo } from '../../core/db/repo';
import { isOnAgendaDay, registerProvider } from '../../core/dashboardRegistry';
import { snoozedTo } from './act';
import { alarmRinging, snoozedData, stoppedData } from './alarm';
import { REMINDER, TASK, allItems, itemFor, lateToTell, toggleItem } from './items';
import { TodoForm } from './TodoForm';
import { Moved, TodoScreen } from './TodoScreen';

/* ------------------------------ dashboard ------------------------------- */

const toDashboardItem = (i, dueDate) => ({
  id: i.id, title: i.title, type: 'todo', dueDate, pinned: i.home === 'pinned', completed: i.done, completedAt: i.doneAt, record: i.rec,
});

registerProvider({
  id: 'todo',
  // On its due day and on the day its reminder comes.
  getItemsForDate: (date, repo) => allItems(repo).flatMap((i) => {
    const at = [i.next, i.due].filter(Boolean).find((x) => isOnAgendaDay(x, i.done, date));
    return at ? [toDashboardItem(i, at)] : [];
  }),
  getPinnedItems: (repo) => allItems(repo).filter((i) => i.home === 'pinned').map((i) => toDashboardItem(i, i.next || i.due)),
  togglePin: (repo, item) => repo.update(item.id, { home: item.pinned ? 'auto' : 'pinned' }),
  // Not a bare doneAt write: a repeating one rolls on instead of ever being done.
  toggleComplete: (repo, item) => toggleItem(repo, itemFor(repo, item.record)),
});

/* ------------------------------- manifest ------------------------------ */

/** By record, from anywhere (Dashboard, search): one of a task's reminders opens the task. */
function Editor({ record, close }) {
  const repo = useRepo();
  return <TodoForm item={itemFor(repo, record)} onClose={close} />;
}
export const renderEditor = (record, close) => <Editor record={record} close={close} />;

/** workers/send-reminders pushes the same one, with this tag. */
const sentToo = (r) => ({ tag: `${REMINDER}-${r.id}`, remind: { id: r.id, due: r.dueAt }, sent: true });

export default {
  id: 'todo',
  title: 'To do',
  icon: CheckSquare,
  accent: 'var(--accent-reminders)',
  tier: 'integrated',
  routes: [
    { path: '/todo', element: <TodoScreen /> },
    { path: '/reminders', element: <Moved /> },
    { path: '/tasks', element: <Moved /> },
  ],

  renderRef: (record) => <span className="ref-chip">{record.title}</span>,

  search: ({ repo }, q) => allItems(repo)
    .filter((i) => [i.title, i.notes, ...i.tags, ...i.steps.map((s) => s.text)].some((x) => (x || '').toLowerCase().includes(q)))
    .map((i) => ({ id: i.id, title: i.title, sub: i.done ? 'To do · done' : 'To do', to: `/todo?open=${i.id}` })),

  quickActions: [{ id: 'new-todo', label: 'New to-do', icon: CheckSquare, to: '/todo' }],

  /** Feed the in-app notification centre. Core has no idea what a reminder
   *  is — this is the module telling it what matters. */
  raiseEvents: ({ repo }) => {
    const now = new Date().toISOString();
    const reminders = repo.query({ type: REMINDER, done: false });
    const told = (r) => ({
      title: r.data?.alarm ? 'Alarm' : 'Reminder due', body: r.title, url: `/todo?${r.data?.alarm ? 'alarm' : 'due'}=${r.id}`,
      kind: 'reminder', alarm: !!r.data?.alarm, ...sentToo(r),
    });
    return [
      // one event per reminder per due date, so re-opening the app is quiet
      ...reminders.filter((r) => r.dueAt && r.dueAt <= now).map((r) => ({ ...told(r), dedupeKey: `reminder:${r.id}:${r.dueAt}` })),
      // A snoozed one notifies again when its snooze ends.
      ...reminders.filter((r) => snoozedTo(r) && snoozedTo(r) <= now && (!r.data.alarm || alarmRinging(r)))
        .map((r) => ({ ...told(r), dedupeKey: `alarm:${r.id}:${r.data.alarmSnoozeUntil}` })),
      ...lateToTell(repo.query({ type: TASK, done: false }), repo.query({ type: REMINDER })).map((t) => ({
        title: 'Past its due day', body: t.title, url: `/todo?open=${t.id}`, kind: 'task-late', dedupeKey: `task-late:${t.id}:${t.dueAt}`,
      })),
    ];
  },

  /** What rings right now (core's AlarmHost shows it full-screen). */
  alarms: ({ repo, now }) => repo.query({ type: REMINDER, done: false })
    .filter((r) => alarmRinging(r, now))
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt))
    .map((r) => ({
      key: `${r.id}:${r.dueAt}:${r.data.alarmSnoozeUntil || ''}`,
      id: r.id,
      title: r.title,
      when: r.data.alarmSnoozeUntil && r.data.alarmSnoozeUntil > r.dueAt ? r.data.alarmSnoozeUntil : r.dueAt,
      stop: () => repo.update(r.id, { data: stoppedData(r) }),
      snooze: (min) => repo.update(r.id, { data: snoozedData(r, min) }),
      // Once done it no longer rings; one that repeats has a new date, which rings again.
      done: () => toggleItem(repo, itemFor(repo, r)),
    })),

  notifications: [
    { id: 'reminders.due', label: 'Due reminders', hint: 'When a reminder becomes due.', default: true },
    { id: 'reminders.overdue', label: 'Overdue nudges', hint: 'A daily nudge while something stays overdue.', default: false },
    { id: 'tasks.late', label: 'Past the due day', hint: 'When something passes its due day undone.', default: true },
  ],
};
