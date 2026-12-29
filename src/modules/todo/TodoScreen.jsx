import { useEffect, useRef, useState } from 'react';
import { Navigate, useLocation, useSearchParams } from 'react-router-dom';
import {
  AlarmClock, AlertCircle, AlignLeft, BellRing, CalendarDays, CheckCircle2, CheckSquare, Clock3, Flag, Inbox, ListTodo, Repeat,
  SlidersHorizontal, X,
} from 'lucide-react';
import { useRepo } from '../../core/db/repo';
import { Button, Card, EmptyState } from '../../core/ui/components';
import { AddBar, Cards, ChipFilter, ItemCard, Section, Showing, Tiles } from '../../core/ui/kit';
import { WhenTray } from '../../core/ui/when';
import { NO_WHEN, whenIso, withTime, ymd } from '../../core/quickwhen';
import { dueLabel } from '../../core/dates';
import { describeRule } from './recurrence';
import { snoozedTo } from './act';
import {
  addDays, allItems, deleteItem, gone, group, itemFor, parseQuick, place, saveItem, setHigh, tagsOf, toggleItem, ymdOf,
} from './items';
import { DueSheet } from './DueSheet';
import { BLANK, TodoForm } from './TodoForm';
import './todo.css';

/** Old addresses (notifications already sent, the phone's shortcuts) open the same thing here. */
const SHOW = { overdue: 'late', scheduled: 'soon', anytime: 'any', someday: 'any' };
export function Moved() {
  const params = new URLSearchParams(useLocation().search);
  const show = params.get('show');
  if (SHOW[show]) params.set('show', SHOW[show]);
  const q = params.toString();
  return <Navigate to={`/todo${q ? `?${q}` : ''}`} replace />;
}

