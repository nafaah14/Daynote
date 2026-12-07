import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2, X, Crown, Search } from 'lucide-react';
import {
  Button, Sheet, Field, Input, Select, Textarea, Toggle, OptionRow,
} from '../../core/ui/components';
import { Avatar, Pill } from '../../core/ui/kit';
import { ReorderList } from '../../core/ui/extras';
import { allPeople, matchesPerson, PERSON_TYPE, personFields, linkToPerson, personOf } from '../../core/people';
import {
  STAFF_TYPE, TASK_TYPE, LEAVE_TYPE, LEAVE_KINDS, allocate, coverPlan, handOver, holdings, onLeaveThatDay,
  newLineId, rangeLabel, daysBetween, dayOf, leaveStatus, groupBySections,
} from './lib/allocation';
import { useWorkDist, initial, setPick } from './data';

/* ------------------------------ pick a person ----------------------------- */

/**
 * A list of the admin staff to choose one from. `day` (or `from`–`to`) shows each person's
 * load that day and marks who is away; away people can still be chosen — cover falls back to
 * the secondaries on the days they're out.
 */
export function PickSheet({ title, hint, from, to, current, suggest, exclude = [], onPick, clearLabel, onClose }) {
  const wd = useWorkDist();
  const day = from || dayOf();
  const { load } = allocate({ staff: wd.staff, tasks: wd.tasks, leaves: wd.leaves, day });
  const days = daysBetween(day, to || day, 120);
  const awayDays = (id) => days.filter((d) => wd.leaves.some((l) => l.data.staff === id && onLeaveThatDay(l, d)));

  return (
    <Sheet open onClose={onClose} title={title}
      footer={<>
        {clearLabel && current && <Button onClick={() => { onPick(null); onClose(); }}>{clearLabel}</Button>}
        <Button onClick={onClose}>Cancel</Button>
      </>}>
      {hint && <p className="wd-hint">{hint}</p>}
      <div className="wd-picks">
        {wd.staff.filter((s) => !exclude.includes(s.id)).map((s) => {
          const away = awayDays(s.id);
          return (
            <button key={s.id} type="button" className={`wd-pick ${current === s.id ? 'is-on' : ''}`}
              onClick={() => { onPick(s.id); onClose(); }}>
              <Avatar color="var(--accent-workdist)">{initial(wd.short(s.id))}</Avatar>
              <span className="wd-pick-body">
                <span className="wd-pick-name">{wd.short(s.id)}{s.data.lead && <Crown size={13} className="wd-crown" />}</span>
                <span className="wd-pick-meta">
                  {load.get(s.id) || 0} task{load.get(s.id) === 1 ? '' : 's'} {from ? 'that day' : 'today'}
                  {away.length > 0 && ` · on leave ${away.length === days.length ? 'then' : rangeLabel(away[0], away[away.length - 1])}`}
                </span>
              </span>
              {suggest === s.id && <Pill tone="in">Suggested</Pill>}
              {current === s.id && <Pill tone="muted">Now</Pill>}
            </button>
          );
        })}
      </div>
    </Sheet>
  );
}

/* --------------------------------- task --------------------------------- */

const blankLine = () => ({ id: newLineId(), section: '', primary: null, secondary: [] });

