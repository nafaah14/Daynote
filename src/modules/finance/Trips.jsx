import { useMemo, useState } from 'react';
import { Plane, Plus, Pencil, X, Search, ChevronDown } from 'lucide-react';
import { Card, EmptyState, Sheet, Button, Field, Input, Select } from '../../core/ui/components';
import { CAT, pickableFor } from './categories';
import { countedOf, fmt, shortDay } from './money';
import { nowParts } from './balance';
import { accountName } from './report';
import { KINDS, startLines, tripSummary, lineOf, isSpend, isPast, mainTrip } from './tripmath';
import { TRIP } from './store';
import { TxnSheet } from './Transactions';

const year = (iso) => (iso.slice(0, 4) !== nowParts().date.slice(0, 4) ? ` ${iso.slice(0, 4)}` : '');
export const tripDates = ({ from, to }) => (!from ? 'No dates yet' : !to || to === from ? `${shortDay(from)}${year(from)}` : `${shortDay(from)} to ${shortDay(to)}${year(to)}`);
const num = (v) => Number(String(v).replace(/,/g, '')) || 0;
const signed = (n) => `${n < 0 ? '−' : ''}${fmt(Math.abs(n))}`;

/** A bar of spent against planned; over the plan is drawn in gold. */
export function Meter({ spent, planned }) {
  const over = planned > 0 && spent > planned + 0.005;
  return <span className={`fin-meter ${over ? 'is-over' : ''}`}><i style={{ width: `${planned > 0 ? Math.min((spent / planned) * 100, 100) : 0}%` }} /></span>;
}

export default function Trips({ fin, picked, onPick }) {
  const today = nowParts().date;
  const [editing, setEditing] = useState(null); // { trip } or { }
  const [showPast, setShowPast] = useState(false);
  const trips = [...fin.trips].sort((a, b) => (a.data.from || '').localeCompare(b.data.from || ''));
  const current = trips.filter((t) => !isPast(t, today));
  const past = trips.filter((t) => isPast(t, today)).reverse();
  const trip = trips.find((t) => t.id === picked) || mainTrip(trips, today);

  const chip = (t) => (
    <button key={t.id} type="button" className={`fin-q-pick ${trip?.id === t.id ? 'is-on' : ''}`} aria-pressed={trip?.id === t.id} onClick={() => onPick(t.id)}>{t.title}</button>
  );

  return (
    <div className="fin-trips">
      <div className="fin-q-picks">
        {current.map(chip)}
        {past.length > 0 && (showPast || (trip && isPast(trip, today)) ? past.map(chip) : (
          <button type="button" className="fin-q-pick" onClick={() => setShowPast(true)}>Past {past.length}</button>
        ))}
        <button type="button" className="fin-q-pick is-new" onClick={() => setEditing({})}><Plus size={14} /> Plan something</button>
      </div>

      {trip ? <Trip key={trip.id} fin={fin} trip={trip} onEdit={() => setEditing({ trip })} /> : (
        <Card>
          <EmptyState icon={Plane} title="Nothing planned yet"
            body="Plan a trip or a medical visit: what you expect to spend, and what you spend on those days counts against it."
            action={<Button variant="primary" onClick={() => setEditing({})}>Plan something</Button>} />
        </Card>
      )}
      {editing && <TripSheet fin={fin} existing={editing.trip || null} onClose={() => setEditing(null)} onSaved={onPick} />}
    </div>
  );
}

