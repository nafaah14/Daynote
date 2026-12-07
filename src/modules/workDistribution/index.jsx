import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ClipboardList, Users, Plane, AlertCircle, ArrowUpDown, Crown, Share2, Plus, SlidersHorizontal, FileSpreadsheet,
} from 'lucide-react';
import { Button, Card, EmptyState, Input } from '../../core/ui/components';
import { Tiles, Section, Cards, ItemCard, AddBar, Avatar, Pill, ChipFilter } from '../../core/ui/kit';
import { PdfPreviewScreen } from '../../core/ui/PdfPreview';
import { allPeople, PERSON_TYPE, personFields } from '../../core/people';
import {
  STAFF_TYPE, TASK_TYPE, allocate, summarize, toPick, leaveStatus, rangeLabel, longDay, dayOf, addDays, daysBetween,
  holdings, newLineId,
} from './lib/allocation';
import { seedRecords } from './lib/seed';
import { useWorkDist, initial, setPick } from './data';
import {
  ArrangeSheet, PickSheet, TaskSheet, StaffSheet, AddStaffSheet, RelinkSheet, LeaveSheet,
} from './sheets';
import './workdist.css';

const PATH = '/work-distribution';

/* --------------------------------- load --------------------------------- */

/** Directory person for a sheet name: the one non-personal match by first-name word, else new. */
function loadSheet(repo) {
  const people = allPeople(repo).filter((p) => !p.data.personal);
  const extra = [];
  const personFor = (s) => {
    const hits = people.filter((p) => p.title.toLowerCase().split(/\s+/).includes(s.name.toLowerCase()));
    if (hits.length === 1) return hits[0];
    const p = repo.draft(PERSON_TYPE, { title: s.name, data: personFields({ designation: s.designation || '' }) });
    extra.push(p);
    return p;
  };
  const list = seedRecords({ draft: repo.draft, personFor, newLineId });
  return repo.bulkWrite([...extra, ...list]);
}

/* ------------------------------- task cards ------------------------------ */

function Who({ id, short, tone, onClick, label }) {
  return (
    <button type="button" className={`wd-who ${tone ? `is-${tone}` : ''}`} onClick={onClick}
      title={label}>
      {short(id)}
    </button>
  );
}

/** One line of a task as table cells: section · who does it · then (backups, or why it moved). */
function LineCells({ row, wd, onChangePrimary, onCover }) {
  const { line, how, who, primary, suggest } = row;
  const backups = (line.secondary || []).filter((id) => wd.byId.has(id));
  return (
    <div className={`wd-tline ${how !== 'primary' && primary ? `is-${how}` : ''}`}>
      <span className="wd-tc wd-tc-sec">
        {line.everyone
          ? null
          : line.section ? <span className="wd-sec">{line.section}</span> : <span className="wd-dash">–</span>}
      </span>
      <span className="wd-tc wd-tc-who">
        {!primary && <button type="button" className="wd-who is-empty" onClick={onChangePrimary}>Assign</button>}
        {primary && how === 'primary' && <Who id={primary} short={wd.short} onClick={onChangePrimary} label="Change who does this" />}
        {primary && how !== 'primary' && (who
          ? <Who id={who} short={wd.short} tone={how} onClick={onCover} label="Change who covers" />
          : <button type="button" className="wd-who is-open" onClick={onCover}>Pick{suggest && <span className="wd-suggest">{` · ${wd.short(suggest)}?`}</span>}</button>)}
      </span>
      <span className="wd-tc wd-tc-then">
        {line.everyone && how === 'primary'
          ? null
          : how === 'primary' || !primary
          ? (backups.length ? backups.map((id) => wd.short(id)).join(', ') : <span className="wd-dash">–</span>)
          : (
            <>
              <button type="button" className="wd-away-name" onClick={onChangePrimary} title="Change who does this normally">{wd.short(primary)}</button>
              {' on leave'}{who ? ` · ${how === 'secondary' ? 'secondary' : 'covering'}` : ''}
            </>
          )}
      </span>
    </div>
  );
}

