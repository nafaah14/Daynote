import { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  CheckSquare, Trash2, X, Flag, ListTodo, BellRing, Star, CalendarDays, Clock3, AlertCircle, Inbox, CheckCircle2,
  SlidersHorizontal,
} from 'lucide-react';
import { useRepo } from '../../core/db/repo';
import {
  Card, EmptyState, Button, Sheet, Field, Input, OneLine, Select, Textarea, Chip, Checkbox,
} from '../../core/ui/components';
import { dueLabel } from '../../core/dates';
import { Tiles, Showing, ChipFilter, Section, Cards, ItemCard, AddBar } from '../../core/ui/kit';
import { WhenTray } from '../../core/ui/when';
import { NO_WHEN, whenIso, withTime } from '../../core/quickwhen';
import { registerProvider, isOnAgendaDay } from '../../core/dashboardRegistry';
import {
  TYPE, PRIORITIES, dayIso, ymdOf, addDays, isLate, parseQuick, priorityOf, stepsOf, groupTasks, tagsOf,
  REMINDER_TYPE, lateToTell, remindersOf, nextReminders, setTaskDone, deleteTask, syncReminders,
} from './lib/tasks';
import './tasks.css';

const newStepId = () => Math.random().toString(36).slice(2, 10);
const toggleDone = (repo, t) => setTaskDone(repo, t, !t.doneAt);

const atTime = (ymd, hm) => new Date(`${ymd}T${hm}`).toISOString();
const inputTime = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/** Remind-me presets, given the task's due day (if any). */
function alarmPicks(due) {
  const soon = new Date(Date.now() + 60 * 60 * 1000);
  return [
    { label: 'In 1 hour', at: soon.toISOString() },
    { label: 'This evening', at: atTime(addDays(0), '18:00') },
    { label: 'Tomorrow 9am', at: atTime(addDays(1), '09:00') },
    ...(due ? [
      { label: 'Day before', at: atTime(addDays(-1, new Date(`${due}T00:00`)), '09:00') },
      { label: 'Due day 8am', at: atTime(due, '08:00') },
    ] : []),
  ].filter((p) => p.at > new Date().toISOString());
}