function LineEditor({ line, onChange, onRemove, staff, short, sections, canRemove }) {
  const set = (patch) => onChange({ ...line, ...patch });
  const move = (i, d) => {
    const s = [...line.secondary];
    [s[i], s[i + d]] = [s[i + d], s[i]];
    set({ secondary: s });
  };
  const free = staff.filter((s) => s.id !== line.primary && !line.secondary.includes(s.id));
  return (
    <div className="wd-line-edit">
      <div className="wd-line-edit-top">
        <Input value={line.section} onChange={(e) => set({ section: e.target.value })}
          placeholder="Section (optional) — e.g. M & GM" list="wd-sections" aria-label="Section" />
        {canRemove && (
          <button type="button" className="wd-icon-btn" aria-label="Remove line" onClick={onRemove}><Trash2 size={16} /></button>
        )}
      </div>
      <datalist id="wd-sections">{sections.map((s) => <option key={s} value={s} />)}</datalist>
      <div className="wd-line-edit-row">
        <span className="eyebrow">Primary</span>
        <Select value={line.primary || ''} aria-label="Primary"
          onChange={(e) => set({ primary: e.target.value || null, secondary: line.secondary.filter((id) => id !== e.target.value) })}>
          <option value="">Nobody yet</option>
          {staff.map((s) => <option key={s.id} value={s.id}>{short(s.id)}</option>)}
        </Select>
      </div>
      <div className="wd-line-edit-row">
        <span className="eyebrow">Secondary</span>
        <div className="wd-sec-list">
          {line.secondary.map((id, i) => (
            <span key={id} className="wd-sec-chip">
              <span className="wd-sec-order">{i + 1}</span>{short(id)}
              {i > 0 && <button type="button" aria-label="Earlier" onClick={() => move(i, -1)}><ArrowUp size={13} /></button>}
              {i < line.secondary.length - 1 && <button type="button" aria-label="Later" onClick={() => move(i, 1)}><ArrowDown size={13} /></button>}
              <button type="button" aria-label={`Remove ${short(id)}`} onClick={() => set({ secondary: line.secondary.filter((x) => x !== id) })}><X size={13} /></button>
            </span>
          ))}
          {free.length > 0 && (
            <Select value="" aria-label="Add a secondary" className="input wd-sec-add"
              onChange={(e) => e.target.value && set({ secondary: [...line.secondary, e.target.value] })}>
              <option value="">+ Add</option>
              {free.map((s) => <option key={s.id} value={s.id}>{short(s.id)}</option>)}
            </Select>
          )}
        </div>
      </div>
    </div>
  );
}

export function TaskSheet({ existing, initialTitle, onClose }) {
  const wd = useWorkDist();
  const { repo } = wd;
  const [title, setTitle] = useState(existing?.title || initialTitle || '');
  const [everyone, setEveryone] = useState(!!existing?.data.everyone);
  const [lines, setLines] = useState(() => (existing?.data.lines?.length ? existing.data.lines : [blankLine()]));
  const [notes, setNotes] = useState(existing?.notes || '');
  const sections = useMemo(() => [...new Set(wd.tasks.flatMap((t) => (t.data.lines || []).map((l) => l.section)).filter(Boolean))].sort(), [wd.tasks]);

  const save = () => {
    if (!title.trim()) return;
    const data = {
      ...(existing?.data || {}),
      no: existing?.data.no || Math.max(0, ...wd.tasks.map((t) => t.data.no || 0)) + 1,
      everyone,
      lines: lines.map((l) => ({ ...l, section: l.section.trim() })),
    };
    if (existing) repo.update(existing.id, { title: title.trim(), notes: notes.trim(), data });
    else repo.create(TASK_TYPE, { title: title.trim(), notes: notes.trim(), data });
    onClose();
  };

  const remove = () => {
    if (!window.confirm(`Delete "${existing.title}"?`)) return;
    repo.softDelete(existing.id);
    onClose();
  };

  return (
    <Sheet open onClose={onClose} title={existing ? 'Edit task' : 'New task'}
      footer={<>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" onClick={save} disabled={!title.trim()}>{existing ? 'Save' : 'Add task'}</Button>
      </>}>
      <Field label="Task">
        <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Petty cash" autoFocus={!existing} />
      </Field>
      <OptionRow title="Everyone's task"
        hint={`Every staff member should know it; one person leads it — ${wd.lead ? wd.short(wd.lead) : 'the lead'} unless you pick someone (tap the name on the table).`}
        control={<Toggle checked={everyone} onChange={setEveryone} label="Everyone's task" />} />
      {!everyone && (
        <>
          <p className="wd-hint">
            One line per section, or a single line with no section. When the primary is on leave the
            first secondary who is in takes it; with nobody in, you'll be asked to pick.
          </p>
          {lines.map((l, i) => (
            <LineEditor key={l.id} line={l} staff={wd.staff} short={wd.short} sections={sections}
              canRemove={lines.length > 1}
              onChange={(next) => setLines(lines.map((x, j) => (j === i ? next : x)))}
              onRemove={() => setLines(lines.filter((_, j) => j !== i))} />
          ))}
          <Button size="sm" onClick={() => setLines([...lines, blankLine()])}><Plus size={15} /> Add a section line</Button>
        </>
      )}
      <Field label="Note">
        <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder="Optional" />
      </Field>
      {existing && <Button variant="danger" size="sm" onClick={remove}>Delete task</Button>}
    </Sheet>
  );
}

/* --------------------------------- staff -------------------------------- */

