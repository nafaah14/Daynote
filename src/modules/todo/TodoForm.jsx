import { useImperativeHandle, useRef, useState } from 'react';
import { AlarmClock, BellRing, Trash2, X } from 'lucide-react';
import { useRepo } from '../../core/db/repo';
import {
  Button, Checkbox, Chip, Field, Input, OneLine, OptionRow, Select, Sheet, Textarea, Toggle,
} from '../../core/ui/components';
import { PinMenu } from '../../core/ui/extras';
import { WhenRows } from '../../core/ui/when';
import { NO_WHEN, whenIso, withTime, ymd } from '../../core/quickwhen';
import { dueLabel } from '../../core/dates';
import { FREQ_OPTIONS, describeRule } from './recurrence';
import { clockIntent } from './alarm';
import { addDays, allItems, deleteItem, fieldsOf, saveItem, tagsOf, ymdOf } from './items';

const isAndroid = () => typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);
const newStepId = () => Math.random().toString(36).slice(2, 10);

/** ISO → the pickers' { day, time }; midnight means no time. */
function toWhen(iso) {
  if (!iso) return NO_WHEN;
  const d = new Date(iso);
  const time = d.getHours() || d.getMinutes() ? `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : '';
  return { day: ymdOf(iso), time };
}

export const BLANK = {
  title: '', notes: '', when: null, extra: [], due: '', rule: null, alarm: false, steps: [], high: false, tags: [], home: 'auto',
};

/** Reminders besides the first: the ones set, and a day and time to add another. */
function MoreReminders({ extra, setExtra, main }) {
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState(addDays(1));
  const [time, setTime] = useState('08:00');
  const add = () => {
    if (!day || !time) return;
    const at = whenIso({ day, time });
    if (at !== main && !extra.some((x) => x.at === at)) setExtra([...extra, { at }].sort((a, b) => a.at.localeCompare(b.at)));
    setOpen(false);
  };
  return (
    <>
      {extra.map((x) => (
        <div key={x.id || x.at} className="td-step">
          <BellRing size={14} className="td-bell" />
          <span>{dueLabel(x.at)}</span>
          <button type="button" className="icon-btn" aria-label={`Remove the reminder ${dueLabel(x.at)}`} title="Remove"
            onClick={() => setExtra(extra.filter((y) => y !== x))}><X size={14} /></button>
        </div>
      ))}
      {open ? (
        <div className="td-add">
          <Input type="date" value={day} onChange={(e) => setDay(e.target.value)} aria-label="Reminder date" />
          <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} aria-label="Reminder time" />
          <Button size="sm" onClick={add} disabled={!day || !time}>Add</Button>
        </div>
      ) : (
        <button type="button" className="td-link" onClick={() => setOpen(true)}>Add another reminder</button>
      )}
    </>
  );
}

/**
 * Everything about one item. `item` null = new, starting from `initial`. A sheet, or with `panel` a
 * column beside the list; there `handle.current.keep()` saves changes before another item takes its place.
 */
export function TodoForm({ item, initial, onClose, panel, handle }) {
  const repo = useRepo();
  const [f, setF] = useState(() => ({ ...BLANK, ...(item ? fieldsOf(item) : initial) }));
  const [when, setWhenState] = useState(() => toWhen(f.when));
  const [step, setStep] = useState('');
  const first = useRef(null);
  first.current ??= JSON.stringify([f, when]);
  const set = (patch) => setF((x) => ({ ...x, ...patch }));
  const setWhen = (w) => { setWhenState(w); if (!w.day) set({ rule: null, alarm: false }); };
  const tags = tagsOf(allItems(repo));
  const tag = f.tags[0] || '';

  const steps = () => (step.trim() ? [...f.steps, { id: newStepId(), text: step.trim(), done: false }] : f.steps);
  const addStep = () => { set({ steps: steps() }); setStep(''); };
  const write = () => {
    // The first reminder taken off while others stay: the next one takes its place.
    let at = whenIso(when);
    let { extra } = f;
    if (!at && extra.length) { at = extra[0].at; extra = extra.slice(1); }
    saveItem(repo, item, {
      ...f, title: f.title.trim(), notes: f.notes.trim(), when: at, extra, steps: steps(),
      tags: tag.trim() ? [tag.trim().replace(/^#/, ''), ...f.tags.slice(1)] : [], alarm: f.alarm && !!when.time,
    });
  };
  const save = () => { if (f.title.trim()) { write(); onClose(); } };
  useImperativeHandle(handle, () => ({
    keep: () => { if (f.title.trim() && (step.trim() || JSON.stringify([f, when]) !== first.current)) write(); },
  }));

  const setFreq = (freq) => {
    if (freq) setWhenState(withTime(when.day ? when : { day: ymd(new Date()), time: '' }));
    set({ rule: freq ? { freq, interval: f.rule?.interval || 1 } : null });
  };

  const title = item ? 'Edit' : 'New to-do';
  const pin = <PinMenu value={f.home} onChange={(home) => set({ home })} autoLabel="when it's due" />;
  const footer = (
    <>
      {item && (
        <button type="button" className="icon-btn danger td-del" aria-label="Delete" title="Delete (it goes to Trash)"
          onClick={() => { deleteItem(repo, item); onClose(); }}><Trash2 size={16} /></button>
      )}
      <Button onClick={onClose}>Cancel</Button>
      <Button variant="primary" onClick={save} disabled={!f.title.trim()}>{item ? 'Save' : 'Add'}</Button>
    </>
  );

  const body = (
    <>
      <Field label="What">
        <OneLine value={f.title} onChange={(e) => set({ title: e.target.value })} onEnter={save} placeholder="Renew vehicle registration" autoFocus={!item} />
      </Field>
      <Field label="Details">
        <Textarea rows={2} value={f.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="Anything to remember with it" />
      </Field>

      <div className="field td-when">
        <span className="eyebrow">Remind me{when.day && <strong> {dueLabel(whenIso(when))}</strong>}</span>
        <div><WhenRows when={when} setWhen={setWhen} /></div>
        {when.day && <MoreReminders extra={f.extra} setExtra={(extra) => set({ extra })} main={whenIso(when)} />}
        {when.day && !when.time && <span className="field-hint">No time: it's for the whole day.</span>}
      </div>

      <div className="field">
        <span className="eyebrow">Due day</span>
        <Input type="date" value={f.due} onChange={(e) => set({ due: e.target.value })} aria-label="Due day" />
        <span className="field-hint">Only when it differs from the reminder: due Friday, remind me Wednesday.</span>
      </div>

      <div className="field">
        <span className="eyebrow">Steps</span>
        {f.steps.map((s) => (
          <div key={s.id} className={`td-step ${s.done ? 'is-done' : ''}`}>
            <Checkbox checked={s.done} label={s.text} onChange={(done) => set({ steps: f.steps.map((x) => (x === s ? { ...x, done } : x)) })} />
            <span>{s.text}</span>
            <button type="button" className="icon-btn" aria-label={`Remove ${s.text}`} title="Remove"
              onClick={() => set({ steps: f.steps.filter((x) => x !== s) })}><X size={14} /></button>
          </div>
        ))}
        <div className="td-add">
          <OneLine value={step} onChange={(e) => setStep(e.target.value)} onEnter={addStep} placeholder="Add a step" aria-label="Add a step" />
          <Button size="sm" onClick={addStep} disabled={!step.trim()}>Add</Button>
        </div>
      </div>

      <div className={f.rule ? 'td-pair' : undefined}>
        <Field label="Repeats">
          <Select value={f.rule?.freq || ''} onChange={(e) => setFreq(e.target.value)}>
            {FREQ_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
        </Field>
        {f.rule && (
          <Field label="Every" hint={describeRule(f.rule)}>
            <Input type="number" min="1" value={f.rule.interval}
              onChange={(e) => set({ rule: { ...f.rule, interval: Math.max(1, Number(e.target.value) || 1) } })} />
          </Field>
        )}
      </div>

      <div className="field">
        <span className="eyebrow">Tag</span>
        <OneLine value={tag} onChange={(e) => set({ tags: [e.target.value, ...f.tags.slice(1)] })} onEnter={save} placeholder="home, car…" aria-label="Tag" />
        {tags.length > 0 && (
          <div className="quick-picks">
            {tags.slice(0, 8).map((t) => <Chip key={t} tone={t === tag ? 'in' : 'neutral'} onClick={() => set({ tags: t === tag ? [] : [t] })}>#{t}</Chip>)}
          </div>
        )}
      </div>

      <div className="td-options">
        <OptionRow title="Important" control={<Toggle checked={f.high} onChange={(high) => set({ high })} label="Important" />} />
        <OptionRow title="Ring as an alarm"
          hint={when.time ? 'Rings loudly with Daybook open. With Daybook closed, the notification stays until you act on it.' : 'Pick a time first.'}
          control={<Toggle checked={f.alarm && !!when.time} disabled={!when.time} onChange={(alarm) => set({ alarm })} label="Ring as an alarm" />} />
      </div>
      {when.time && isAndroid() && (
        <a className="rem-clock" href={clockIntent({
          hour: Number(when.time.slice(0, 2)), minute: Number(when.time.slice(3, 5)), message: f.title.trim(),
          fallback: `${window.location.origin}/todo?clock=0`,
        })}>
          <AlarmClock size={14} /> Also set it in the phone's Clock app
        </a>
      )}
    </>
  );

  if (!panel) return <Sheet open onClose={onClose} title={title} headerActions={pin} footer={footer}>{body}</Sheet>;
  return (
    <aside className="td-panel" aria-label={title}>
      <div className="sheet-head">
        <h2 className="sheet-title serif">{title}</h2>
        <div className="sheet-head-actions">
          {pin}
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
      </div>
      <div className="sheet-body">{body}</div>
      <div className="sheet-foot">{footer}</div>
    </aside>
  );
}
