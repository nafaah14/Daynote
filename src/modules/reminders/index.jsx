import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  BellRing, Repeat, Eraser, CheckSquare, AlarmClock, X, Check, Star, CalendarDays, Clock3, AlertCircle, Inbox,
  CheckCircle2, ChevronDown, Plus, CalendarClock,
} from 'lucide-react';
import { useRepo } from '../../core/db/repo';
import {
  Card, EmptyState, Button, Sheet, Field, Input, Select, Chip, OptionRow, Toggle,
} from '../../core/ui/components';
import { dueLabel, isOverdue } from '../../core/dates';
import { PinMenu } from '../../core/ui/extras';
import { registerProvider, isOnAgendaDay } from '../../core/dashboardRegistry';
import './reminders.css';
import { FREQ_OPTIONS, describeRule, nextFutureOccurrence } from './recurrence';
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

const toDateInput = (d) => d.toLocaleDateString('en-CA'); // matches the <input type="date"> value format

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

export function ReminderSheet({ open, onClose, existing, initialTitle }) {
  const repo = useRepo();
  const [title, setTitle] = useState(existing?.title || initialTitle || '');
  const [dueDate, setDueDate] = useState(() => {
    if (!existing?.dueAt) return '';
    return new Date(existing.dueAt).toLocaleDateString('en-CA'); // YYYY-MM-DD
  });
  const [dueTime, setDueTime] = useState(() => {
    if (!existing?.dueAt) return '';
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
  const rule = rec.data?.rule;
  if (rule?.freq && rec.dueAt) {
    const next = nextFutureOccurrence(rec.dueAt, rule);
    // The next date is a fresh one: it pushes and rings again.
    repo.update(rec.id, { dueAt: next, doneAt: null, data: { ...rec.data, lastDoneAt: new Date().toISOString(), pushedAt: null, alarmSnoozeUntil: null, alarmSnoozePushed: null } });
  } else {
    repo.update(rec.id, { doneAt: rec.doneAt ? null : new Date().toISOString() });
  }
}


/* -------------------------------- screen ------------------------------- */

/**
 * The Reminders screen (v1.2): tiles with counts at the top (Today, Scheduled, Overdue,
 * Anytime, Pinned, Completed) that double as filters, reminders as rounded cards with a
 * round tick, upcoming ones grouped by day, and an "Add reminder" bar at the bottom — type
 * and press Enter for a quick one, or the calendar button for the full form.
 */
const dayKey = (iso) => new Date(iso).toLocaleDateString('en-CA');
const todayKey = () => new Date().toLocaleDateString('en-CA');
const tomorrowKey = () => { const d = new Date(); d.setDate(d.getDate() + 1); return d.toLocaleDateString('en-CA'); };

function dayHeading(key) {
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
  const done = !!rec.doneAt;

  return (
    <div className={`rem-card ${done ? 'is-done' : ''} ${overdue ? 'is-overdue' : ''}`}>
      <button
        type="button"
        className="rem-tick"
        aria-label={done ? 'Mark not done' : 'Mark done'}
        onClick={() => completeReminder(repo, rec)}
      >
        {done && <Check size={14} strokeWidth={3} />}
      </button>
      <button type="button" className="rem-body" onClick={onEdit}>
        <span className="rem-title">{rec.title}</span>
        {(when || rule || rec.data?.alarm || task) && (
          <span className="rem-meta">
            {when && <span className={overdue ? 'rem-when is-late' : 'rem-when'}>{when}</span>}
            {rec.data?.alarm && <span className="rem-tag"><AlarmClock size={12} /> Alarm</span>}
            {rule && <span className="rem-tag"><Repeat size={12} /> {rule}</span>}
            {task && <span className="rem-tag"><CheckSquare size={12} /> {task.title === rec.title ? 'Task' : task.title}</span>}
          </span>
        )}
      </button>
      <button
        type="button"
        className={`rem-pin ${rec.home === 'pinned' ? 'is-on' : ''}`}
        aria-label={rec.home === 'pinned' ? 'Unpin' : 'Pin to Dashboard'}
        title={rec.home === 'pinned' ? 'Pinned to Dashboard' : 'Pin to Dashboard'}
        onClick={() => repo.update(rec.id, { home: rec.home === 'pinned' ? 'auto' : 'pinned' })}
      >
        <Star size={17} fill={rec.home === 'pinned' ? 'currentColor' : 'none'} />
      </button>
    </div>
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
  const [params, setParams] = useSearchParams();
  const [showDone, setShowDone] = useState(false);
  const filter = params.get('show');
  const setFilter = (id) => {
    const next = new URLSearchParams(params);
    if (!id || id === filter) next.delete('show'); else next.set('show', id);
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
  const count = (id) => lists[id].length;
  const recentDone = lists.done.slice(0, 15);
  const clearDone = () => recentDone.forEach((r) => repo.softDelete(r.id));

  const cards = (rows, showDay = true) => (
    <div className="rem-cards">
      {rows.map((r) => <ReminderCard key={r.id} rec={r} showDay={showDay} onEdit={() => setEditing(r)} />)}
    </div>
  );
  const section = (label, rows, opts = {}) => rows.length > 0 && (
    <section className="rem-section" key={label}>
      <h2 className={`rem-section-head ${opts.tone || ''}`}>
        <span>{label}</span><span className="rem-section-count">{rows.length}</span>
      </h2>
      {cards(rows, opts.showDay)}
    </section>
  );

  // "Scheduled", by day: Today, Tomorrow, then each date.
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
    repo.create(TYPE, { title: t, dueAt: null, home: 'auto', data: { rule: null, alarm: false } });
    setDraft('');
  };

  let body;
  if (filter && lists[filter]) {
    const tile = TILES.find((t) => t.id === filter);
    const rows = filter === 'done' ? lists.done : lists[filter];
    body = rows.length === 0 ? (
      <div className="rem-empty">Nothing in {tile.label.toLowerCase()}.</div>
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
          <section className="rem-section">
            <button type="button" className="rem-section-head rem-fold" onClick={() => setShowDone((v) => !v)} aria-expanded={showDone}>
              <span><ChevronDown size={15} className={showDone ? '' : 'is-folded'} /> Completed</span>
              <span className="rem-section-count">{lists.done.length}</span>
            </button>
            {showDone && cards(recentDone)}
          </section>
        )}
      </>
    );
  }

  return (
    <div className="page rem-page">
      <div className="page-head">
        <h1 className="page-title serif">Reminders</h1>
      </div>

      {params.get('clock') === '0' && (
        <div className="rem-notice" role="status">
          <span>The phone didn't let Daybook open the Clock app — set that alarm in Clock by hand. The reminder's own alarm still works.</span>
          <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => setParams({}, { replace: true })}><X size={16} /></button>
        </div>
      )}

      <div className="rem-tiles" role="tablist" aria-label="Show">
        {TILES.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={filter === t.id}
            className={`rem-tile ${filter === t.id ? 'is-on' : ''}`}
            style={{ '--tile': t.color }}
            onClick={() => setFilter(t.id)}
          >
            <span className="rem-tile-icon"><t.icon size={17} strokeWidth={2.2} /></span>
            <span className="rem-tile-label">{t.label}</span>
            <span className="rem-tile-count">{count(t.id)}</span>
          </button>
        ))}
      </div>

      {filter && (
        <button type="button" className="rem-showing" onClick={() => setFilter(null)}>
          Showing {TILES.find((t) => t.id === filter)?.label.toLowerCase()} · <strong>Show all</strong>
        </button>
      )}

      {body}

      <form className="rem-add" onSubmit={(e) => { e.preventDefault(); quickAdd(); }}>
        <Plus size={18} className="rem-add-plus" />
        <input
          className="rem-add-input"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Add reminder"
          aria-label="Add reminder"
          enterKeyHint="done"
        />
        <button type="button" className="rem-add-more" aria-label="Add with date and time"
          onClick={() => { setEditing(null); }}>
          <CalendarClock size={19} />
        </button>
      </form>

      {editing !== undefined && (
        <ReminderSheet open onClose={() => { setEditing(undefined); setDraft(''); }}
          existing={editing || undefined} initialTitle={editing ? undefined : draft.trim()} />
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
      url: r.data?.alarm ? `/reminders?alarm=${r.id}` : '/reminders',
      kind: 'reminder',
      alarm: !!r.data?.alarm,
      // one event per reminder per due date, so re-opening the app is quiet
      dedupeKey: `reminder:${r.id}:${r.dueAt}`,
    }));
    // A snoozed alarm notifies again when its snooze ends.
    repo.query({ type: TYPE, done: false })
      .filter((r) => r.data?.alarm && r.data.alarmSnoozeUntil && r.data.alarmSnoozeUntil <= now && alarmRinging(r))
      .forEach((r) => events.push({
        title: 'Alarm', body: r.title, url: `/reminders?alarm=${r.id}`, kind: 'reminder', alarm: true,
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