/** Add admin staff: pick someone from Directory, or add a new person there. */
export function AddStaffSheet({ initialQuery = '', onClose }) {
  const wd = useWorkDist();
  const { repo } = wd;
  const [q, setQ] = useState(initialQuery);
  const linked = new Set(wd.staff.map((s) => personOf(repo, s)?.id).filter(Boolean));
  const people = allPeople(repo).filter((p) => !p.data.personal && !linked.has(p.id));
  const found = q.trim() ? people.filter((p) => matchesPerson(p, q.trim())).slice(0, 30) : [];

  const add = (person) => {
    repo.create(STAFF_TYPE, {
      title: person.title,
      links: [linkToPerson(person.id)],
      data: { short: person.title.split(/\s+/)[0], lead: !wd.staff.length, order: Math.max(0, ...wd.staff.map((s) => s.data.order || 0)) + 1 },
    });
    onClose();
  };
  const addNew = () => {
    const name = q.trim();
    if (!name) return;
    add(repo.create(PERSON_TYPE, { title: name, data: personFields({}) }));
  };

  return (
    <Sheet open onClose={onClose} title="Add admin staff" footer={<Button onClick={onClose}>Cancel</Button>}>
      <Field label="Find in Directory" hint="Name, staff ID or designation.">
        <div className="wd-search">
          <Search size={16} />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Reesha" autoFocus />
        </div>
      </Field>
      <div className="wd-picks">
        {found.map((p) => (
          <button key={p.id} type="button" className="wd-pick" onClick={() => add(p)}>
            <Avatar color="var(--accent-workdist)">{initial(p.title)}</Avatar>
            <span className="wd-pick-body">
              <span className="wd-pick-name">{p.title}</span>
              <span className="wd-pick-meta">{[p.data.sid, p.data.designation, p.data.unit].filter(Boolean).join(' · ')}</span>
            </span>
          </button>
        ))}
        {q.trim() && (
          <button type="button" className="wd-pick is-new" onClick={addNew}>
            <Avatar color="var(--muted)"><Plus size={14} /></Avatar>
            <span className="wd-pick-body">
              <span className="wd-pick-name">Add “{q.trim()}” as someone new</span>
              <span className="wd-pick-meta">Also added to Directory — fill in their details there.</span>
            </span>
          </button>
        )}
      </div>
    </Sheet>
  );
}

