import { useNavigate } from 'react-router-dom';
import { useRepo } from '../../core/db/repo';
import { Button, Field, Sheet } from '../../core/ui/components';
import { dueLabel } from '../../core/dates';
import { describeRule } from './recurrence';
import { snoozedData } from './alarm';
import { NO_WHEN, inMinutes, passed, pickDay, pickTime, whenIso } from './quickwhen';

/* ------------------------- from a notification -------------------------- */

const SNOOZES = [
  { label: '10 min', min: 10 }, { label: '30 min', min: 30 }, { label: '1 hour', min: 60 },
  { label: '3 hours', min: 180 }, { label: 'At 6pm', hour: 18 }, { label: 'Tomorrow 8am', hour: 32 },
];
const minutesTo = (hour) => { const d = new Date(); d.setHours(hour, 0, 0, 0); return Math.ceil((d - Date.now()) / 60_000); };

/** Tapping a reminder's notification: finish it, be reminded later, or change it. */
export function DueSheet({ rec, task, onDone, onClose, onEdit }) {
  const repo = useRepo();
  const nav = useNavigate();
  const rule = describeRule(rec.data?.rule);
  const snooze = (min) => { repo.update(rec.id, { data: snoozedData(rec, min) }); onClose(); };
  return (
    <Sheet open onClose={onClose} title={rec.title}
      footer={
        <>
          <Button onClick={onClose}>Close</Button>
          <Button variant="primary" onClick={() => { onDone(); onClose(); }}>Done</Button>
        </>
      }>
      <p className="rem-due-when">Due {dueLabel(rec.dueAt)}{rule ? ` · ${rule}` : ''}</p>
      <Field label="Remind me again">
        <div className="rem-due-grid">
          {SNOOZES.map((s) => {
            const min = s.min ?? minutesTo(s.hour);
            return <Button key={s.label} variant="outline" disabled={min <= 0} onClick={() => snooze(min)}>{s.label}</Button>;
          })}
        </div>
      </Field>
      <div className="rem-due-more">
        <Button size="sm" onClick={onEdit}>Edit reminder</Button>
        {task && <Button size="sm" onClick={() => { onClose(); nav(`/tasks?task=${task.id}`); }}>Open task</Button>}
      </div>
    </Sheet>
  );
}

/* ----------------------------- the add bar ------------------------------ */

const clock = (t) => new Date(`2000-01-01T${t}`).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const shortDate = (d) => new Date(`${d}T12:00`).toLocaleDateString([], { day: 'numeric', month: 'short' });

/** The last choice of a row: the phone's own date or time picker, behind a button like the others. */
function OtherPick({ type, value, shown, label, onPick }) {
  return (
    <label className={`rem-pick is-other ${shown ? 'is-on' : ''}`}>
      {shown || label}
      <input type={type} value={value} aria-label={type === 'date' ? 'Another date' : 'Another time'}
        onClick={(e) => { try { e.currentTarget.showPicker(); } catch { /* it opens by itself */ } }}
        onChange={(e) => onPick(e.target.value)} />
    </label>
  );
}

/** Day and time for what is being typed in the add bar. */
export function WhenTray({ when, setWhen, dates, times, onMore }) {
  const days = dates.map((p) => ({ label: p.label, value: p.value() }));
  const otherDay = when.day && !days.some((p) => p.value === when.day);
  const otherTime = when.time && !times.some((p) => p.value === when.time);
  const pick = (p, on, onClick, disabled) => (
    <button key={p.label} type="button" className={`rem-pick ${on ? 'is-on' : ''}`} aria-pressed={on} disabled={disabled} onClick={onClick}>
      {p.label}
    </button>
  );
  return (
    <>
      <div className="rem-when-head">
        <span>{when.day ? <strong>{dueLabel(whenIso(when))}</strong> : 'No date'}</span>
        <button type="button" onClick={onMore}>More options</button>
      </div>
      <div className="rem-when-row">
        {days.map((p) => pick(p, when.day === p.value, () => setWhen(pickDay(when, p.value))))}
        <OtherPick type="date" value={when.day} shown={otherDay && shortDate(when.day)} label="Date…"
          onPick={(v) => setWhen(v ? { ...when, day: v } : NO_WHEN)} />
      </div>
      <div className="rem-when-row">
        {pick({ label: 'In 1 hr' }, false, () => setWhen(inMinutes(60)))}
        {times.map((p) => pick(p, when.time === p.value, () => setWhen(pickTime(when, p.value)), passed(when.day, p.value)))}
        <OtherPick type="time" value={when.time} shown={otherTime && clock(when.time)} label="Time…"
          onPick={(v) => setWhen(pickTime({ ...when, time: '' }, v))} />
      </div>
    </>
  );
}