function TaskTable({ tasks, byTask, wd, onEdit, onChangePrimary, onCover }) {
  return (
    <div className="wd-table-scroll">
    <div className="wd-table" role="table" aria-label="Tasks">
      <div className="wd-trow wd-thead" role="row">
        <span className="wd-tc wd-tc-no">#</span>
        <span className="wd-tc wd-tc-task">Task</span>
        <div className="wd-tlines">
          <div className="wd-tline">
            <span className="wd-tc wd-tc-sec">Section</span>
            <span className="wd-tc wd-tc-who">Does it</span>
            <span className="wd-tc wd-tc-then">Then</span>
          </div>
        </div>
        <span className="wd-tc wd-tc-rem">Remarks</span>
      </div>
      {tasks.map((t) => (
        <div key={t.id} className="wd-trow" role="row">
          <span className="wd-tc wd-tc-no">{t.data.no}</span>
          <span className="wd-tc wd-tc-task">
            <button type="button" className="wd-task-title" onClick={() => onEdit(t)}>{t.title}</button>
          </span>
          <div className="wd-tlines">
            {byTask.get(t.id).map((r) => (
              <LineCells key={r.key} row={r} wd={wd} onChangePrimary={() => onChangePrimary(r)} onCover={() => onCover(r)} />
            ))}
          </div>
          <span className="wd-tc wd-tc-rem">
            {[t.data.everyone && `All should know · ${wd.short(byTask.get(t.id)[0]?.primary)} leads`, t.notes].filter(Boolean).join('. ')}
          </span>
        </div>
      ))}
    </div>
    </div>
  );
}

/* ------------------------------ by person ------------------------------- */

const lineLabel = (r) => `${r.task.title}${r.line.section ? ` · ${r.line.section}` : ''}`;

function PersonSummary({ people, wd, leaves, day, onOpen }) {
  return (
    <div className="wd-people">
      {people.map((p) => {
        const rec = wd.byId.get(p.id);
        const leave = p.away ? leaves.find((l) => l.data.staff === p.id && l.data.from <= day && day <= (l.data.to || l.data.from)) : null;
        const doing = [...p.own, ...p.covering].sort((a, b) => (a.task.data.no || 0) - (b.task.data.no || 0));
        return (
          <div key={p.id} className={`wd-person-card ${p.away ? 'is-away' : ''}`}>
            <button type="button" className="wd-pc-head" onClick={() => onOpen(rec)}>
              <Avatar color={p.away ? 'var(--accent-stock)' : 'var(--accent-workdist)'}>{initial(wd.short(p.id))}</Avatar>
              <span className="wd-pc-name">
                <strong>{wd.short(p.id)}{rec?.data.lead && <Crown size={13} className="wd-crown" />}</strong>
                {wd.full(p.id) && wd.full(p.id) !== wd.short(p.id) && <small>{wd.full(p.id)}</small>}
              </span>
              {p.away
                ? <Pill tone="gold">Leave{leave ? ` to ${rangeLabel(leave.data.to)}` : ''}</Pill>
                : <Pill tone="in">In</Pill>}
            </button>
            <div className="wd-pc-stats">
              <span><b>{p.own.length}</b> primary</span>
              {p.covering.length > 0 && <span className="is-cover"><b>{p.covering.length}</b> covering</span>}
              <span><b>{p.secondary.length}</b> secondary</span>
            </div>
            {p.away ? (
              p.handedOver.length > 0 && (
                <ul className="wd-pc-list">
                  {p.handedOver.map((r) => (
                    <li key={r.key}>
                      <span className="wd-pc-no">{r.task.data.no}</span>
                      <span className="wd-pc-task">{lineLabel(r)}</span>
                      <span className={`wd-pc-tag ${r.who ? 'is-cover' : 'is-open'}`}>{r.who ? `→ ${wd.short(r.who)}` : 'to pick'}</span>
                    </li>
                  ))}
                </ul>
              )
            ) : (
              <ul className="wd-pc-list">
                {!doing.length && <li className="wd-pc-none">No primary tasks</li>}
                {doing.map((r) => (
                  <li key={r.key}>
                    <span className="wd-pc-no">{r.task.data.no}</span>
                    <span className="wd-pc-task">{lineLabel(r)}</span>
                    {r.how !== 'primary' && <span className="wd-pc-tag is-cover">for {wd.short(r.primary)}</span>}
                    {r.line.everyone && <span className="wd-pc-tag is-all">Everyone</span>}
                  </li>
                ))}
              </ul>
            )}
            {!p.away && p.secondary.length > 0 && (
              <p className="wd-pc-sec"><span>Secondary:</span> {p.secondary.map(lineLabel).join(', ')}</p>
            )}
          </div>
        );
      })}
    </div>
  );
}