export function StaffSheet({ staffRec, onClose, onAddLeave, onRelink }) {
  const wd = useWorkDist();
  const { repo } = wd;
  const [short, setShort] = useState(staffRec.data.short || '');
  const [handTo, setHandTo] = useState('');
  const [withSecondary, setWithSecondary] = useState(false);
  const person = personOf(repo, staffRec);
  const held = holdings(wd.tasks, staffRec.id, wd.lead);
  const today = dayOf();
  const leave = wd.leaves.filter((l) => l.data.staff === staffRec.id && leaveStatus(l, today) !== 'past')
    .sort((a, b) => a.data.from.localeCompare(b.data.from));

  const saveShort = () => {
    if (short.trim() && short.trim() !== staffRec.data.short) repo.update(staffRec.id, { data: { ...staffRec.data, short: short.trim() } });
  };
  const makeLead = (on) => {
    if (on) wd.staff.filter((s) => s.data.lead && s.id !== staffRec.id).forEach((s) => repo.update(s.id, { data: { ...s.data, lead: false } }));
    repo.update(staffRec.id, { data: { ...staffRec.data, lead: on } });
  };
  const doHandOver = () => {
    if (!handTo) return;
    const patches = handOver(wd.tasks, staffRec.id, handTo, { secondary: withSecondary });
    if (!patches.length) return;
    if (!window.confirm(`Give ${patches.length} task${patches.length === 1 ? '' : 's'} from ${wd.short(staffRec.id)} to ${wd.short(handTo)}? This changes the standing allocation.`)) return;
    patches.forEach((p) => repo.update(p.id, { data: p.data }));
    setHandTo('');
  };
  const remove = () => {
    const n = held.primary.filter((h) => !h.line.everyone).length + held.secondary.length;
    if (!window.confirm(n ? `Remove ${wd.short(staffRec.id)}? Their ${n} task line${n === 1 ? '' : 's'} will show as needing someone. Hand them over first to avoid that.` : `Remove ${wd.short(staffRec.id)}?`)) return;
    repo.softDelete(staffRec.id);
    onClose();
  };
  const label = ({ task, line }) => `${task.title}${line.section ? ` · ${line.section}` : ''}`;

  return (
    <Sheet open onClose={onClose} title={wd.short(staffRec.id)}
      footer={<><Button onClick={onClose}>Done</Button><Button variant="primary" onClick={() => onAddLeave(staffRec.id)}>Add leave</Button></>}>
      <div className="wd-person">
        <span className="wd-person-name">{person?.title || staffRec.title}</span>
        <span className="wd-pick-meta">{person ? [person.data.sid, person.data.designation].filter(Boolean).join(' · ') || 'In Directory' : 'Not linked to Directory'}</span>
        <Button size="sm" onClick={onRelink}>{person ? 'Link to someone else' : 'Link to Directory'}</Button>
      </div>
      <Field label="Short name" hint="Shown on the task chips.">
        <Input value={short} onChange={(e) => setShort(e.target.value)} onBlur={saveShort} />
      </Field>
      <OptionRow title="Lead (manager)" hint="Leads everyone's tasks unless another person is picked for one, and is suggested first when cover is needed."
        control={<Toggle checked={!!staffRec.data.lead} onChange={makeLead} label="Lead" />} />

      {leave.length > 0 && (
        <div className="wd-block">
          <span className="eyebrow">Leave</span>
          {leave.map((l) => <div key={l.id} className="wd-hold">{l.data.kind || 'Leave'} · {rangeLabel(l.data.from, l.data.to)}</div>)}
        </div>
      )}

      <div className="wd-block">
        <span className="eyebrow">Primary on {held.primary.length}</span>
        {held.primary.map((h) => <div key={`${h.task.id}${h.line.id}`} className="wd-hold">{label(h)}{h.line.everyone && <span className="wd-pick-meta"> · everyone</span>}</div>)}
        {held.secondary.length > 0 && <span className="eyebrow wd-gap">Secondary on {held.secondary.length}</span>}
        {held.secondary.map((h) => <div key={`${h.task.id}${h.line.id}`} className="wd-hold">{label(h)}</div>)}
      </div>

      <div className="wd-block">
        <span className="eyebrow">Hand over for good</span>
        <div className="wd-hand">
          <Select value={handTo} onChange={(e) => setHandTo(e.target.value)} aria-label="Give their tasks to">
            <option value="">Give their tasks to…</option>
            {wd.staff.filter((s) => s.id !== staffRec.id).map((s) => <option key={s.id} value={s.id}>{wd.short(s.id)}</option>)}
          </Select>
          <Button onClick={doHandOver} disabled={!handTo}>Hand over</Button>
        </div>
        <OptionRow title="Secondary roles too" control={<Toggle checked={withSecondary} onChange={setWithSecondary} label="Secondary roles too" />} />
        <p className="wd-hint">For a short absence use Add leave instead — it covers automatically and goes back after.</p>
      </div>
      <Button variant="danger" size="sm" onClick={remove}>Remove from admin staff</Button>
    </Sheet>
  );
}

/** Re-point a staff record at a different Directory person. */
export function RelinkSheet({ staffRec, onClose }) {
  const wd = useWorkDist();
  const { repo } = wd;
  const [q, setQ] = useState(wd.short(staffRec.id));
  const found = q.trim() ? allPeople(repo).filter((p) => !p.data.personal && matchesPerson(p, q.trim())).slice(0, 30) : [];
  const link = (p) => { repo.update(staffRec.id, { title: p.title, links: [linkToPerson(p.id)] }); onClose(); };
  return (
    <Sheet open onClose={onClose} title="Link to Directory" footer={<Button onClick={onClose}>Cancel</Button>}>
      <Field label="Find in Directory">
        <div className="wd-search"><Search size={16} /><Input value={q} onChange={(e) => setQ(e.target.value)} autoFocus /></div>
      </Field>
      <div className="wd-picks">
        {found.map((p) => (
          <button key={p.id} type="button" className="wd-pick" onClick={() => link(p)}>
            <Avatar color="var(--accent-workdist)">{initial(p.title)}</Avatar>
            <span className="wd-pick-body">
              <span className="wd-pick-name">{p.title}</span>
              <span className="wd-pick-meta">{[p.data.sid, p.data.designation, p.data.unit].filter(Boolean).join(' · ')}</span>
            </span>
          </button>
        ))}
        {q.trim() && !found.length && <p className="wd-hint">Nobody in Directory matches.</p>}
      </div>
    </Sheet>
  );
}