function dayHeading(day) {
  if (day === addDays(0)) return 'Today';
  if (day === addDays(1)) return 'Tomorrow';
  const d = new Date(`${day}T12:00`);
  return d.toLocaleDateString([], (d - new Date()) / 864e5 < 7
    ? { weekday: 'long', day: 'numeric', month: 'short' }
    : { weekday: 'short', day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}

const timeOf = (iso) => {
  const d = new Date(iso);
  return d.getHours() || d.getMinutes() ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : null;
};

/** `under`: the day it is listed under, so its line doesn't say it again. */
function TodoCard({ item, onOpen, under, picked }) {
  const repo = useRepo();
  const { late } = place(item);
  const rule = describeRule(item.rule);
  const until = !item.done && item.nextRec && snoozedTo(item.nextRec);
  const snoozed = until && until > new Date().toISOString() ? until : null;
  const next = item.next && (ymdOf(item.next) === under ? timeOf(item.next) : dueLabel(item.next));
  const due = item.due && ymdOf(item.due) !== under && !(late && item.next && ymdOf(item.next) === ymdOf(item.due));
  const missed = !item.done && item.next && gone(item.next);
  const steps = item.steps;
  const tag = item.tags[0];
  return (
    <div className={picked ? 'td-picked' : undefined}>
      <ItemCard
        tick={{ done: item.done, onToggle: () => toggleItem(repo, item), color: 'var(--accent-reminders)' }}
        done={item.done}
        late={!item.done && late}
        title={item.title}
        onOpen={onOpen}
        meta={(next || due || rule || snoozed || item.alarm || steps.length > 0 || tag || item.notes) && (
          <>
            {next && <span className={`kit-tag ${missed ? 'kit-when is-late' : 'kit-when'}`}>{timeOf(item.next) && <BellRing size={12} />}{next}</span>}
            {due && <span className={!item.done && late ? 'kit-when is-late' : 'kit-when'}>Due {dueLabel(item.due)}</span>}
            {snoozed && <span className="kit-tag"><Clock3 size={12} /> Again {dueLabel(snoozed)}</span>}
            {rule && <span className="kit-tag"><Repeat size={12} /> {rule}</span>}
            {item.alarm && <span className="kit-tag"><AlarmClock size={12} /> Alarm</span>}
            {steps.length > 0 && <span className="kit-tag"><ListTodo size={12} /> {steps.filter((s) => s.done).length}/{steps.length}</span>}
            {tag && <span className="kit-hash">#{tag}</span>}
            {item.notes && <span className="kit-tag td-details"><AlignLeft size={12} /> <span>{item.notes}</span></span>}
          </>
        )}
        actions={
          <button type="button" className={`kit-act ${item.high ? 'is-on' : ''}`} aria-pressed={item.high}
            aria-label={item.high ? 'Not important' : 'Important'} title={item.high ? 'Important' : 'Mark important'}
            onClick={() => setHigh(repo, item, !item.high)}>
            <Flag size={17} fill={item.high ? 'currentColor' : 'none'} />
          </button>
        }
      />
    </div>
  );
}

const TILES = [
  { id: 'today', label: 'Today', icon: CalendarDays, color: 'var(--accent-lists)' },
  { id: 'soon', label: 'Upcoming', icon: Clock3, color: 'var(--accent-stock)' },
  { id: 'late', label: 'Late', icon: AlertCircle, color: 'var(--out)' },
  { id: 'any', label: 'Anytime', icon: Inbox, color: 'var(--accent-converter)' },
  { id: 'high', label: 'Important', icon: Flag, color: 'var(--gold)' },
  { id: 'done', label: 'Done', icon: CheckCircle2, color: 'var(--muted)' },
];

/** From here on the form opens beside the list. */
const WIDE = '(min-width: 1180px)';
function useWide() {
  const [wide, setWide] = useState(() => window.matchMedia(WIDE).matches);
  useEffect(() => {
    const mq = window.matchMedia(WIDE);
    const on = () => setWide(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return wide;
}

const FREQS = ['', 'daily', 'weekly', 'monthly'];

/**
 * To do (v1.54): reminders and tasks in one list by day, tiles that filter it, and the add bar with
 * day, time, repeat and important. Items are composed from both kinds of record (items.js).
 */
export function TodoScreen() {
  const repo = useRepo();
  const wide = useWide();
  const form = useRef(null);
  const [editing, setEditing] = useState(undefined); // undefined closed, null new, else an item's id
  const [draft, setDraft] = useState('');
  const [when, setWhenState] = useState(NO_WHEN);
  const [freq, setFreq] = useState('');
  const [high, setHighState] = useState(false);
  const [tag, setTag] = useState(null);
  const [showDone, setShowDone] = useState(false);
  const setWhen = (w) => { setWhenState(freq ? withTime(w) : w); if (!w.day) setFreq(''); };
  const reset = () => { setDraft(''); setWhenState(NO_WHEN); setFreq(''); setHighState(false); };

  const [params, setParams] = useSearchParams();
  // ?due=<id> (its notification, or the bell) asks what to do with it; ?task= / ?open=<id> opens it.
  // They leave the address at once: closing a sheet steps Back, and an address still naming it would open it again.
  const [acting, setActing] = useState('');
  const [wanted, setWanted] = useState('');
  useEffect(() => {
    const due = params.get('due');
    const open = params.get('open') || params.get('task');
    if (!due && !open) return;
    const next = new URLSearchParams(params);
    ['due', 'open', 'task'].forEach((k) => next.delete(k));
    setParams(next, { replace: true });
    if (due) setActing(due); else setWanted(open);
  }, [params, setParams]);
  // Not here yet right after opening? It shows once the record arrives.
  const told = acting ? repo.get(acting) : null;
  const due = told && told.dueAt && !told.doneAt && !told.deletedAt ? told : null;
  const found = wanted ? itemFor(repo, repo.get(wanted)) : null;
  useEffect(() => { if (found) { setEditing(found.id); setWanted(''); } }, [found]);

  const filter = TILES.some((t) => t.id === params.get('show')) ? params.get('show') : null;
  const setFilter = (id) => {
    const next = new URLSearchParams(params);
    if (!id) next.delete('show'); else next.set('show', id);
    setParams(next, { replace: true });
  };

  const all = allItems(repo);
  const tags = tagsOf(all.filter((i) => !i.done || i.tags[0] === tag));
  const g = group(tag ? all.filter((i) => i.tags.includes(tag)) : all);
  const current = editing ? all.find((i) => i.id === editing) : null;
  // Deleted, or joined into another, on another device meanwhile.
  const showing = editing === null || !!current;

  /** What is being changed beside the list is kept when another takes its place. */
  const open = (id) => { form.current?.keep(); setEditing(id); };
  const quick = () => {
    const q = parseQuick(draft);
    return {
      ...BLANK, title: q.title, due: q.due, high: high || q.high, tags: q.tag ? [q.tag] : tag ? [tag] : [],
      when: whenIso(when), rule: freq ? { freq, interval: 1 } : null,
    };
  };
  const quickAdd = () => {
    const f = quick();
    if (!f.title) { open(null); return; }
    saveItem(repo, null, f);
    reset();
  };
  const repeat = () => {
    const next = FREQS[(FREQS.indexOf(freq) + 1) % FREQS.length];
    setFreq(next);
    if (next) setWhenState(withTime(when.day ? when : { day: ymd(new Date()), time: '' }));
  };

  const cards = (rows, under) => (
    <Cards>{rows.map((i) => <TodoCard key={i.id} item={i} under={under} picked={wide && i.id === editing} onOpen={() => open(i.id)} />)}</Cards>
  );
  const section = (label, rows, { tone, under } = {}) => rows.length > 0 && (
    <Section key={label} label={label} count={rows.length} tone={tone}>{cards(rows, under)}</Section>
  );
  const byDay = (days) => days.map(([d, rows]) => section(dayHeading(d), rows, { under: d }));
  const clearDone = () => g.done.forEach((i) => deleteItem(repo, i));

  let body;
  if (filter) {
    const rows = g[filter];
    body = rows.length === 0 ? <div className="kit-empty">Nothing here.</div> : filter === 'soon' ? byDay(g.days.filter(([d]) => d > addDays(0))) : (
      <>
        {filter === 'done' && <div className="td-tools"><Button size="sm" variant="quiet" onClick={clearDone}>Clear all done</Button></div>}
        {cards(filter === 'done' ? rows.slice(0, 100) : rows)}
      </>
    );
  } else if (!all.length) {
    body = (
      <Card>
        <EmptyState icon={CheckSquare} title="Nothing to do yet"
          body="Type it below, and pick a day or time if it needs one. You can add #tag, ! for important, or end with today / tomorrow." />
      </Card>
    );
  } else {
    body = (
      <>
        {!g.late.length && !g.days.length && !g.any.length && <div className="kit-empty">All clear.</div>}
        {section('Late', g.late, { tone: 'is-late' })}
        {byDay(g.days)}
        {section('Anytime', g.any)}
        {g.done.length > 0 && (
          <Section label="Done" count={g.done.length} folded={!showDone} onToggle={() => setShowDone((v) => !v)}>{cards(g.done.slice(0, 15))}</Section>
        )}
      </>
    );
  }

  return (
    <div className="page kit-page">
      <div className="page-head"><h1 className="page-title serif">To do</h1></div>

      {params.get('clock') === '0' && (
        <div className="rem-notice" role="status">
          <span>The phone didn't let Daybook open the Clock app, so set that alarm in Clock by hand. The reminder's own alarm still works.</span>
          <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => setParams({}, { replace: true })}><X size={16} /></button>
        </div>
      )}

      <Tiles tiles={TILES.map((t) => ({ ...t, count: g[t.id].length }))} value={filter} onChange={setFilter} />
      {filter && <Showing label={TILES.find((t) => t.id === filter).label.toLowerCase()} onClear={() => setFilter(null)} />}
      <ChipFilter items={tags} value={tag} onChange={setTag} format={(t) => `#${t}`} />

      {body}

      <AddBar value={draft} onChange={setDraft} onSubmit={quickAdd} placeholder="Add something to do"
        onMore={() => open(null)} moreIcon={SlidersHorizontal} moreLabel="Add with details" accent="var(--accent-reminders)" trayOpen={!!when.day || high}
        tray={(
          <WhenTray when={when} setWhen={setWhen} onMore={() => open(null)}>
            <button type="button" className={`when-pick ${freq ? 'is-on' : ''}`} onClick={repeat}><Repeat size={14} /> {freq ? describeRule({ freq }) : 'Repeat'}</button>
            <button type="button" className={`when-pick ${high ? 'is-on' : ''}`} aria-pressed={high} onClick={() => setHighState(!high)}><Flag size={14} /> Important</button>
            <button type="button" className="when-pick" onClick={() => open(null)}><ListTodo size={14} /> Steps</button>
          </WhenTray>
        )} />

      {due && !showing && (
        <DueSheet rec={due} item={itemFor(repo, due)} onDone={() => toggleItem(repo, itemFor(repo, due))}
          onClose={() => setActing('')} onEdit={() => { setActing(''); setEditing(itemFor(repo, due).id); }} />
      )}

      {showing && (
        <TodoForm key={editing || 'new'} item={current} initial={current ? undefined : quick()} panel={wide} handle={form}
          onClose={() => { setEditing(undefined); if (!current) reset(); }} />
      )}
    </div>
  );
}
