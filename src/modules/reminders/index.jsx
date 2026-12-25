import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  BellRing, Repeat, Eraser, CheckSquare, AlarmClock, X, Star, CalendarDays, Clock3, AlertCircle, Inbox,
  CheckCircle2, CalendarClock,
} from 'lucide-react';
import { useRepo } from '../../core/db/repo';
import {
  Card, EmptyState, Button, Sheet, Field, Input, Select, Chip, OptionRow, Toggle,
} from '../../core/ui/components';
import { dueLabel, isOverdue } from '../../core/dates';
import { PinMenu } from '../../core/ui/extras';
import { Tiles, Showing, Section, Cards, ItemCard, AddBar } from '../../core/ui/kit';
import { registerProvider, isOnAgendaDay } from '../../core/dashboardRegistry';
import './reminders.css';
import { FREQ_OPTIONS, describeRule } from './recurrence';
import { donePatch, snoozedTo } from './act';
import { NO_WHEN, whenIso, ymd } from './quickwhen';
import { DueSheet, WhenTray } from './When';
import { alarmRinging, clockIntent, snoozedData, stoppedData } from './alarm';

const isAndroid = () => typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);

export const TYPE = 'reminders.task';

/* A reminder can belong to a task (Tasks module) through `links`; only the
   type string is shared, never code. */
const TASK_TYPE = 'tasks.task';
const taskOf = (repo, rec) => {
  const l = (rec?.links || []).find((x) => x.rel === 'task');
  const t = l && repo.get(l.id);
  return t && !t.deletedAt ? t : null;
};

/* ------------------------------ quick picks ----------------------------- */

const toDateInput = ymd; // matches the <input type="date"> value format

/** The next occurrence of a weekday strictly after today — so "Friday" on a
 *  Friday means next week's, not today's (which "Today" already covers). */
function nextWeekday(targetDow) {
  const d = new Date();
  const diff = (targetDow - d.getDay() + 7) % 7 || 7;
  d.setDate(d.getDate() + diff);
  return d;
}

const DATE_PICKS = [
  { label: 'Today', value: () => toDateInput(new Date()) },
  { label: 'Tomorrow', value: () => { const d = new Date(); d.setDate(d.getDate() + 1); return toDateInput(d); } },
  { label: 'Friday', value: () => toDateInput(nextWeekday(5)) },
  { label: 'Sunday', value: () => toDateInput(nextWeekday(0)) },
];

const TIME_PICKS = [
  { label: '8am', value: '08:00' },
  { label: '12pm', value: '12:00' },
  { label: '3pm', value: '15:00' },
  { label: '8pm', value: '20:00' },
];

/** A row of Chip buttons that set a field to a preset value — the field
 *  itself (the <Input> passed as children) stays right below for anyone who
 *  wants a date/time the presets don't cover. */
function QuickPicks({ picks, value, onPick }) {
  return (
    <div className="quick-picks">
      {picks.map((p) => {
        const v = typeof p.value === 'function' ? p.value() : p.value;
        return (
          <Chip key={p.label} tone={value === v ? 'in' : 'neutral'} onClick={() => onPick(v)}>
            {p.label}
          </Chip>
        );
      })}
    </div>
  );
}

/* --------------------------------- edit -------------------------------- */