/* --------------------------------- leave -------------------------------- */

const HOW = { primary: 'as usual', secondary: 'secondary', picked: 'your pick', open: 'needs someone' };

export function CoverList({ leave, onPick }) {
  const wd = useWorkDist();
  const today = dayOf();
  const plan = coverPlan({ staff: wd.staff, tasks: wd.tasks, leaves: wd.leaves, leave, today });
  if (!plan.length) return <p className="wd-hint">{wd.short(leave.data.staff)} isn't primary on any task — nothing to cover.</p>;
  const multi = (p) => p.runs.length > 1;
  return (
    <div className="wd-cover">
      {plan.map((p) => (
        <div key={p.key} className="wd-cover-row">
          <div className="wd-cover-main">
            <span className="wd-cover-task">{p.task.title}{p.line.section && <span className="wd-sec">{p.line.section}</span>}</span>
            {p.runs.map((r) => (
              <span key={r.from} className={`wd-cover-run is-${r.how}`}>
                {multi(p) && <span className="wd-cover-days">{rangeLabel(r.from, r.to)}</span>}
                {r.who ? <strong>{wd.short(r.who)}</strong> : <strong>Needs someone</strong>}
                <span className="wd-cover-how">{r.who ? HOW[r.how] : r.suggest ? `suggest ${wd.short(r.suggest)}` : ''}</span>
              </span>
            ))}
          </div>
          <Button size="sm" variant={p.runs.some((r) => r.how === 'open') ? 'primary' : 'quiet'} onClick={() => onPick(p)}>
            {p.runs.some((r) => r.how === 'open') ? 'Pick' : 'Change'}
          </Button>
        </div>
      ))}
    </div>
  );
}

