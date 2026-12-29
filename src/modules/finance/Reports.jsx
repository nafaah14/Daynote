import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Download, X, Search, BookmarkPlus, SlidersHorizontal } from 'lucide-react';
import { Card, Sheet, Button, Field, Input, Select, EmptyState } from '../../core/ui/components';
import { pickableFor, merchantKey, CAT } from './categories';
import { countedOf, fmt, fmtShort, shortDay, dayLabel, monthLabel, catOf } from './money';
import { nowParts } from './balance';
import { METHODS } from './quick';
import { saveSettings } from './store';
import { EMPTY, WHENS, GROUPS_BY, select, group, totals, chart, rangeOf, exportRows, accountName } from './report';
import { TxnSheet } from './Txn';
import { members } from './tripmath';
import { CatBadge, Amount } from './ui';

const PAGE = 50;
const KEY = 'daybook.finance.report';
const lastView = () => { try { const v = JSON.parse(sessionStorage.getItem(KEY)); return { f: { ...EMPTY, ...v.f }, by: v.by }; } catch { return { f: EMPTY, by: 'month' }; } };

/**
 * Reports. The choices stay while the app is open (not in the URL: a sheet's Back step would
 * undo them); the ones you save are kept with Finance's settings.
 */
export default function Reports({ fin }) {
  const [view, setView] = useState(lastView);
  useEffect(() => { try { sessionStorage.setItem(KEY, JSON.stringify(view)); } catch { /* ignore */ } }, [view]);
  const { f } = view;
  const by = GROUPS_BY.some((g) => g.id === view.by) ? view.by : 'month';
  const set = (patch, nextBy) => setView((v) => ({ f: { ...v.f, ...patch }, by: nextBy || v.by }));
  const today = nowParts().date;
  const ctx = fin.settings.accounts;
  const [pick, setPick] = useState(null); // which filter sheet is open
  const [open, setOpen] = useState(null);
  const [shown, setShown] = useState(PAGE);
  // Folded on a phone, with what's on in one line.
  const [showFilters, setShowFilters] = useState(false);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const saved = fin.settings.reports;

  const trip = f.trip && fin.trips.find((t) => t.id === f.trip);
  const list = useMemo(() => {
    const all = select(fin.txns, f, fin.settings, today);
    if (!trip) return all;
    const ids = new Set(members(trip, fin.txns).inside.map((t) => t.id));
    return all.filter((t) => ids.has(t.id));
  }, [fin, f, today, trip]);
  const rows = useMemo(() => group(list, by, fin.settings), [list, by, fin]);
  const sum = useMemo(() => totals(list, f, fin.settings, today), [list, fin, f, today]);
  const series = useMemo(() => chart(list, f, fin.settings, today), [list, fin, f, today]);
  const places = useMemo(() => {
    const m = new Map();
    fin.txns.forEach((t) => { const k = merchantKey(t.title); if (k && !m.has(k)) m.set(k, t.title); });
    return [...m.entries()].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label));
  }, [fin]);

  const [from, to] = rangeOf(f, today);
  const whenText = f.when === 'custom' ? `${from ? shortDay(from) : 'start'} to ${to ? shortDay(to) : 'today'}` : WHENS.find((w) => w.id === f.when)?.label;
  const many = (sel, items, all, one) => (!sel.length ? all : sel.length === 1 ? items.find((i) => i.id === sel[0])?.label || one : `${sel.length} ${one}`);
  const accountItems = ctx.list.map((a) => ({ id: a.key, label: a.name }));
  const catItems = pickableFor(f.dir).map((c) => ({ id: c.id, label: c.label }));

  const filters = [
    { id: 'when', label: 'When', value: whenText, on: f.when !== EMPTY.when },
    { id: 'places', label: 'Places', value: many(f.places, places, 'All places', 'places'), on: f.places.length },
    { id: 'accounts', label: 'Accounts', value: many(f.accounts, accountItems, 'All accounts', 'accounts'), on: f.accounts.length },
    { id: 'cats', label: 'Category', value: many(f.cats, catItems, 'All', 'categories'), on: f.cats.length },
    { id: 'where', label: 'Where', value: f.where === 'intl' ? 'International' : f.where === 'local' ? 'Local' : 'Anywhere', on: f.where !== 'all' },
    ...(fin.trips.length ? [{ id: 'trip', label: 'Trip', value: trip?.title || 'Any', on: !!trip }] : []),
    { id: 'more', label: 'How and amount', value: [f.method && METHODS.find((m) => m.id === f.method)?.label, f.min && `over ${f.min}`, f.max && `under ${f.max}`].filter(Boolean).join(', ') || 'Any', on: f.method || f.min || f.max },
  ];
  const on = filters.filter((x) => x.on);
  const dirty = JSON.stringify(f) !== JSON.stringify({ ...EMPTY, dir: f.dir });

  const saveReport = () => {
    const n = name.trim();
    if (!n) return;
    saveSettings(fin, { reports: [...saved.filter((r) => r.name !== n), { name: n, f, by }] });
    setNaming(false);
    setName('');
  };

  // Tapping a row narrows to it (a month opens that month's days; a place, category, account the list).
  const drill = (row) => {
    if (by === 'month') set({ when: 'custom', from: `${row.key}-01`, to: `${row.key}-31` }, 'day');
    else if (by === 'day') set({ when: 'custom', from: row.key, to: row.key }, 'place');
    else if (by === 'place') set({ places: [row.key] }, 'month');
    else if (by === 'category') set({ cats: [row.key] }, 'place');
    else if (by === 'account' && row.key !== 'none') set({ accounts: [row.key] }, 'category');
    else if (by === 'method' && METHODS.some((m) => m.id === row.key)) set({ method: row.key }, 'place');
  };

  const download = async () => {
    setBusy(true);
    try {
      const { default: ExcelJS } = await import('exceljs');
      const book = new ExcelJS.Workbook();
      const s = book.addWorksheet('Summary');
      s.columns = [{ header: GROUPS_BY.find((g) => g.id === by).label, key: 'label', width: 34 }, { header: 'Times', key: 'count', width: 10 }, { header: 'Average MVR', key: 'avg', width: 16 }, { header: 'Total MVR', key: 'total', width: 16 }];
      rows.forEach((r) => s.addRow(r));
      s.addRow({ label: 'Total', count: sum.count, avg: sum.count ? sum.total / sum.count : 0, total: sum.total });
      const t = book.addWorksheet('Transactions');
      t.columns = [['Date', 'date', 12], ['Place', 'place', 34], ['Category', 'category', 22], ['Account', 'account', 18], ['How', 'how', 10], ['Currency', 'currency', 10], ['Amount', 'amount', 14], ['MVR', 'mvr', 14], ['Note', 'note', 30]]
        .map(([header, key, width]) => ({ header, key, width }));
      exportRows(list, fin.settings).forEach((r) => t.addRow(r));
      [s, t].forEach((w) => { w.getRow(1).font = { bold: true }; w.eachRow((r) => r.eachCell((c) => { if (typeof c.value === 'number') c.numFmt = '#,##0.00'; })); });
      const url = URL.createObjectURL(new Blob([await book.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `finance-report-${today}.xlsx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } finally {
      setBusy(false);
    }
  };

  const verb = f.dir === 'in' ? 'Came in' : 'Spent';
  return (
    <div className="fin-reports">
      <div className="fin-saved">
        {saved.map((r) => (
          <span key={r.name} className="fin-saved-chip">
            <button type="button" onClick={() => set({ ...r.f }, r.by)}>{r.name}</button>
            <button type="button" aria-label={`Remove the saved report ${r.name}`} onClick={() => saveSettings(fin, { reports: saved.filter((x) => x.name !== r.name) })}><X size={13} /></button>
          </span>
        ))}
        <Button size="sm" variant="outline" onClick={() => setNaming(true)}><BookmarkPlus size={14} /> Save this report</Button>
      </div>

      <Card className="fin-card">
        <div className="segmented fin-dir" role="radiogroup" aria-label="Which money">
          {[['out', 'Spending'], ['in', 'Money in']].map(([id, label]) => (
            <button key={id} type="button" role="radio" aria-checked={f.dir === id} className={`segment ${f.dir === id ? 'is-on' : ''}`} onClick={() => set({ dir: id, cats: [] })}>{label}</button>
          ))}
        </div>
        <div className={`fin-filter-grid ${showFilters ? 'is-open' : ''}`}>
          {filters.map((x) => (
            <button key={x.id} type="button" className={`fin-filter ${x.on ? 'is-on' : ''}`} onClick={() => setPick(x.id)}>
              <span>{x.label}</span>
              <strong>{x.value}<ChevronDown size={13} /></strong>
            </button>
          ))}
        </div>
        <div className="fin-find">
        <label className="fin-search">
          <Search size={16} />
          <input value={f.q} onChange={(e) => set({ q: e.target.value })} placeholder="Search place or note" aria-label="Search" />
          {f.q && <button type="button" aria-label="Clear search" onClick={() => set({ q: '' })}><X size={15} /></button>}
        </label>
        <button type="button" className={`fin-filter-btn ${on.length ? 'is-on' : ''}`} aria-expanded={showFilters} onClick={() => setShowFilters((x) => !x)}>
          <SlidersHorizontal size={15} /> {showFilters ? 'Hide' : 'Filters'}{on.length > 0 && <span className="fin-filter-n">{on.length}</span>}
        </button>
        </div>
        <div className="fin-report-tools">
          <span className="fin-report-now">{[whenText, ...on.filter((x) => x.id !== 'when').map((x) => x.value)].join(' · ')}</span>
          {dirty && <button type="button" className="fin-link" onClick={() => set({ ...EMPTY, dir: f.dir })}>Clear filters</button>}
          <Button size="sm" variant="outline" disabled={!list.length || busy} onClick={download}><Download size={14} /> Export Excel</Button>
        </div>
      </Card>

      <Card className="fin-card fin-subs-top">
        <Stat label={verb} value={`MVR ${fmt(sum.total)}`} />
        <Stat label="Transactions" value={sum.count} />
        <Stat label="Average a month" value={`MVR ${fmt(sum.perMonth)}`} />
        <Stat label="Biggest" value={`MVR ${fmt(sum.biggest)}`} />
      </Card>

      {!list.length ? (
        <Card><EmptyState icon={Search} title="Nothing matches" body="Widen the dates or clear some filters." /></Card>
      ) : (
        <>
          <div className="fin-report-cols">
            <Card className="fin-card">
              <h2 className="fin-card-title">{verb} by {series.unit}</h2>
              <Stacked data={series} />
            </Card>
            <Card className="fin-card">
              <h2 className="fin-card-title">By {GROUPS_BY.find((g) => g.id === by).label.toLowerCase()}</h2>
              <div className="fin-showby" role="radiogroup" aria-label="Show by">
                {GROUPS_BY.map((g) => (
                  <button key={g.id} type="button" role="radio" aria-checked={by === g.id} className={`fin-q-pick ${by === g.id ? 'is-on' : ''}`} onClick={() => set({}, g.id)}>{g.label}</button>
                ))}
              </div>
              <Table rows={rows} total={sum.total} onPick={drill} by={by} />
            </Card>
          </div>

          <Card className="fin-card">
            <h2 className="fin-card-title">Transactions <span className="fin-help">{list.length}</span></h2>
            <ul className="fin-list">
              {list.slice(0, shown).map((t) => (
                <li key={t.id}>
                  <button type="button" className="fin-list-row" onClick={() => setOpen(t.id)}>
                    <CatBadge id={catOf(t.data)} size="sm" />
                    <span className="fin-list-name">{t.title}<small>{dayLabel(t.data.date)} {t.data.date.slice(0, 4)} · {accountName(t.data, ctx)}{t.data.fx != null && t.data.cur !== 'MVR' ? ` · ${t.data.cur} ${fmt(t.data.fx)}` : ''}</small></span>
                    <Amount dir={t.data.dir} value={countedOf(t.data, fin.settings).value} est={countedOf(t.data, fin.settings).est} />
                  </button>
                </li>
              ))}
            </ul>
            {list.length > shown && <button type="button" className="fin-link fin-more" onClick={() => setShown((n) => n + PAGE)}>Show more</button>}
          </Card>
        </>
      )}

      {pick === 'when' && (
        <Sheet open onClose={() => setPick(null)} title="When" footer={<Button variant="primary" onClick={() => setPick(null)}>Done</Button>}>
          <div className="fin-q-picks">
            {WHENS.map((w) => (
              <button key={w.id} type="button" className={`fin-q-pick ${f.when === w.id ? 'is-on' : ''}`}
                onClick={() => set({ when: w.id, ...(w.id === 'custom' && !f.from ? { from: `${today.slice(0, 8)}01`, to: today } : {}) })}>{w.label}</button>
            ))}
          </div>
          {f.when === 'custom' && (
            <div className="fin-row-2">
              <Field label="From"><Input type="date" value={f.from} max={today} onChange={(e) => set({ from: e.target.value })} /></Field>
              <Field label="To"><Input type="date" value={f.to} max={today} onChange={(e) => set({ to: e.target.value })} /></Field>
            </div>
          )}
        </Sheet>
      )}
      {(pick === 'places' || pick === 'accounts' || pick === 'cats') && (
        <Ticks title={pick === 'places' ? 'Places' : pick === 'accounts' ? 'Accounts' : 'Categories'}
          items={pick === 'places' ? places : pick === 'accounts' ? accountItems : catItems}
          value={f[pick]} onChange={(v) => set({ [pick]: v })} onClose={() => setPick(null)} />
      )}
      {pick === 'where' && (
        <Sheet open onClose={() => setPick(null)} title="Where" footer={<Button variant="primary" onClick={() => setPick(null)}>Done</Button>}>
          <div className="fin-q-picks">
            {[['all', 'Anywhere'], ['local', 'Local'], ['intl', 'International']].map(([id, label]) => (
              <button key={id} type="button" className={`fin-q-pick ${f.where === id ? 'is-on' : ''}`} onClick={() => set({ where: id })}>{label}</button>
            ))}
          </div>
          <p className="fin-help">International: charged in another currency, or by a company abroad.</p>
        </Sheet>
      )}
      {pick === 'trip' && (
        <Sheet open onClose={() => setPick(null)} title="Trip" footer={<Button variant="primary" onClick={() => setPick(null)}>Done</Button>}>
          <div className="fin-q-picks">
            <button type="button" className={`fin-q-pick ${!trip ? 'is-on' : ''}`} onClick={() => set({ trip: '' })}>Any</button>
            {fin.trips.map((t) => (
              // Its own dates and earlier payments: the report's dates open up.
              <button key={t.id} type="button" className={`fin-q-pick ${f.trip === t.id ? 'is-on' : ''}`} onClick={() => set({ trip: t.id, when: 'all', dir: 'out' })}>{t.title}</button>
            ))}
          </div>
        </Sheet>
      )}
      {pick === 'more' && (
        <Sheet open onClose={() => setPick(null)} title="How and amount" footer={<Button variant="primary" onClick={() => setPick(null)}>Done</Button>}>
          <Field label="How it was paid">
            <Select value={f.method} onChange={(e) => set({ method: e.target.value })}>
              <option value="">Any way</option>
              {METHODS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </Select>
          </Field>
          <div className="fin-row-2">
            <Field label="At least (MVR)"><Input inputMode="decimal" value={f.min} onChange={(e) => set({ min: e.target.value.replace(/[^\d.]/g, '') })} /></Field>
            <Field label="At most (MVR)"><Input inputMode="decimal" value={f.max} onChange={(e) => set({ max: e.target.value.replace(/[^\d.]/g, '') })} /></Field>
          </div>
        </Sheet>
      )}
      {naming && (
        <Sheet open onClose={() => setNaming(false)} title="Save this report"
          footer={<><Button onClick={() => setNaming(false)}>Cancel</Button><Button variant="primary" disabled={!name.trim()} onClick={saveReport}>Save</Button></>}>
          <Field label="Name" hint="Keeps these filters. The dates stay as you chose them: Last 6 months always means the latest six.">
            <Input value={name} autoFocus onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && saveReport()} placeholder="Groceries by shop" />
          </Field>
        </Sheet>
      )}
      {open && <TxnSheet fin={fin} id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

const Stat = ({ label, value }) => <span className="fin-flow-item"><span className="fin-flow-l">{label}</span><span className="fin-flow-n">{value}</span></span>;

function Ticks({ title, items, value, onChange, onClose }) {
  const [q, setQ] = useState('');
  const list = items.filter((i) => i.label.toLowerCase().includes(q.trim().toLowerCase()));
  // The picked ones first, so they are easy to take off.
  const sorted = [...list].sort((a, b) => value.includes(b.id) - value.includes(a.id));
  return (
    <Sheet open tall onClose={onClose} title={title}
      footer={<><Button onClick={() => onChange([])} disabled={!value.length}>Clear</Button><span style={{ flex: 1 }} /><Button variant="primary" onClick={onClose}>Done</Button></>}>
      {items.length > 8 && <Input type="search" autoComplete="off" enterKeyHint="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label={`Search ${title.toLowerCase()}`} />}
      <ul className="fin-ticks">
        {sorted.slice(0, 200).map((i) => (
          <li key={i.id}>
            <label>
              <input type="checkbox" checked={value.includes(i.id)} onChange={() => onChange(value.includes(i.id) ? value.filter((x) => x !== i.id) : [...value, i.id])} />
              <span>{i.label}</span>
            </label>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

function Table({ rows, total, onPick, by }) {
  const [all, setAll] = useState(false);
  const list = all ? rows : rows.slice(0, 10);
  const max = Math.max(...rows.map((r) => r.total), 1);
  return (
    <>
      <table className="fin-rtable">
        <thead><tr><th scope="col">{GROUPS_BY.find((g) => g.id === by).label}</th><th scope="col">Times</th><th scope="col" className="fin-col-avg">Average</th><th scope="col">Total</th></tr></thead>
        <tbody>
          {list.map((r) => (
            <tr key={r.key}>
              <th scope="row">
                <button type="button" onClick={() => onPick(r)}>
                  {by === 'category' && <CatBadge id={CAT[r.key] ? r.key : 'other'} size="sm" />}
                  <span>{r.label}<i aria-hidden style={{ width: `${Math.max((r.total / max) * 100, 2)}%` }} /></span>
                </button>
              </th>
              <td>{r.count}</td>
              <td className="fin-col-avg">{fmtShort(r.avg)}</td>
              <td>{fmtShort(r.total)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot><tr><th scope="row">Total</th><td>{rows.reduce((n, r) => n + r.count, 0)}</td><td className="fin-col-avg" /><td>{fmtShort(total)}</td></tr></tfoot>
      </table>
      {rows.length > 10 && <button type="button" className="fin-link fin-more" onClick={() => setAll((x) => !x)}>{all ? 'Show fewer' : `Show all ${rows.length}`}</button>}
    </>
  );
}

const slotClass = (slot) => (slot < 0 ? 'is-other' : `is-s${slot + 1}`);
const tickName = (b, unit) => (unit === 'day' ? String(Number(b.slice(8))) : unit === 'month' ? monthLabel(b, { month: 'short' }) : b);
const fullName = (b, unit) => (unit === 'day' ? `${shortDay(b)} ${b.slice(0, 4)}` : unit === 'month' ? monthLabel(b) : b);

/** Stacked columns. Hover or tap a column for its parts. */
function Stacked({ data }) {
  const { buckets, series, unit } = data;
  const [on, setOn] = useState(null);
  const box = useRef(null);
  const [W, setW] = useState(600);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setW(Math.max(240, Math.round(e.contentRect.width))));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);
  const sums = buckets.map((_, i) => series.reduce((n, s) => n + s.values[i], 0));
  const max = Math.max(...sums, 1);
  const mag = 10 ** Math.floor(Math.log10(max));
  const top = [1, 2, 2.5, 5, 10].map((x) => x * mag).find((v) => v >= max);
  const H = 220; const L = 40; const B = 22; const T = 8;
  const bw = (W - L) / buckets.length;
  const w = Math.min(24, bw * 0.66);
  const y = (v) => T + (H - T - B) * (1 - v / top);
  const every = Math.ceil(buckets.length / Math.max(1, Math.floor((W - L) / 34)));
  const short = (v) => (v >= 1000 ? `${Math.round(v / 100) / 10}k` : String(Math.round(v)));
  const at = on != null && on < buckets.length ? on : null;
  return (
    <figure className="fin-chart" ref={box} onMouseLeave={() => setOn(null)}>
      {series.length > 1 && (
        <ul className="fin-legend">{series.map((s) => <li key={s.key}><i className={slotClass(s.slot)} />{s.label}</li>)}</ul>
      )}
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label="Spending over time">
        {[0, top / 2, top].map((t) => (
          <g key={t}>
            <line x1={L} x2={W} y1={y(t)} y2={y(t)} className="fin-grid-line" />
            <text x={L - 6} y={y(t) + 4} className="fin-axis" textAnchor="end">{short(t)}</text>
          </g>
        ))}
        {buckets.map((b, i) => {
          const x = L + i * bw + (bw - w) / 2;
          let base = H - B;
          const parts = series.filter((s) => s.values[i] > 0);
          return (
            <g key={b} opacity={at == null || at === i ? 1 : 0.5}>
              {parts.map((s, j) => {
                const h = Math.max(((H - T - B) * s.values[i]) / top, 2);
                const yy = base - h;
                base = yy;
                const last = j === parts.length - 1;
                const gap = j ? 2 : 0;
                const hh = Math.max(h - gap, 1);
                const r = last ? Math.min(4, hh, w / 2) : 0;
                return <path key={s.key} className={`fin-seg ${slotClass(s.slot)}`} d={`M${x},${yy + hh} V${yy + r} Q${x},${yy} ${x + r},${yy} H${x + w - r} Q${x + w},${yy} ${x + w},${yy + r} V${yy + hh} Z`} />;
              })}
              {i % every === 0 && <text x={x + w / 2} y={H - 6} className="fin-axis" textAnchor="middle">{tickName(b, unit)}</text>}
              <rect x={L + i * bw} y={T} width={bw} height={H - T - B} fill="transparent" onMouseEnter={() => setOn(i)} onClick={() => setOn(i)}>
                <title>{`${fullName(b, unit)}: MVR ${fmt(sums[i])}`}</title>
              </rect>
            </g>
          );
        })}
      </svg>
      <figcaption className="fin-chart-tip" aria-live="polite">
        {at == null ? `Tap a ${unit} for its total` : (
          <>
            <strong>{fullName(buckets[at], unit)}</strong> · MVR {fmt(sums[at])}
            {series.length > 1 && series.filter((s) => s.values[at] > 0).map((s) => <span key={s.key} className="fin-tip-part"><i className={slotClass(s.slot)} />{s.label} {fmtShort(s.values[at])}</span>)}
          </>
        )}
      </figcaption>
    </figure>
  );
}