function Trip({ fin, trip, onEdit }) {
  const s = useMemo(() => tripSummary(trip, fin.txns, fin.settings), [trip, fin]);
  const [adding, setAdding] = useState(false);
  const [moving, setMoving] = useState(null);
  const [open, setOpen] = useState(null);
  const data = trip.data;
  const save = (patch) => fin.repo.update(trip.id, { data: { ...data, ...patch } });
  const added = new Set(data.add || []);
  const take = (t) => save({ add: (data.add || []).filter((id) => id !== t.id), drop: [...new Set([...(data.drop || []), t.id])] });
  const back = (t) => save({ drop: (data.drop || []).filter((id) => id !== t.id) });

  const row = (t, on) => {
    const line = lineOf(trip, t);
    const foreign = t.data.fx != null && t.data.cur !== 'MVR';
    return (
      <li key={t.id} className={on ? '' : 'is-off'}>
        <input type="checkbox" checked={on} aria-label={`Count ${t.title} of ${shortDay(t.data.date)}`} onChange={() => (on ? take(t) : back(t))} />
        <button type="button" className="fin-trip-name" onClick={() => setOpen(t.id)}>
          {t.title}
          <small>
            {shortDay(t.data.date)} · {accountName(t.data, fin.settings.accounts)}{foreign ? ` · ${t.data.cur} ${fmt(t.data.fx)}` : ''}
            {added.has(t.id) ? ' · added by you' : ''}{on ? '' : ' · taken out'}
          </small>
        </button>
        <span className="fin-trip-amt">{fmt(countedOf(t.data, fin.settings).value)}</span>
        {on && (data.lines || []).length > 0 ? (
          <button type="button" className="fin-trip-line" aria-expanded={moving === t.id} onClick={() => setMoving((m) => (m === t.id ? null : t.id))}>
            {line?.name || 'Other'} <ChevronDown size={12} />
          </button>
        ) : <span />}
        {moving === t.id && (
          <Select value={line?.id || ''} aria-label={`Line for ${t.title}`} onChange={(e) => { save({ on: { ...data.on, [t.id]: e.target.value } }); setMoving(null); }}>
            {data.lines.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            <option value="">Other</option>
          </Select>
        )}
      </li>
    );
  };

  return (
    <>
      <Card className="fin-card fin-trip-head">
        <div className="fin-hero-top">
          <div className="fin-hero-main">
            <span className="fin-trip-title">{trip.title}</span>
            <span className="fin-help">
              {[KINDS.find((k) => k.id === data.kind)?.label, tripDates(data), s.paidFrom[0] && `mostly ${s.paidFrom[0][0]}`].filter(Boolean).join(' · ')}
            </span>
          </div>
          <Button variant="outline" onClick={onEdit}><Pencil size={14} /> Edit plan</Button>
        </div>
        <div className="fin-flow">
          <Stat label="Planned" value={`MVR ${fmt(s.planned)}`} />
          <Stat label="Spent" value={`MVR ${fmt(s.spent)}`} />
          <Stat label={s.planned && s.left < 0 ? 'Over by' : 'Left'} value={s.planned ? `MVR ${fmt(Math.abs(s.left))}` : '—'} tone={!s.planned ? '' : s.left < 0 ? 'out' : 'in'} />
          <Stat label="A day there" value={s.days ? `MVR ${fmt(s.perDay)}` : '—'} sub={s.days ? `over ${s.days} day${s.days > 1 ? 's' : ''}` : ''} />
        </div>
        <Meter spent={s.spent} planned={s.planned} />
        {s.paidFrom.length > 1 && <p className="fin-help">Paid from {s.paidFrom.map(([n, v]) => `${n} ${fmt(v)}`).join(' · ')}</p>}
      </Card>

      <div className="fin-report-cols">
        <Card className="fin-card">
          <h2 className="fin-card-title">The plan <button type="button" className="fin-link" onClick={onEdit}>Edit</button></h2>
          <ul className="fin-plan">
            {s.lines.map((l) => (
              <li key={l.id}>
                <span className="fin-plan-top">
                  <strong>{l.name}</strong>
                  <span><b className={l.amount && l.spent > l.amount ? 'is-over' : ''}>{fmt(l.spent)}</b> of {fmt(l.amount)}</span>
                </span>
                <Meter spent={l.spent} planned={l.amount} />
              </li>
            ))}
            {s.other > 0 && <li><span className="fin-plan-top"><strong>Other</strong><span><b>{fmt(s.other)}</b> not on a line</span></span></li>}
          </ul>
        </Card>

        <Card className="fin-card">
          <h2 className="fin-card-title">What counts <button type="button" className="fin-link" onClick={() => setAdding(true)}>Add one</button></h2>
          <p className="fin-help">
            {data.from ? `Everything you spend from ${tripDates(data)} joins by itself. Untick what isn’t part of it, or add things paid before.` : 'Set its dates and what you spend on them joins by itself.'}
          </p>
          {s.inside.length + s.out.length === 0 ? <p className="fin-empty">Nothing yet.</p> : (
            <ul className="fin-trip-list">
              {s.inside.map((t) => row(t, true))}
              {s.out.map((t) => row(t, false))}
            </ul>
          )}
        </Card>
      </div>

      {adding && <AddSheet fin={fin} trip={trip} inside={s.inside} onClose={() => setAdding(false)} onAdd={(ids) => { save({ add: [...new Set([...(data.add || []), ...ids])], drop: (data.drop || []).filter((id) => !ids.includes(id)) }); setAdding(false); }} />}
      {open && <TxnSheet fin={fin} id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

const Stat = ({ label, value, sub, tone }) => (
  <span className={`fin-flow-item ${tone ? `is-${tone}` : ''}`}>
    <span className="fin-flow-l">{label}</span><span className="fin-flow-n">{value}</span>
    {sub ? <span className="fin-flow-s">{sub}</span> : null}
  </span>
);

/** Payments from other days (tickets, a deposit) to put in the trip. */
function AddSheet({ fin, inside, onAdd, onClose }) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState([]);
  const have = new Set(inside.map((t) => t.id));
  const want = q.trim().toLowerCase();
  const list = fin.txns.filter((t) => isSpend(t) && !have.has(t.id) && (!want || `${t.title} ${countedOf(t.data, fin.settings).value}`.toLowerCase().includes(want))).slice(0, 60);
  return (
    <Sheet open onClose={onClose} title="Add payments"
      footer={(<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!sel.length} onClick={() => onAdd(sel)}>Add {sel.length || ''}</Button></>)}>
      <label className="fin-search">
        <Search size={16} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search place or amount" aria-label="Search" />
        {q && <button type="button" aria-label="Clear search" onClick={() => setQ('')}><X size={15} /></button>}
      </label>
      <ul className="fin-ticks">
        {list.map((t) => (
          <li key={t.id}>
            <label>
              <input type="checkbox" checked={sel.includes(t.id)} onChange={() => setSel((x) => (x.includes(t.id) ? x.filter((i) => i !== t.id) : [...x, t.id]))} />
              <span className="fin-list-name">{t.title}<small>{shortDay(t.data.date)}{year(t.data.date)} · {accountName(t.data, fin.settings.accounts)}</small></span>
              <span className="fin-list-amt">{fmt(countedOf(t.data, fin.settings).value)}</span>
            </label>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

function TripSheet({ fin, existing, onClose, onSaved }) {
  const e = existing?.data || {};
  const [name, setName] = useState(existing?.title || '');
  const [kind, setKind] = useState(e.kind || 'travel');
  const [from, setFrom] = useState(e.from || '');
  const [to, setTo] = useState(e.to || '');
  const [lines, setLines] = useState(() => (e.lines || startLines('travel')).map((l) => ({ ...l, amount: l.amount ? String(l.amount) : '' })));
  const [touched, setTouched] = useState(!!existing);
  const [counting, setCounting] = useState(null);
  const [remove, setRemove] = useState(false);
  const cats = pickableFor('out').filter((c) => c.id !== 'other');
  const total = lines.reduce((n, l) => n + num(l.amount), 0);
  const ok = name.trim() && (!to || !from || to >= from);

  const pickKind = (k) => { setKind(k); if (!touched) setLines(startLines(k).map((l) => ({ ...l, amount: '' }))); };
  const edit = (id, patch) => { setTouched(true); setLines((x) => x.map((l) => (l.id === id ? { ...l, ...patch } : l))); };

  const save = async () => {
    if (!ok) return;
    const data = {
      ...e, kind, from: from || null, to: to || from || null,
      lines: lines.filter((l) => l.name.trim() || num(l.amount)).map((l) => ({ ...l, name: l.name.trim() || 'Other costs', amount: num(l.amount) })),
    };
    if (existing) await fin.repo.update(existing.id, { title: name.trim(), data });
    else {
      const rec = await fin.repo.create(TRIP, { title: name.trim(), data: { ...data, add: [], drop: [], on: {} } });
      if (rec?.id) onSaved(rec.id);
    }
    onClose();
  };

  return (
    <Sheet open onClose={onClose} title={existing ? 'Edit plan' : 'Plan something'}
      footer={(
        <>
          {existing && (remove
            ? <Button variant="danger" onClick={() => { fin.repo.softDelete(existing.id); onClose(); }}>Yes, delete</Button>
            : <Button variant="danger" onClick={() => setRemove(true)}>Delete</Button>)}
          <span style={{ flex: 1 }} />
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!ok} onClick={save}>{existing ? 'Save' : 'Add'}</Button>
        </>
      )}>
      <Field label="Name"><Input value={name} onChange={(ev) => setName(ev.target.value)} placeholder="Bangkok, December" autoFocus={!existing} /></Field>
      <div className="segmented fin-kind" role="radiogroup" aria-label="Kind of plan">
        {KINDS.map((k) => <button key={k.id} type="button" role="radio" aria-checked={kind === k.id} className={`segment ${kind === k.id ? 'is-on' : ''}`} onClick={() => pickKind(k.id)}>{k.label}</button>)}
      </div>
      <div className="fin-row-2">
        <Field label="From"><Input type="date" value={from} onChange={(ev) => { setFrom(ev.target.value); if (to && ev.target.value > to) setTo(ev.target.value); }} /></Field>
        <Field label="To"><Input type="date" value={to} min={from || undefined} onChange={(ev) => setTo(ev.target.value)} /></Field>
      </div>
      <span className="eyebrow">The plan (MVR)</span>
      <ul className="fin-plan-edit">
        {lines.map((l) => (
          <li key={l.id}>
            <Input aria-label="Line name" value={l.name} onChange={(ev) => edit(l.id, { name: ev.target.value })} placeholder="What for" />
            <Input aria-label={`Planned for ${l.name}`} inputMode="decimal" value={l.amount} onChange={(ev) => edit(l.id, { amount: ev.target.value })} placeholder="0" />
            <button type="button" className="icon-btn" aria-label={`Remove ${l.name}`} onClick={() => { setTouched(true); setLines((x) => x.filter((y) => y.id !== l.id)); }}><X size={15} /></button>
            <button type="button" className="fin-link fin-plan-cats" aria-expanded={counting === l.id} onClick={() => setCounting((c) => (c === l.id ? null : l.id))}>
              Takes: {(l.cats || []).map((c) => CAT[c]?.label).filter(Boolean).join(', ') || 'only what you put on it'}
            </button>
            {counting === l.id && (
              <span className="fin-q-picks fin-plan-picks">
                {cats.map((c) => {
                  const on = (l.cats || []).includes(c.id);
                  return <button key={c.id} type="button" className={`fin-q-pick ${on ? 'is-on' : ''}`} aria-pressed={on} onClick={() => edit(l.id, { cats: on ? l.cats.filter((x) => x !== c.id) : [...(l.cats || []), c.id] })}>{c.label}</button>;
                })}
              </span>
            )}
          </li>
        ))}
      </ul>
      <div className="fin-plan-foot">
        <Button size="sm" variant="outline" onClick={() => { setTouched(true); setLines((x) => [...x, { id: `l${Date.now().toString(36)}`, name: '', amount: '', cats: [] }]); }}><Plus size={14} /> Add a line</Button>
        <strong>MVR {signed(total)}</strong>
      </div>
    </Sheet>
  );
}