export function ReminderSheet({ open, onClose, existing, initialTitle, initialWhen }) {
  const repo = useRepo();
  const [title, setTitle] = useState(existing?.title || initialTitle || '');
  const [dueDate, setDueDate] = useState(() => {
    if (!existing?.dueAt) return initialWhen?.day || '';
    return new Date(existing.dueAt).toLocaleDateString('en-CA'); // YYYY-MM-DD
  });
  const [dueTime, setDueTime] = useState(() => {
    if (!existing?.dueAt) return initialWhen?.time || '';
    const d = new Date(existing.dueAt);
    return d.getHours() || d.getMinutes()
      ? `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`
      : '';
  });
  const [freq, setFreq] = useState(existing?.data?.rule?.freq || '');
  const [interval, setInterval] = useState(existing?.data?.rule?.interval || 1);
  const [home, setHome] = useState(existing?.home || 'auto');
  const nav = useNavigate();
  const task = taskOf(repo, existing);
  const [asTask, setAsTask] = useState(false);
  const [alarm, setAlarm] = useState(!!existing?.data?.alarm);

  /** Show the weekday name next to the date picker so you know which day
   *  you've picked without counting in your head. */
  const dayName = (() => {
    if (!dueDate) return null;
    try {
      return new Date(dueDate + 'T12:00').toLocaleDateString([], { weekday: 'long' });
    } catch { return null; }
  })();

  const save = () => {
    if (!title.trim()) return;
    const rule = freq ? { freq, interval: Number(interval) || 1 } : null;
    let dueAt = null;
    if (dueDate) {
      const dt = dueTime ? new Date(`${dueDate}T${dueTime}`) : new Date(`${dueDate}T00:00`);
      if (!isNaN(dt)) dueAt = dt.toISOString();
    }
    const data = { rule, alarm: alarm && !!dueTime };
    // Same date and time: keep what was already sent / stopped / snoozed, so
    // fixing the title doesn't push or ring it again.
    if (existing && existing.dueAt === dueAt) {
      for (const k of ['pushedAt', 'alarmStopped', 'alarmSnoozeUntil', 'alarmSnoozePushed', 'lastDoneAt']) {
        if (existing.data?.[k] != null) data[k] = existing.data[k];
      }
    }
    const patch = { title: title.trim(), dueAt, home, data };
    if (asTask && !task) {
      const t = repo.create(TASK_TYPE, {
        title: title.trim(), dueAt: dueDate ? new Date(`${dueDate}T00:00`).toISOString() : null,
        data: { priority: 'normal', steps: [] },
      });
      patch.links = [...(existing?.links || []), { rel: 'task', id: t.id }];
    }
    if (existing) repo.update(existing.id, patch);
    else repo.create(TYPE, patch);
    onClose();
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={existing ? 'Edit reminder' : 'New reminder'}
      headerActions={<PinMenu value={home} onChange={setHome} autoLabel="due or overdue" />}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={!title.trim()}>
            {existing ? 'Save changes' : 'Add reminder'}
          </Button>
        </>
      }
    >
      <Field label="What">
        <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Renew vehicle registration" autoFocus />
      </Field>
      <Field label="Date" hint={dayName ? `That's a ${dayName}.` : 'Leave empty to keep it undated.'}>
        <QuickPicks picks={DATE_PICKS} value={dueDate} onPick={setDueDate} />
        <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
      </Field>
      {dueDate && (
        <Field label="Time" hint="Optional — leave blank for an all-day reminder.">
          <QuickPicks picks={TIME_PICKS} value={dueTime} onPick={setDueTime} />
          <Input type="time" value={dueTime} onChange={(e) => setDueTime(e.target.value)} />
        </Field>
      )}
      {dueDate && dueTime && (
        <>
          <OptionRow
            icon={AlarmClock}
            title="Ring as an alarm"
            hint="Rings loudly with Daybook open, until you stop or snooze it. With Daybook closed, the notification stays on screen until you act on it."
            control={<Toggle checked={alarm} onChange={setAlarm} label="Ring as an alarm" />}
          />
          {isAndroid() && (
            <a className="rem-clock" href={clockIntent({
              hour: Number(dueTime.slice(0, 2)),
              minute: Number(dueTime.slice(3, 5)),
              message: title.trim(),
              fallback: `${window.location.origin}/reminders?clock=0`,
            })}>
              <AlarmClock size={14} /> Also set it in the phone's Clock app
            </a>
          )}
        </>
      )}
      <Field label="Repeats">
        <Select value={freq} onChange={(e) => setFreq(e.target.value)}>
          {FREQ_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Select>
      </Field>
      {freq && (
        <Field label="Every" hint={describeRule({ freq, interval })}>
          <Input type="number" min="1" value={interval} onChange={(e) => setInterval(e.target.value)} />
        </Field>
      )}
      {task ? (
        <div className="rem-task">
          <CheckSquare size={15} />
          <span>Part of the task <strong>{task.title}</strong>{task.doneAt ? ' (done)' : ''}</span>
          <Button size="sm" onClick={() => { onClose(); nav(`/tasks?task=${task.id}`); }}>Open task</Button>
        </div>
      ) : (
        <OptionRow
          title="Also add to Tasks"
          hint="Makes a task for it, with this reminder attached."
          control={<Toggle checked={asTask} onChange={setAsTask} label="Also add to Tasks" />}
        />
      )}
      {existing && (
        <Button variant="danger" size="sm" onClick={() => { repo.softDelete(existing.id); onClose(); }}>
          Delete reminder
        </Button>
      )}
    </Sheet>
  );
}

