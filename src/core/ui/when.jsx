import { dueLabel } from '../dates';
import { NO_WHEN, inMinutes, passed, pickDay, pickTime, whenIso, ymd } from '../quickwhen';
import './kit.css';

/** "Remind me" (To do: its add bar and its form): the usual days and times, and the phone's own pickers. */

/** The next occurrence of a weekday strictly after today — so "Friday" on a
 *  Friday means next week's, not today's (which "Today" already covers). */
function nextWeekday(targetDow) {
  const d = new Date();
  const diff = (targetDow - d.getDay() + 7) % 7 || 7;
  d.setDate(d.getDate() + diff);
  return d;
}

export const DATE_PICKS = [
  { label: 'Today', value: () => ymd(new Date()) },
  { label: 'Tomorrow', value: () => { const d = new Date(); d.setDate(d.getDate() + 1); return ymd(d); } },
  { label: 'Friday', value: () => ymd(nextWeekday(5)) },
  { label: 'Sunday', value: () => ymd(nextWeekday(0)) },
];

export const TIME_PICKS = [
  { label: '8am', value: '08:00' },
  { label: '12pm', value: '12:00' },
  { label: '3pm', value: '15:00' },
  { label: '8pm', value: '20:00' },
];

const clock = (t) => new Date(`2000-01-01T${t}`).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const shortDate = (d) => new Date(`${d}T12:00`).toLocaleDateString([], { day: 'numeric', month: 'short' });

/** The last choice of a row: the phone's own date or time picker, behind a button like the others. */
function OtherPick({ type, value, shown, label, onPick }) {
  return (
    <label className={`when-pick is-other ${shown ? 'is-on' : ''}`}>
      {shown || label}
      <input type={type} value={value} aria-label={type === 'date' ? 'Another date' : 'Another time'}
        onClick={(e) => { try { e.currentTarget.showPicker(); } catch { /* it opens by itself */ } }}
        onChange={(e) => onPick(e.target.value)} />
    </label>
  );
}

/** The two rows: a day, and a time. */
export function WhenRows({ when, setWhen }) {
  const days = DATE_PICKS.map((p) => ({ label: p.label, value: p.value() }));
  const otherDay = when.day && !days.some((p) => p.value === when.day);
  const otherTime = when.time && !TIME_PICKS.some((p) => p.value === when.time);
  const pick = (p, on, onClick, disabled) => (
    <button key={p.label} type="button" className={`when-pick ${on ? 'is-on' : ''}`} aria-pressed={on} disabled={disabled} onClick={onClick}>
      {p.label}
    </button>
  );
  return (
    <>
      <div className="when-row">
        {days.map((p) => pick(p, when.day === p.value, () => setWhen(pickDay(when, p.value))))}
        <OtherPick type="date" value={when.day} shown={otherDay && shortDate(when.day)} label="Date…"
          onPick={(v) => setWhen(v ? { ...when, day: v } : NO_WHEN)} />
      </div>
      <div className="when-row">
        {pick({ label: 'In 1 hr' }, false, () => setWhen(inMinutes(60)))}
        {TIME_PICKS.map((p) => pick(p, when.time === p.value, () => setWhen(pickTime(when, p.value)), passed(when.day, p.value)))}
        <OtherPick type="time" value={when.time} shown={otherTime && clock(when.time)} label="Time…"
          onPick={(v) => setWhen(pickTime({ ...when, time: '' }, v))} />
      </div>
    </>
  );
}

/** The same for what is being typed in the add bar; `children` is a row of its own below. */
export function WhenTray({ when, setWhen, onMore, children }) {
  return (
    <>
      <div className="when-head">
        <span>Remind me{when.day && <strong> {dueLabel(whenIso(when))}</strong>}</span>
        <button type="button" onClick={onMore}>More options</button>
      </div>
      <WhenRows when={when} setWhen={setWhen} />
      {children && <div className="when-row">{children}</div>}
    </>
  );
}