/** The task's reminders: presets, any date/time, and the ones already set. */
function RemindMe({ alarms, setAlarms, due }) {
  const [day, setDay] = useState(due || addDays(0));
  const [time, setTime] = useState(inputTime(new Date(Date.now() + 60 * 60 * 1000)).slice(0, 3) + '00');
  const add = (at) => {
    if (!at || alarms.some((a) => a.at === at)) return;
    setAlarms([...alarms, { at }].sort((a, b) => a.at.localeCompare(b.at)));
  };
  return (
    <Field label="Remind me" hint="Sent like any reminder, and listed in Reminders too.">
      {alarms.length > 0 && (
        <div className="tk-steps">
          {alarms.map((a, i) => (
            <div key={a.id || a.at} className={`tk-step ${a.done ? 'is-done' : ''}`}>
              <BellRing size={14} className="tk-bell" />
              <span className="mono">{dueLabel(a.at)}</span>
              <button type="button" className="icon-btn" aria-label="Remove reminder" title="Remove"
                onClick={() => setAlarms(alarms.filter((_, j) => j !== i))}>
                <X size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="quick-picks">
        {alarmPicks(due).map((p) => <Chip key={p.label} onClick={() => add(p.at)}>{p.label}</Chip>)}
      </div>
      <div className="tk-step-add">
        <Input type="date" value={day} onChange={(e) => setDay(e.target.value)} aria-label="Reminder date" />
        <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} aria-label="Reminder time" />
        <Button size="sm" onClick={() => day && time && add(atTime(day, time))} disabled={!day || !time}>Add</Button>
      </div>
    </Field>
  );
}

const DATE_PICKS = [
  { label: 'Today', days: 0 },
  { label: 'Tomorrow', days: 1 },
  { label: 'Next week', days: 7 },
];

/* --------------------------------- edit -------------------------------- */

function TaskSheet({ existing, tags, onClose, initialTitle, initialAlarm }) {
  const repo = useRepo();
  const [title, setTitle] = useState(existing?.title || initialTitle || '');
  const [due, setDue] = useState(ymdOf(existing?.dueAt));
  const [priority, setPriority] = useState(existing ? priorityOf(existing) : 'normal');
  const [tag, setTag] = useState(existing?.tags?.[0] || '');
  const [notes, setNotes] = useState(existing?.notes || '');
  const [steps, setSteps] = useState(existing ? stepsOf(existing) : []);
  const [step, setStep] = useState('');
  const [alarms, setAlarms] = useState(() => (existing ? remindersOf(repo, existing.id) : initialAlarm ? [{ dueAt: initialAlarm }] : [])
    .map((r) => ({ id: r.id, at: r.dueAt, done: !!r.doneAt })).filter((a) => a.at)
    .sort((a, b) => a.at.localeCompare(b.at)));

  const addStep = () => {
    const s = step.trim();
    if (!s) return;
    setSteps([...steps, { id: newStepId(), text: s, done: false }]);
    setStep('');
  };

  const save = () => {
    if (!title.trim()) return;
    const fields = {
      title: title.trim(), dueAt: dayIso(due), notes, tags: tag.trim() ? [tag.trim()] : [],
      data: { ...existing?.data, priority, steps },
    };
    const id = existing ? (repo.update(existing.id, fields), existing.id) : repo.create(TYPE, fields).id;
    syncReminders(repo, id, fields.title, alarms);
    onClose();
  };

  const remove = () => {
    deleteTask(repo, existing);
    onClose();
  };

  return (
    <Sheet
      open onClose={onClose} title={existing ? 'Edit task' : 'New task'}
      footer={
        <>
          {existing && (
            <button className="icon-btn danger" aria-label="Delete task" title="Delete (it goes to Trash)" onClick={remove}>
              <Trash2 size={16} />
            </button>
          )}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={!title.trim()}>{existing ? 'Save' : 'Add task'}</Button>
        </>
      }
    >
      <Field label="Task">
        <OneLine value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Renew passport" autoFocus={!existing}
          onEnter={save} />
      </Field>
      <Field label="Due">
        <div className="quick-picks">
          {DATE_PICKS.map((p) => {
            const v = addDays(p.days);
            return <Chip key={p.label} tone={due === v ? 'in' : 'neutral'} onClick={() => setDue(due === v ? '' : v)}>{p.label}</Chip>;
          })}
          {due && <Chip onClick={() => setDue('')}>No date</Chip>}
        </div>
        <Input type="date" value={due} onChange={(e) => setDue(e.target.value)} aria-label="Due date" />
      </Field>
      <div className="tk-pair">
        <Field label="Priority">
          <Select value={priority} onChange={(e) => setPriority(e.target.value)}>
            {PRIORITIES.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
          </Select>
        </Field>
        <Field label="Tag">
          <Input value={tag} onChange={(e) => setTag(e.target.value)} placeholder="Home, car…" list="tk-tags" />
          <datalist id="tk-tags">{tags.map((t) => <option key={t} value={t} />)}</datalist>
        </Field>
      </div>
      <Field label="Steps">
        {steps.length > 0 && (
          <div className="tk-steps">
            {steps.map((s, i) => (
              <div key={s.id} className={`tk-step ${s.done ? 'is-done' : ''}`}>
                <Checkbox checked={s.done} label={s.text}
                  onChange={(v) => setSteps(steps.map((x, j) => (j === i ? { ...x, done: v } : x)))} />
                <span>{s.text}</span>
                <button type="button" className="icon-btn" aria-label={`Remove ${s.text}`} title="Remove"
                  onClick={() => setSteps(steps.filter((_, j) => j !== i))}>
                  <X size={14} />
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="tk-step-add">
          <Input value={step} onChange={(e) => setStep(e.target.value)} placeholder="Add a step"
            onKeyDown={(e) => e.key === 'Enter' && addStep()} />
          <Button size="sm" onClick={addStep} disabled={!step.trim()}>Add</Button>
        </div>
      </Field>
      <RemindMe alarms={alarms} setAlarms={setAlarms} due={due} />
      <Field label="Notes">
        <Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
    </Sheet>
  );
}

/* -------------------------------- screen ------------------------------- */

function TaskCard({ task, remindAt, onOpen }) {
  const repo = useRepo();
  const steps = stepsOf(task);
  const tag = task.tags?.[0];
  const p = priorityOf(task);
  const late = !task.doneAt && isLate(task);
  const pinned = task.home === 'pinned';
  return (
    <ItemCard
      tick={{ done: !!task.doneAt, onToggle: () => toggleDone(repo, task), color: 'var(--accent-tasks)' }}
      done={!!task.doneAt}
      late={late}
      onOpen={onOpen}
      title={
        <span className="tk-title">
          {p === 'high' && !task.doneAt && <Flag size={13} className="tk-flag" aria-label="High priority" />}
          {task.title}
        </span>
      }
      meta={(task.dueAt || tag || steps.length > 0 || remindAt || p === 'low') && (
        <>
          {task.dueAt && <span className={late ? 'kit-when is-late' : 'kit-when'}>{dueLabel(task.dueAt)}</span>}
          {remindAt && !task.doneAt && <span className="kit-tag"><BellRing size={12} /> {dueLabel(remindAt)}</span>}
          {steps.length > 0 && <span className="kit-tag"><ListTodo size={12} /> {steps.filter((s) => s.done).length}/{steps.length}</span>}
          {tag && <span className="kit-hash">#{tag}</span>}
          {p === 'low' && <span className="tk-low">low</span>}
        </>
      )}
      actions={
        <button type="button" className={`kit-act ${pinned ? 'is-on' : ''}`}
          aria-label={pinned ? 'Unpin' : 'Pin to Dashboard'} title={pinned ? 'Pinned to Dashboard' : 'Pin to Dashboard'}
          onClick={() => repo.update(task.id, { home: pinned ? 'auto' : 'pinned' })}>
          <Star size={17} fill={pinned ? 'currentColor' : 'none'} />
        </button>
      }
    />
  );
}

const TILES = [
  { id: 'today', label: 'Today', icon: CalendarDays, color: 'var(--accent-lists)' },
  { id: 'soon', label: 'Upcoming', icon: Clock3, color: 'var(--accent-stock)' },
  { id: 'late', label: 'Late', icon: AlertCircle, color: 'var(--out)' },
  { id: 'someday', label: 'Anytime', icon: Inbox, color: 'var(--accent-converter)' },
  { id: 'high', label: 'Important', icon: Flag, color: 'var(--gold)' },
  { id: 'done', label: 'Done', icon: CheckCircle2, color: 'var(--muted)' },
];

export function TasksScreen() {
  const repo = useRepo();
  const [text, setText] = useState('');
  const [when, setWhen] = useState(NO_WHEN); // Remind me, in the add bar
  const [editing, setEditing] = useState(undefined); // undefined closed, null new, record
  const [tag, setTag] = useState(null);
  const [showDone, setShowDone] = useState(false);

  const all = repo.query({ type: TYPE });
  const remindAt = nextReminders(repo.query({ type: REMINDER_TYPE }));
  const tags = tagsOf(all);

  // /tasks?task=<id> opens that task — Reminders and the brief link here. ?show= picks a tile.
  const [params, setParams] = useSearchParams();
  const wanted = params.get('task');
  useEffect(() => {
    if (!wanted) return;
    const t = repo.get(wanted);
    if (t && !t.deletedAt) setEditing(t);
    setParams({}, { replace: true });
  }, [wanted, repo, setParams]);
  const filter = params.get('show');
  const setFilter = (id) => {
    const next = new URLSearchParams(params);
    if (!id) next.delete('show'); else next.set('show', id);
    setParams(next, { replace: true });
  };

  const shown = tag ? all.filter((t) => (t.tags || []).includes(tag)) : all;
  const g = groupTasks(shown);
  const lists = { ...g, high: shown.filter((t) => !t.doneAt && priorityOf(t) === 'high') };

  const quickAdd = () => {
    const q = parseQuick(text);
    if (!q.title) { setEditing(null); return; }
    const task = repo.create(TYPE, {
      title: q.title, dueAt: dayIso(q.due), tags: q.tag ? [q.tag] : tag ? [tag] : [], data: { priority: q.priority, steps: [] },
    });
    if (when.day) syncReminders(repo, task.id, q.title, [{ at: whenIso(when) }]);
    setText('');
    setWhen(NO_WHEN);
  };

  const clearDone = () => g.done.forEach((t) => deleteTask(repo, t));

  const cards = (list) => (
    <Cards>{list.map((t) => <TaskCard key={t.id} task={t} remindAt={remindAt.get(t.id)} onOpen={() => setEditing(t)} />)}</Cards>
  );
  const group = (label, list, tone) => list.length > 0 && (
    <Section key={label} label={label} count={list.length} tone={tone}>{cards(list)}</Section>
  );

  const openCount = shown.length - g.done.length;
  let body;
  if (filter && lists[filter]) {
    const rows = filter === 'done' ? g.done.slice(0, 100) : lists[filter];
    body = rows.length === 0 ? (
      <div className="kit-empty">Nothing here.</div>
    ) : (
      <>
        {filter === 'done' && (
          <div className="tk-done-tools"><Button size="sm" variant="quiet" onClick={clearDone}>Clear done tasks</Button></div>
        )}
        {cards(rows)}
      </>
    );
  } else if (openCount === 0 && g.done.length === 0) {
    body = (
      <Card className="tk-empty">
        <EmptyState icon={ListTodo} title="No tasks yet"
          body="Type one below and press Enter. Add #tag, ! for high priority, or end with today / tomorrow." />
      </Card>
    );
  } else {
    body = (
      <>
        {openCount === 0 && <div className="kit-empty">All clear.</div>}
        {group('Late', g.late, 'is-late')}
        {group('Today', g.today)}
        {group('Coming up', g.soon)}
        {group('Anytime', g.someday)}
        {g.done.length > 0 && (
          <Section label="Done" count={g.done.length} folded={!showDone} onToggle={() => setShowDone((v) => !v)}>
            {cards(g.done.slice(0, 50))}
          </Section>
        )}
      </>
    );
  }

  return (
    <div className="page kit-page">
      <div className="page-head">
        <h1 className="page-title serif">Tasks</h1>
      </div>

      <Tiles tiles={TILES.map((t) => ({ ...t, count: t.id === 'done' ? g.done.length : lists[t.id].length }))}
        value={filter} onChange={setFilter} />
      {filter && <Showing label={TILES.find((t) => t.id === filter)?.label.toLowerCase()} onClear={() => setFilter(null)} />}
      <ChipFilter items={tags} value={tag} onChange={setTag} format={(t) => `#${t}`} />

      {body}

      <AddBar value={text} onChange={setText} onSubmit={quickAdd} placeholder="Add a task — #tag  !  tomorrow"
        onMore={() => setEditing(null)} moreIcon={SlidersHorizontal} moreLabel="Add with details"
        accent="var(--accent-tasks)" trayOpen={!!when.day}
        tray={<WhenTray when={when} setWhen={(w) => setWhen(withTime(w))} onMore={() => setEditing(null)} />} />

      {editing !== undefined && (
        <TaskSheet existing={editing || undefined} tags={tags} initialTitle={editing ? undefined : parseQuick(text).title}
          initialAlarm={editing ? undefined : whenIso(when)}
          onClose={() => { setEditing(undefined); if (editing === null) { setText(''); setWhen(NO_WHEN); } }} />
      )}
    </div>
  );
}

/* ------------------------------ dashboard ------------------------------- */

const toDashboardItem = (t) => ({
  id: t.id, title: t.title, type: 'tasks',
  dueDate: t.dueAt, pinned: t.home === 'pinned',
  completed: !!t.doneAt, completedAt: t.doneAt,
  record: t,
});

registerProvider({
  id: 'tasks',
  getItemsForDate: (date, repo) => repo.query({ type: TYPE })
    .filter((t) => isOnAgendaDay(t.dueAt, !!t.doneAt, date))
    .map(toDashboardItem),
  getPinnedItems: (repo) => repo.query({ type: TYPE }).filter((t) => t.home === 'pinned').map(toDashboardItem),
  togglePin: (repo, item) => repo.update(item.id, { home: item.pinned ? 'auto' : 'pinned' }),
  toggleComplete: (repo, item) => toggleDone(repo, item.record),
});

/* ------------------------------- manifest ------------------------------ */

function TaskEditor({ record, close }) {
  const repo = useRepo();
  return <TaskSheet existing={record || undefined} tags={tagsOf(repo.query({ type: TYPE }))} onClose={close} />;
}

export const renderEditor = (record, close) => <TaskEditor record={record} close={close} />;

export default {
  id: 'tasks',
  title: 'Tasks',
  icon: CheckSquare,
  accent: 'var(--accent-tasks)',
  tier: 'integrated',
  routes: [{ path: '/tasks', element: <TasksScreen /> }],

  renderRef: (record) => <span className="ref-chip">{record.title}</span>,

  search: ({ repo }, q) => repo.query({ type: TYPE })
    .filter((t) => t.title.toLowerCase().includes(q) || (t.notes || '').toLowerCase().includes(q)
      || (t.tags || []).some((x) => x.toLowerCase().includes(q)))
    .map((t) => ({ id: t.id, title: t.title, sub: t.doneAt ? 'Task · done' : 'Task', to: '/tasks' })),

  quickActions: [{ id: 'new-task', label: 'New task', icon: CheckSquare, to: '/tasks' }],

  raiseEvents: ({ repo }) => lateToTell(repo.query({ type: TYPE, done: false }), repo.query({ type: REMINDER_TYPE }))
    .map((t) => ({
      title: 'Task overdue',
      body: t.title,
      url: '/tasks',
      kind: 'task-late',
      dedupeKey: `task-late:${t.id}:${t.dueAt}`,
    })),

  notifications: [
    { id: 'tasks.late', label: 'Overdue tasks', hint: 'When a task passes its due day undone.', default: true },
  ],
};