/** The editor as the registry wants it: (record|null, close) => node. */
export const renderEditor = (record, close) => (
  <ReminderSheet open onClose={close} existing={record || undefined} />
);

/* -------------------------------- actions ------------------------------ */

/** Completing a repeating reminder rolls it forward instead of closing it. */
export function completeReminder(repo, rec) {
  const repeats = rec.data?.rule?.freq && rec.dueAt;
  repo.update(rec.id, rec.doneAt && !repeats ? { doneAt: null } : donePatch(rec));
}


/* -------------------------------- screen ------------------------------- */

/**
 * The Reminders screen (v1.2, core/ui/kit): tiles with counts (Today, Scheduled, Overdue,
 * Anytime, Pinned, Completed) that double as filters, reminders as cards with a round tick,
 * upcoming ones grouped by day, and the add bar — type and press Enter for a quick one, or
 * the calendar button for the full form.
 */
const dayKey = (iso) => new Date(iso).toLocaleDateString('en-CA');
const todayKey = () => new Date().toLocaleDateString('en-CA');
const tomorrowKey = () => { const d = new Date(); d.setDate(d.getDate() + 1); return d.toLocaleDateString('en-CA'); };

export function dayHeading(key) {
  if (key === todayKey()) return 'Today';
  if (key === tomorrowKey()) return 'Tomorrow';
  const d = new Date(`${key}T12:00`);
  const days = Math.round((d - new Date()) / 864e5);
  return d.toLocaleDateString([], days < 7
    ? { weekday: 'long', day: 'numeric', month: 'short' }
    : { weekday: 'short', day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}

const timeOf = (iso) => {
  const d = new Date(iso);
  return d.getHours() || d.getMinutes() ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : null;
};

export function ReminderCard({ rec, onEdit, showDay = true }) {
  const repo = useRepo();
  const rule = describeRule(rec.data?.rule);
  const overdue = isOverdue(rec.dueAt) && !rec.doneAt;
  const task = taskOf(repo, rec);
  const when = rec.dueAt ? (showDay ? dueLabel(rec.dueAt) : timeOf(rec.dueAt)) : null;
  const pinned = rec.home === 'pinned';
  const until = !rec.doneAt && snoozedTo(rec);
  const snoozed = until && !isOverdue(until) ? until : null;

  return (
    <ItemCard
      tick={{ done: !!rec.doneAt, onToggle: () => completeReminder(repo, rec), color: 'var(--accent-reminders)' }}
      done={!!rec.doneAt}
      late={overdue}
      title={rec.title}
      onOpen={onEdit}
      meta={(when || rule || snoozed || rec.data?.alarm || task) && (
        <>
          {when && <span className={overdue ? 'kit-when is-late' : 'kit-when'}>{when}</span>}
          {snoozed && <span className="kit-tag"><Clock3 size={12} /> Again {dueLabel(snoozed)}</span>}
          {rec.data?.alarm && <span className="kit-tag"><AlarmClock size={12} /> Alarm</span>}
          {rule && <span className="kit-tag"><Repeat size={12} /> {rule}</span>}
          {task && <span className="kit-tag"><CheckSquare size={12} /> {task.title === rec.title ? 'Task' : task.title}</span>}
        </>
      )}
      actions={
        <button type="button" className={`kit-act ${pinned ? 'is-on' : ''}`}
          aria-label={pinned ? 'Unpin' : 'Pin to Dashboard'} title={pinned ? 'Pinned to Dashboard' : 'Pin to Dashboard'}
          onClick={() => repo.update(rec.id, { home: pinned ? 'auto' : 'pinned' })}>
          <Star size={17} fill={pinned ? 'currentColor' : 'none'} />
        </button>
      }
    />
  );
}

const TILES = [
  { id: 'today', label: 'Today', icon: CalendarDays, color: 'var(--accent-lists)' },
  { id: 'scheduled', label: 'Scheduled', icon: Clock3, color: 'var(--accent-stock)' },
  { id: 'overdue', label: 'Overdue', icon: AlertCircle, color: 'var(--out)' },
  { id: 'anytime', label: 'Anytime', icon: Inbox, color: 'var(--accent-converter)' },
  { id: 'pinned', label: 'Pinned', icon: Star, color: 'var(--gold)' },
  { id: 'done', label: 'Completed', icon: CheckCircle2, color: 'var(--muted)' },
];

export function RemindersScreen() {
  const repo = useRepo();
  const [editing, setEditing] = useState(undefined);
  const [draft, setDraft] = useState('');
  const [when, setWhen] = useState(NO_WHEN);
  const [params, setParams] = useSearchParams();
  // ?due=<id> (its notification, or the bell) opens it, and leaves the address at once: closing the
  // sheet steps Back, and an address still naming it would open it again.
  const [acting, setActing] = useState('');
  useEffect(() => {
    const id = params.get('due');
    if (!id) return;
    const next = new URLSearchParams(params);
    next.delete('due');
    setParams(next, { replace: true });
    setActing(id);
  }, [params, setParams]);
  // Not here yet right after opening? It shows once the record arrives.
  const told = acting ? repo.get(acting) : null;
  const due = told && told.dueAt && !told.doneAt && !told.deletedAt ? told : null;
  const [showDone, setShowDone] = useState(false);
  const filter = params.get('show');
  const setFilter = (id) => {
    const next = new URLSearchParams(params);
    if (!id) next.delete('show'); else next.set('show', id);
    setParams(next, { replace: true });
  };

  const all = repo.query({ type: TYPE });
  const open = all.filter((r) => !r.doneAt);
  const tk = todayKey();
  const lists = {
    overdue: open.filter((r) => r.dueAt && isOverdue(r.dueAt)).sort((a, b) => a.dueAt.localeCompare(b.dueAt)),
    today: open.filter((r) => r.dueAt && dayKey(r.dueAt) === tk),
    scheduled: open.filter((r) => r.dueAt && !isOverdue(r.dueAt)).sort((a, b) => a.dueAt.localeCompare(b.dueAt)),
    anytime: open.filter((r) => !r.dueAt),
    pinned: open.filter((r) => r.home === 'pinned'),
    done: all.filter((r) => r.doneAt).sort((a, b) => b.doneAt.localeCompare(a.doneAt)),
  };
  const recentDone = lists.done.slice(0, 15);
  const clearDone = () => recentDone.forEach((r) => repo.softDelete(r.id));

  const cards = (rows, showDay = true) => (
    <Cards>{rows.map((r) => <ReminderCard key={r.id} rec={r} showDay={showDay} onEdit={() => setEditing(r)} />)}</Cards>
  );
  const section = (label, rows, opts = {}) => rows.length > 0 && (
    <Section key={label} label={label} count={rows.length} tone={opts.tone}>{cards(rows, opts.showDay)}</Section>
  );
  const byDay = (rows) => {
    const groups = new Map();
    rows.forEach((r) => {
      const k = dayKey(r.dueAt);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(r);
    });
    return [...groups.entries()].map(([k, rs]) => section(dayHeading(k), rs, { showDay: false }));
  };

  const quickAdd = () => {
    const t = draft.trim();
    if (!t) { setEditing(null); return; }
    repo.create(TYPE, { title: t, dueAt: whenIso(when), home: 'auto', data: { rule: null, alarm: false } });
    setDraft('');
    setWhen(NO_WHEN);
  };

  let body;
  if (filter && lists[filter]) {
    const tile = TILES.find((t) => t.id === filter);
    const rows = lists[filter];
    body = rows.length === 0 ? (
      <div className="kit-empty">Nothing in {tile.label.toLowerCase()}.</div>
    ) : filter === 'scheduled' ? byDay(rows) : (
      <>
        {filter === 'done' && (
          <div className="rem-done-tools">
            <Button size="sm" variant="quiet" onClick={clearDone}><Eraser size={13} /> Clear the latest 15</Button>
          </div>
        )}
        {cards(rows)}
      </>
    );
  } else if (open.length === 0 && lists.done.length === 0) {
    body = (
      <Card>
        <EmptyState icon={BellRing} title="Nothing to remember"
          body="Type below to add something you don't want to carry in your head." />
      </Card>
    );
  } else {
    body = (
      <>
        {section('Overdue', lists.overdue, { tone: 'is-late' })}
        {byDay(lists.scheduled)}
        {section('Anytime', lists.anytime)}
        {recentDone.length > 0 && (
          <Section label="Completed" count={lists.done.length} folded={!showDone} onToggle={() => setShowDone((v) => !v)}>
            {cards(recentDone)}
          </Section>
        )}
      </>
    );
  }

  return (
    <div className="page kit-page">
      <div className="page-head">
        <h1 className="page-title serif">Reminders</h1>
      </div>

      {params.get('clock') === '0' && (
        <div className="rem-notice" role="status">
          <span>The phone didn't let Daybook open the Clock app — set that alarm in Clock by hand. The reminder's own alarm still works.</span>
          <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => setParams({}, { replace: true })}><X size={16} /></button>
        </div>
      )}

      <Tiles tiles={TILES.map((t) => ({ ...t, count: lists[t.id].length }))} value={filter} onChange={setFilter} />
      {filter && <Showing label={TILES.find((t) => t.id === filter)?.label.toLowerCase()} onClear={() => setFilter(null)} />}

      {body}

      <AddBar value={draft} onChange={setDraft} onSubmit={quickAdd} placeholder="Add reminder"
        onMore={() => setEditing(null)} moreIcon={CalendarClock} moreLabel="Add with date and time"
        accent="var(--accent-reminders)" trayOpen={!!when.day}
        tray={<WhenTray when={when} setWhen={setWhen} dates={DATE_PICKS} times={TIME_PICKS} onMore={() => setEditing(null)} />} />

      {due && editing === undefined && (
        <DueSheet rec={due} task={taskOf(repo, due)} onDone={() => completeReminder(repo, due)}
          onClose={() => setActing('')} onEdit={() => { setActing(''); setEditing(due); }} />
      )}

      {editing !== undefined && (
        <ReminderSheet open onClose={() => { setEditing(undefined); if (!editing) { setDraft(''); setWhen(NO_WHEN); } }}
          existing={editing || undefined} initialTitle={editing ? undefined : draft.trim()}
          initialWhen={editing ? undefined : when} />
      )}
    </div>
  );
}

/* ------------------------------ dashboard ------------------------------- */

const toDashboardItem = (r) => ({
  id: r.id, title: r.title, type: 'reminders',
  dueDate: r.dueAt, pinned: r.home === 'pinned',
  completed: !!r.doneAt, completedAt: r.doneAt,
  record: r,
});

registerProvider({
  id: 'reminders',
  getItemsForDate: (date, repo) => repo.query({ type: TYPE })
    .filter((r) => isOnAgendaDay(r.dueAt, !!r.doneAt, date))
    .map(toDashboardItem),
  getPinnedItems: (repo) => repo.query({ type: TYPE })
    .filter((r) => r.home === 'pinned')
    .map(toDashboardItem),
  togglePin: (repo, item) => repo.update(item.id, { home: item.pinned ? 'auto' : 'pinned' }),
  // Goes through completeReminder, not a bare doneAt write — a recurring
  // reminder rolls its date forward instead of ever being marked done.
  toggleComplete: (repo, item) => completeReminder(repo, item.record),
});

/** workers/send-reminders pushes the same one, with this tag. */
const sentToo = (r) => ({ tag: `${TYPE}-${r.id}`, remind: { id: r.id, due: r.dueAt }, sent: true });

/* ------------------------------- manifest ------------------------------ */

export default {
  id: 'reminders',
  title: 'Reminders',
  icon: BellRing,
  accent: 'var(--accent-reminders)',
  tier: 'integrated',
  routes: [{ path: '/reminders', element: <RemindersScreen /> }],

  renderRef: (record) => <span className="ref-chip">{record.title}</span>,

  search: ({ repo }, q) =>
    repo.query({ type: TYPE })
      .filter((r) => r.title.toLowerCase().includes(q))
      .map((r) => ({ id: r.id, title: r.title, sub: 'Reminder', to: '/reminders' })),

  quickActions: [{ id: 'new-reminder', label: 'New reminder', icon: BellRing, to: '/reminders' }],

  // Opt-in: a module declares its own notification categories. The settings
  // page reads these — nothing central needs to know reminders exist.
  /** Feed the in-app notification centre. Core has no idea what a reminder
   *  is — this is the module telling it what matters. */
  raiseEvents: ({ repo }) => {
    const now = new Date().toISOString();
    const due = repo.query({ type: TYPE, done: false, dueBefore: now });
    const events = due.map((r) => ({
      title: r.data?.alarm ? 'Alarm' : 'Reminder due',
      body: r.title,
      url: r.data?.alarm ? `/reminders?alarm=${r.id}` : `/reminders?due=${r.id}`,
      kind: 'reminder',
      ...sentToo(r),
      alarm: !!r.data?.alarm,
      // one event per reminder per due date, so re-opening the app is quiet
      dedupeKey: `reminder:${r.id}:${r.dueAt}`,
    }));
    // A snoozed one notifies again when its snooze ends.
    repo.query({ type: TYPE, done: false })
      .filter((r) => snoozedTo(r) && snoozedTo(r) <= now && (!r.data.alarm || alarmRinging(r)))
      .forEach((r) => events.push({
        title: r.data.alarm ? 'Alarm' : 'Reminder due', body: r.title, url: `/reminders?${r.data.alarm ? 'alarm' : 'due'}=${r.id}`,
        kind: 'reminder', alarm: !!r.data.alarm, ...sentToo(r),
        dedupeKey: `alarm:${r.id}:${r.data.alarmSnoozeUntil}`,
      }));
    return events;
  },

  /** What rings right now (core's AlarmHost shows it full-screen). */
  alarms: ({ repo, now }) => repo.query({ type: TYPE, done: false })
    .filter((r) => alarmRinging(r, now))
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt))
    .map((r) => ({
      key: `${r.id}:${r.dueAt}:${r.data.alarmSnoozeUntil || ''}`,
      id: r.id,
      title: r.title,
      when: r.data.alarmSnoozeUntil && r.data.alarmSnoozeUntil > r.dueAt ? r.data.alarmSnoozeUntil : r.dueAt,
      stop: () => repo.update(r.id, { data: stoppedData(r) }),
      snooze: (min) => repo.update(r.id, { data: snoozedData(r, min) }),
      done: () => completeReminder(repo, { ...r, data: stoppedData(r) }),
    })),

  notifications: [
    { id: 'reminders.due', label: 'Due reminders', hint: 'When a reminder becomes due.', default: true },
    { id: 'reminders.overdue', label: 'Overdue nudges', hint: 'A daily nudge while something stays overdue.', default: false },
  ],
};