export function LeaveSheet({ existing, presetStaff, onClose }) {
  const wd = useWorkDist();
  const { repo } = wd;
  const [savedId, setSavedId] = useState(existing?.id || null);
  const leave = savedId ? wd.leaves.find((l) => l.id === savedId) : null;
  const base = leave || existing;
  const [staffId, setStaffId] = useState(base?.data.staff || presetStaff || '');
  const [from, setFrom] = useState(base?.data.from || dayOf());
  const [to, setTo] = useState(base?.data.to || base?.data.from || dayOf());
  const [kind, setKind] = useState(base?.data.kind || 'Annual');
  const [notes, setNotes] = useState(base?.notes || '');
  const [picking, setPicking] = useState(null);

  const valid = staffId && from && to && to >= from;
  const dirty = !leave || leave.data.staff !== staffId || leave.data.from !== from || leave.data.to !== to
    || (leave.data.kind || '') !== kind || (leave.notes || '') !== notes;
  const save = () => {
    if (!valid) return;
    const fields = { title: `${wd.short(staffId)} · ${kind}`, notes: notes.trim(), data: { ...(leave?.data || {}), staff: staffId, from, to, kind } };
    if (leave) repo.update(leave.id, fields);
    else setSavedId(repo.create(LEAVE_TYPE, { ...fields, data: { ...fields.data, picks: {} } }).id);
  };
  const remove = () => {
    if (!window.confirm('Delete this leave? Their tasks go back to them for those days.')) return;
    repo.softDelete(leave.id);
    onClose();
  };
  const useSuggestions = () => {
    const plan = coverPlan({ staff: wd.staff, tasks: wd.tasks, leaves: wd.leaves, leave, today: dayOf() });
    const picks = { ...(leave.data.picks || {}) };
    for (const p of plan) {
      const open = p.runs.find((r) => r.how === 'open' && r.suggest);
      if (open) picks[p.key] = open.suggest;
    }
    repo.update(leave.id, { data: { ...leave.data, picks } });
  };
  const openCount = leave ? coverPlan({ staff: wd.staff, tasks: wd.tasks, leaves: wd.leaves, leave, today: dayOf() })
    .filter((p) => p.runs.some((r) => r.how === 'open')).length : 0;

  return (
    <Sheet open onClose={onClose} title={leave ? `${wd.short(leave.data.staff)} on leave` : 'Add leave'}
      footer={<>
        <Button onClick={onClose}>{leave && !dirty ? 'Done' : 'Cancel'}</Button>
        {dirty && <Button variant="primary" onClick={save} disabled={!valid}>{leave ? 'Save changes' : 'Save & see cover'}</Button>}
      </>}>
      <Field label="Who">
        <Select value={staffId} onChange={(e) => setStaffId(e.target.value)}>
          <option value="">Choose…</option>
          {wd.staff.map((s) => <option key={s.id} value={s.id}>{wd.short(s.id)}</option>)}
        </Select>
      </Field>
      <div className="wd-pair">
        <Field label="From"><Input type="date" value={from} onChange={(e) => { setFrom(e.target.value); if (to < e.target.value) setTo(e.target.value); }} /></Field>
        <Field label="To"><Input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></Field>
      </div>
      <Field label="Type">
        <Select value={kind} onChange={(e) => setKind(e.target.value)}>
          {LEAVE_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
        </Select>
      </Field>
      <Field label="Note"><Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" /></Field>

      {leave && (
        <div className="wd-block">
          <div className="wd-block-head">
            <span className="eyebrow">Who covers{leaveStatus(leave, dayOf()) === 'now' ? ' (from today)' : ''}</span>
            {openCount > 0 && <Button size="sm" onClick={useSuggestions}>Use suggestions</Button>}
          </div>
          {dirty && <p className="wd-hint">Save to update the cover for the new dates.</p>}
          <CoverList leave={leave} onPick={setPicking} />
          {!leave.deletedAt && <Button variant="danger" size="sm" onClick={remove}>Delete leave</Button>}
        </div>
      )}

      {picking && leave && (
        <PickSheet
          title={`${picking.task.title}${picking.line.section ? ` · ${picking.line.section}` : ''}`}
          hint={`Who does it while ${wd.short(leave.data.staff)} is away (${rangeLabel(leave.data.from, leave.data.to)})? Only for this leave.`}
          from={leave.data.from < dayOf() ? dayOf() : leave.data.from} to={leave.data.to}
          current={leave.data.picks?.[picking.key]}
          suggest={picking.runs.find((r) => r.how === 'open')?.suggest}
          exclude={[leave.data.staff]}
          clearLabel="Back to the secondary"
          onPick={(id) => setPick(repo, leave, picking.key, id)}
          onClose={() => setPicking(null)} />
      )}
    </Sheet>
  );
}

/* ------------------------------ arrange tasks ----------------------------- */

/** Drag tasks into the order you want (numbers follow), or group them by their sections first. */
export function ArrangeSheet({ onClose }) {
  const wd = useWorkDist();
  const [order, setOrder] = useState(() => wd.tasks.map((t) => t.id));
  const byId = new Map(wd.tasks.map((t) => [t.id, t]));
  const items = order.map((id) => byId.get(id)).filter(Boolean).map((t) => ({ id: t.id, label: t.title, t }));
  const changed = order.some((id, i) => byId.get(id)?.data.no !== i + 1);

  const save = () => {
    order.forEach((id, i) => {
      const t = byId.get(id);
      if (t && t.data.no !== i + 1) wd.repo.update(id, { data: { ...t.data, no: i + 1 } });
    });
    onClose();
  };
  const sections = (t) => (t.data.everyone ? 'Everyone should know' : (t.data.lines || []).map((l) => l.section).filter(Boolean).join(' / '));

  return (
    <Sheet open onClose={onClose} title="Arrange tasks"
      footer={<>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" onClick={save} disabled={!changed}>Save order</Button>
      </>}>
      <p className="wd-hint">Drag a task by its handle. The numbers follow the new order everywhere, the PDF too.</p>
      <div className="wd-arrange-tools">
        <Button size="sm" onClick={() => setOrder(groupBySections(order.map((id) => byId.get(id)).filter(Boolean)).map((t) => t.id))}>
          Group by sections
        </Button>
        <Button size="sm" onClick={() => setOrder(wd.tasks.map((t) => t.id))} disabled={!order.some((id, i) => id !== wd.tasks[i]?.id)}>Undo changes</Button>
      </div>
      <ReorderList items={items} onReorder={setOrder}
        renderItem={({ t }) => {
          const i = order.indexOf(t.id) + 1;
          return (
            <div className="wd-arrange-row">
              <span className={`wd-arrange-no ${i !== t.data.no ? 'is-moved' : ''}`}>{i}</span>
              <span className="wd-arrange-title">{t.title}</span>
              {sections(t) && <span className="wd-arrange-sec">{sections(t)}</span>}
            </div>
          );
        }} />
    </Sheet>
  );
}