/* --------------------------------- screen -------------------------------- */

const VIEWS = [
  { id: 'tasks', label: 'Tasks', icon: ClipboardList, color: 'var(--accent-workdist)' },
  { id: 'staff', label: 'Staff in', icon: Users, color: 'var(--accent-lists)' },
  { id: 'leave', label: 'Leave', icon: Plane, color: 'var(--accent-stock)' },
  { id: 'pick', label: 'To pick', icon: AlertCircle, color: 'var(--out)' },
];

export function WorkDistScreen() {
  const wd = useWorkDist();
  const { repo, staff, tasks, leaves } = wd;
  const today = dayOf();
  const [params, setParams] = useSearchParams();
  const view = params.get('view') || 'tasks';
  const setView = (id) => setParams(id && id !== 'tasks' ? { view: id } : {}, { replace: true });

  const [day, setDay] = useState(today);
  const [who, setWho] = useState(null);
  const mode = params.get('by') === 'person' ? 'person' : 'task';
  const setMode = (m) => {
    const next = new URLSearchParams(params);
    if (m === 'person') next.set('by', 'person'); else next.delete('by');
    setParams(next, { replace: true });
  };
  const [text, setText] = useState('');
  const [sheet, setSheet] = useState(null); // { kind, ...props }
  const [loading, setLoading] = useState(false);
  const [pdf, setPdf] = useState(undefined); // undefined = closed, null = making it
  const close = () => setSheet(null);

  // ?new=1 (quick action) opens Add leave.
  useEffect(() => {
    if (params.get('new') !== '1') return;
    setSheet({ kind: 'leave' });
    const next = new URLSearchParams(params);
    next.delete('new');
    setParams(next, { replace: true });
  }, [params, setParams]);

  const alloc = allocate({ staff, tasks, leaves, day });
  const awayToday = allocate({ staff, tasks, leaves, day: today }).away;
  const pick = toPick({ staff, tasks, leaves, today });
  const pickCount = pick.reduce((n, p) => n + p.lines.length, 0);
  const activeLeave = leaves.filter((l) => leaveStatus(l, today) !== 'past');

  const tiles = VIEWS.map((v) => ({
    ...v,
    sticky: true,
    count: v.id === 'tasks' ? tasks.length
      : v.id === 'staff' ? `${staff.length - awayToday.size}/${staff.length}`
        : v.id === 'leave' ? activeLeave.length : pickCount,
  }));

  /* ---- actions ---- */
  const changePrimary = (r) => {
    if (r.line.everyone) {
      setSheet({
        kind: 'pick',
        title: r.task.title,
        hint: 'Every staff member should know this task. Who leads it? This changes the standing allocation — for leave, use Add leave.',
        current: r.primary,
        onPick: (id) => repo.update(r.task.id, { data: { ...r.task.data, primary: id || null } }),
      });
      return;
    }
    setSheet({
      kind: 'pick',
      title: `${r.task.title}${r.line.section ? ` · ${r.line.section}` : ''}`,
      hint: 'Who does this normally? This changes the standing allocation — for leave, use Add leave.',
      current: r.primary,
      onPick: (id) => repo.update(r.task.id, {
        data: {
          ...r.task.data,
          lines: r.task.data.lines.map((l) => (l.id === r.line.id ? { ...l, primary: id, secondary: (l.secondary || []).filter((x) => x !== id) } : l)),
        },
      }),
    });
  };
  const cover = (r, leave = r.leave) => {
    if (!leave) return;
    setSheet({
      kind: 'pick',
      title: `${r.task.title}${r.line.section ? ` · ${r.line.section}` : ''}`,
      hint: `Who does it while ${wd.short(leave.data.staff)} is away (${rangeLabel(leave.data.from, leave.data.to)})? Only for this leave.`,
      from: leave.data.from < today ? today : leave.data.from,
      to: leave.data.to,
      current: leave.data.picks?.[r.key],
      suggest: r.suggest,
      exclude: [leave.data.staff],
      clearLabel: 'Back to the secondary',
      onPick: (id) => setPick(repo, leave, r.key, id),
    });
  };
  const quickAdd = () => {
    const title = text.trim();
    if (view === 'staff') { setSheet({ kind: 'addStaff', initialQuery: title }); setText(''); return; }
    if (!title) { setSheet({ kind: 'task' }); return; }
    repo.create(TASK_TYPE, {
      title,
      data: { no: Math.max(0, ...tasks.map((t) => t.data.no || 0)) + 1, everyone: false, lines: [{ id: newLineId(), section: '', primary: null, secondary: [] }] },
    });
    setText('');
  };
  const load = async () => {
    setLoading(true);
    try { await loadSheet(repo); } finally { setLoading(false); }
  };

  const [pdfParts, setPdfParts] = useState('both');
  const [pdfArgs, setPdfArgs] = useState(null); // what the open preview was made from
  const pdfName = `${pdfParts === 'people' ? 'work-summary' : 'work-distribution'}-${day}${who && pdfParts !== 'people' ? `-${wd.short(who).toLowerCase()}` : ''}.pdf`;
  const sharePdf = async (groups, away, parts = pdfParts) => {
    setPdf(null);
    setPdfArgs({ groups, away });
    const { shareRows, summaryRows, distributionPdf } = await import('./lib/share');
    setPdf(distributionPdf({
      title: 'Admin Works Distribution',
      dayText: new Date(`${day}T12:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
      filterText: who ? `${wd.short(who)}'s tasks` : '',
      away: away.map(({ id, leave }) => `${wd.short(id)}${leave ? ` (to ${rangeLabel(leave.data.to)})` : ''}`),
      groups: shareRows(groups, wd.short),
      people: summaryRows(summarize({ staff, rows: alloc.rows, away: alloc.away }), wd, leaves, day),
      parts,
    }));
  };
  const file = pdf ? new File([pdf], pdfName, { type: 'application/pdf' }) : null;
  const canShare = !!file && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });
  const shareFile = async () => {
    try { await navigator.share({ files: [file], title: 'Admin Works Distribution' }); } catch { /* cancelled */ }
  };

  /* ---- views ---- */
  let body;
  if (!tasks.length && !staff.length) {
    body = (
      <Card className="wd-empty">
        <EmptyState icon={ClipboardList} title="No admin work set up yet"
          body="Load the Admin Works Distribution sheet (4 staff, 23 tasks), or add staff and tasks yourself."
          action={<Button variant="primary" onClick={load} disabled={loading}><FileSpreadsheet size={16} /> {loading ? 'Loading…' : 'Load the sheet'}</Button>} />
      </Card>
    );
  } else if (view === 'staff') {
    body = (
      <Section label="Admin staff" count={staff.length}>
        <Cards>
          {staff.map((s) => {
            const h = holdings(tasks, s.id, wd.lead);
            const lv = leaves.find((l) => l.data.staff === s.id && leaveStatus(l, today) === 'now');
            return (
              <ItemCard key={s.id}
                lead={<Avatar color="var(--accent-workdist)">{initial(wd.short(s.id))}</Avatar>}
                title={<span className="wd-staff-title">{wd.short(s.id)}{s.data.lead && <Crown size={14} className="wd-crown" />}</span>}
                meta={`${wd.full(s.id)} · ${h.primary.length} primary · ${h.secondary.length} secondary · ${alloc.load.get(s.id) || 0} on ${day === today ? 'today' : longDay(day)}`}
                onOpen={() => setSheet({ kind: 'staff', staffRec: s })}
                actions={lv ? <Pill tone="gold">Leave to {rangeLabel(lv.data.to)}</Pill> : <Pill tone="in">In</Pill>} />
            );
          })}
        </Cards>
      </Section>
    );
  } else if (view === 'leave') {
    const groups = ['now', 'upcoming', 'past'].map((st) => ({
      st, list: leaves.filter((l) => leaveStatus(l, today) === st).sort((a, b) => (st === 'past' ? b.data.from.localeCompare(a.data.from) : a.data.from.localeCompare(b.data.from))),
    }));
    const label = { now: 'On leave now', upcoming: 'Coming up', past: 'Past' };
    body = (
      <>
        <div className="wd-toolbar"><Button variant="primary" onClick={() => setSheet({ kind: 'leave' })}><Plus size={16} /> Add leave</Button></div>
        {!leaves.length && <div className="kit-empty">No leave yet. Add one and the cover is worked out for you.</div>}
        {groups.map(({ st, list }) => list.length > 0 && (
          <Section key={st} label={label[st]} count={list.length}>
            <Cards>
              {list.slice(0, st === 'past' ? 30 : undefined).map((l) => {
                const open = pick.find((p) => p.leave.id === l.id)?.lines.length || 0;
                const n = daysBetween(l.data.from, l.data.to || l.data.from).length;
                return (
                  <ItemCard key={l.id} done={st === 'past'}
                    lead={<Avatar color="var(--accent-stock)">{initial(wd.short(l.data.staff))}</Avatar>}
                    title={`${wd.short(l.data.staff)} · ${l.data.kind || 'Leave'}`}
                    meta={`${rangeLabel(l.data.from, l.data.to)} · ${n} day${n === 1 ? '' : 's'}${l.notes ? ` · ${l.notes}` : ''}`}
                    onOpen={() => setSheet({ kind: 'leave', existing: l })}
                    actions={open ? <Pill tone="out">{open} to pick</Pill> : st !== 'past' ? <Pill tone="in">Covered</Pill> : null} />
                );
              })}
            </Cards>
          </Section>
        ))}
      </>
    );
  } else if (view === 'pick') {
    body = !pick.length ? <div className="kit-empty">Nothing to pick — every task is covered.</div> : pick.map(({ leave, lines }) => (
      <Section key={leave.id} label={`${wd.short(leave.data.staff)} · ${rangeLabel(leave.data.from, leave.data.to)}`} count={lines.length}
        right={<Button size="sm" onClick={() => setSheet({ kind: 'leave', existing: leave })}>Open</Button>}>
        <Cards>
          {lines.map((p) => {
            const open = p.runs.find((r) => r.how === 'open');
            const days = p.runs.filter((r) => r.how === 'open');
            const whole = p.runs.length === 1;
            const row = { task: p.task, line: p.line, key: p.key, suggest: open.suggest };
            return (
              <ItemCard key={p.key}
                title={`${p.task.title}${p.line.section ? ` · ${p.line.section}` : ''}`}
                meta={`${(p.line.secondary || []).length ? 'Secondary away too' : 'No secondary'}${whole ? '' : ` · ${days.map((r) => rangeLabel(r.from, r.to)).join(', ')}`}`}
                actions={<span className="wd-pick-actions">
                  {open.suggest && <Button size="sm" variant="primary" onClick={() => setPick(repo, leave, p.key, open.suggest)}>Give to {wd.short(open.suggest)}</Button>}
                  <Button size="sm" onClick={() => cover(row, leave)}>Choose</Button>
                </span>} />
            );
          })}
        </Cards>
      </Section>
    ));
  } else {
    const away = [...alloc.away].map((id) => ({ id, leave: leaves.find((l) => l.data.staff === id && l.data.from <= day && day <= l.data.to) }));
    const byTask = new Map();
    for (const r of alloc.rows) {
      if (who && r.who !== who && r.primary !== who) continue;
      if (!byTask.has(r.task.id)) byTask.set(r.task.id, []);
      byTask.get(r.task.id).push(r);
    }
    const shown = tasks.filter((t) => byTask.has(t.id));
    body = (
      <>
        <div className="wd-daybar">
          <button type="button" className={`kit-chip ${day === today ? 'is-on' : ''}`} onClick={() => setDay(today)}>Today</button>
          <button type="button" className={`kit-chip ${day === addDays(today, 1) ? 'is-on' : ''}`} onClick={() => setDay(addDays(today, 1))}>Tomorrow</button>
          <Input type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} aria-label="Day" className="input wd-date" />
          {day !== today && day !== addDays(today, 1) && <span className="wd-daylabel">{longDay(day)}</span>}
          <span className="wd-share">
            <Button size="sm" disabled={!shown.length} aria-label="Share as PDF"
              onClick={() => sharePdf(shown.map((t) => ({ task: t, rows: byTask.get(t.id) })), away)}>
              <Share2 size={15} /><span className="wd-share-text">Share</span>
            </Button>
          </span>
        </div>
        {away.length > 0 && (
          <div className="wd-away">
            <Plane size={15} />
            <span>On leave {day === today ? 'today' : longDay(day)}: {away.map(({ id, leave }, i) => (
              <span key={id}>{i > 0 && ', '}
                <button type="button" className="wd-link" onClick={() => leave && setSheet({ kind: 'leave', existing: leave })}>
                  {wd.short(id)}{leave ? ` (to ${rangeLabel(leave.data.to)})` : ''}
                </button>
              </span>
            ))}</span>
          </div>
        )}
        <div className="wd-modebar">
          <div className="segmented wd-mode" role="radiogroup" aria-label="Show">
            {[['task', 'By task'], ['person', 'By person']].map(([id, label]) => (
              <button key={id} type="button" role="radio" aria-checked={mode === id} className={`segment ${mode === id ? 'is-on' : ''}`}
                onClick={() => setMode(id)}>{label}</button>
            ))}
          </div>
          {mode === 'task' && (
            <Button size="sm" onClick={() => setSheet({ kind: 'arrange' })} aria-label="Arrange tasks">
              <ArrowUpDown size={15} /><span className="wd-share-text">Arrange</span>
            </Button>
          )}
        </div>
        {mode === 'person' ? (
          <PersonSummary people={summarize({ staff, rows: alloc.rows, away: alloc.away })} wd={wd} leaves={leaves} day={day}
            onOpen={(s) => setSheet({ kind: 'staff', staffRec: s })} />
        ) : (
          <>
            <ChipFilter items={staff.map((s) => s.id)} value={who} onChange={setWho} allLabel="Everyone" format={wd.short} />
            {!shown.length ? <div className="kit-empty">Nothing for {wd.short(who)}.</div> : (
              <TaskTable tasks={shown} byTask={byTask} wd={wd}
                onEdit={(t) => setSheet({ kind: 'task', existing: t })}
                onChangePrimary={changePrimary} onCover={(r) => cover(r)} />
            )}
          </>
        )}
      </>
    );
  }

  const showAddBar = (tasks.length > 0 || staff.length > 0) && (view === 'tasks' || view === 'staff');

  return (
    <div className="page kit-page wd-page">
      <div className="page-head">
        <h1 className="page-title serif">Work Distribution</h1>
      </div>

      <Tiles tiles={tiles} value={view} onChange={(id) => setView(id || 'tasks')} cols={4} label="View" />

      {body}

      {showAddBar && (
        <AddBar value={text} onChange={setText} onSubmit={quickAdd}
          placeholder={view === 'staff' ? 'Add staff — find in Directory' : 'Add a task'}
          onMore={() => (view === 'staff' ? setSheet({ kind: 'addStaff', initialQuery: text }) : setSheet({ kind: 'task', initialTitle: text }))}
          moreIcon={view === 'staff' ? Plus : SlidersHorizontal} moreLabel={view === 'staff' ? 'Add staff' : 'Add with details'}
          accent="var(--accent-workdist)" />
      )}

      {pdf !== undefined && (
        <PdfPreviewScreen title="Work Distribution" blob={pdf} fileName={pdfName} onClose={() => setPdf(undefined)}
          extraHeader={canShare && <Button size="sm" onClick={shareFile}><Share2 size={14} /> Share</Button>}
          subHeader={(
            <div className="wd-pdf-parts">
              <div className="segmented" role="radiogroup" aria-label="What to include">
                {[['both', 'Both'], ['tasks', 'Work distribution'], ['people', 'Summary by person']].map(([id, label]) => (
                  <button key={id} type="button" role="radio" aria-checked={pdfParts === id}
                    className={`segment ${pdfParts === id ? 'is-on' : ''}`} disabled={!pdf && pdfParts !== id}
                    onClick={() => { if (id === pdfParts || !pdfArgs) return; setPdfParts(id); sharePdf(pdfArgs.groups, pdfArgs.away, id); }}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )} />
      )}
      {sheet?.kind === 'arrange' && <ArrangeSheet onClose={close} />}
      {sheet?.kind === 'pick' && <PickSheet {...sheet} onClose={close} />}
      {sheet?.kind === 'task' && <TaskSheet existing={sheet.existing} initialTitle={sheet.initialTitle} onClose={() => { close(); if (!sheet.existing) setText(''); }} />}
      {sheet?.kind === 'addStaff' && <AddStaffSheet initialQuery={sheet.initialQuery} onClose={close} />}
      {sheet?.kind === 'staff' && (
        <StaffSheet staffRec={repo.get(sheet.staffRec.id) || sheet.staffRec} onClose={close}
          onAddLeave={(id) => setSheet({ kind: 'leave', presetStaff: id })}
          onRelink={() => setSheet({ kind: 'relink', staffRec: sheet.staffRec })} />
      )}
      {sheet?.kind === 'relink' && <RelinkSheet staffRec={sheet.staffRec} onClose={() => setSheet({ kind: 'staff', staffRec: sheet.staffRec })} />}
      {sheet?.kind === 'leave' && <LeaveSheet existing={sheet.existing} presetStaff={sheet.presetStaff} onClose={close} />}
    </div>
  );
}

/* -------------------------------- manifest ------------------------------- */

export default {
  id: 'workdist',
  title: 'Work Distribution',
  icon: ClipboardList,
  accent: 'var(--accent-workdist)',
  tier: 'integrated',
  routes: [{ path: PATH, element: <WorkDistScreen /> }],

  renderRef: (record) => <span className="ref-chip">{record.title}</span>,

  search: ({ repo }, q) => [
    ...repo.query({ type: TASK_TYPE })
      .filter((t) => t.title.toLowerCase().includes(q) || (t.notes || '').toLowerCase().includes(q))
      .map((t) => ({ id: t.id, title: t.title, sub: 'Work Distribution · task', to: PATH })),
    ...repo.query({ type: STAFF_TYPE })
      .filter((s) => (s.data.short || '').toLowerCase().includes(q) || s.title.toLowerCase().includes(q))
      .map((s) => ({ id: s.id, title: s.data.short || s.title, sub: 'Work Distribution · admin staff', to: `${PATH}?view=staff` })),
  ],

  quickActions: [
    { id: 'workdist-leave', label: 'Admin staff leave', icon: Plane, to: `${PATH}?view=leave&new=1` },
  ],
};
