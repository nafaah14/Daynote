import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Repeat, Upload, Info, ListChecks, Layers, ChevronDown } from 'lucide-react';
import { Card, EmptyState, Button } from '../../core/ui/components';
import { CAT, groupOf } from './categories';
import {
  monthSummary, shiftMonth, monthLabel, fmt, fmtShort,
  shortDay,
} from './money';
import { breakdown, haveText, signed } from './balance';
import { toCheck } from './review';
import { totalOwed } from './debts';
import { useSubs } from './Subscriptions';
import { CatBadge } from './ui';
import { Meter, tripDates } from './Trips';
import { tripSummary, mainTrip } from './tripmath';
import { LimitList } from './Savings';
import { limitsOf } from './savemath';

/**
 * Where it went, with your groups: a group is one row (its categories' total) that opens to show
 * them; categories in no group are rows of their own. Biggest first.
 */
function catRows(cats) {
  const rows = [];
  const byGroup = new Map();
  cats.forEach((c) => {
    const g = groupOf(c.id);
    if (!g) { rows.push(c); return; }
    let r = byGroup.get(g.id);
    if (!r) {
      r = { id: g.id, label: g.label, group: true, items: [], total: 0, share: 0 };
      byGroup.set(g.id, r);
      rows.push(r);
    }
    r.items.push(c);
    r.total += c.total;
    r.share += c.share;
  });
  return rows.sort((a, b) => b.total - a.total);
}

function BarBody({ label, total, share, sub, chevron }) {
  return (
    <span className="fin-bar-body">
      <span className="fin-bar-top">
        <span className="fin-bar-label">
          {label}
          {sub && <small className="fin-bar-sub">{sub}</small>}
          {chevron && <ChevronDown size={14} className="fin-bar-chev" />}
        </span>
        <span className="fin-bar-amt">MVR {fmt(total)}</span>
      </span>
      <span className="fin-bar-track"><span className="fin-bar-fill" style={{ width: `${Math.max(share * 100, 1.5)}%` }} /></span>
    </span>
  );
}

function CatRow({ c, go }) {
  return (
    <li>
      <button type="button" className="fin-bar-row" onClick={() => go('transactions', { cat: c.id })}>
        <CatBadge id={c.id} />
        <BarBody label={CAT[c.id]?.label || c.id} total={c.total} share={c.share} />
        <span className="fin-bar-share">{Math.round(c.share * 100)}%</span>
      </button>
    </li>
  );
}

/**
 * The month (or year) at a glance: what went out (the headline), what came in, where it went by
 * category, the days (months) it went on, the merchants, account balances and subscriptions due.
 * What's waiting under To check (review.js) is one card at the top.
 * One accent colour throughout — every bar is labelled, so nothing relies on telling hues apart.
 */
export default function Overview({ fin, month, go }) {
  const nav = useNavigate();
  const s = useMemo(() => monthSummary(fin.txns, month, fin.settings), [fin, month]);
  const prev = useMemo(() => monthSummary(fin.txns, shiftMonth(month, -1), fin.settings), [fin, month]);
  const ctx = fin.settings.accounts;
  const acc = useMemo(() => breakdown(ctx, fin.txns, fin.settings, month, s.current), [ctx, fin, month, s.current]);
  const [byAccount, setByAccount] = useState(false);
  const check = useMemo(() => toCheck(fin), [fin]);
  const toGet = totalOwed(fin.debts, 'get');
  const toGive = totalOwed(fin.debts, 'give');
  const [openGroups, setOpenGroups] = useState(() => new Set());
  const toggleGroup = (id) => setOpenGroups((x) => { const n = new Set(x); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  if (!fin.txns.length) {
    return (
      <Card>
        <EmptyState icon={Upload} title="Nothing imported yet"
          body="Upload a statement from MIB or BML (CSV or PDF), or paste your bank's transaction SMS. Finance sorts them into categories and skips anything it has already seen."
          action={<Button variant="primary" onClick={() => nav('/finance/import')}>Import</Button>} />
      </Card>
    );
  }

  const change = prev.spent ? (s.spent - prev.spent) / prev.spent : null;
  const prevName = s.year ? shiftMonth(month, -1) : monthLabel(shiftMonth(month, -1), { month: 'long' });
  const periodName = s.year ? month : monthLabel(month, { month: 'long' });
  const startDay = shortDay(s.year ? `${month}-01-01` : `${month}-01`);

  return (
    <div className="fin-overview">
      <Card className="fin-hero">
        <div className="fin-hero-top">
          <div className="fin-hero-main">
            {acc.total.end != null ? (
              <>
                <span className="fin-eyebrow">{s.current ? 'You have now' : `You had at the end of ${periodName}`}</span>
                <span className="fin-hero-n"><small>MVR</small> {signed(acc.total.end)}</span>
                <span className="fin-hero-sub">{haveText(acc.now)}</span>
              </>
            ) : (
              <>
                <span className="fin-eyebrow">Spent in {periodName}</span>
                <span className="fin-hero-n"><small>MVR</small> {fmt(s.spent)}</span>
                <span className="fin-hero-sub">No balance yet: upload a statement, or type one under Accounts.</span>
              </>
            )}
          </div>
          {acc.rows.length > 0 && (
            <Button variant="outline" aria-expanded={byAccount} onClick={() => setByAccount((x) => !x)}>
              By account <ChevronDown size={15} className={byAccount ? 'fin-turned' : ''} />
            </Button>
          )}
        </div>
        <div className="fin-flow">
          <Flow label={`On ${startDay}`} value={acc.total.start == null ? '—' : signed(acc.total.start)}
            sub={acc.total.start != null && acc.total.noStart ? `without ${acc.total.noStart} account${acc.total.noStart > 1 ? 's' : ''}` : ''} />
          <Flow label="Came in" value={`${s.income > 0 ? '+' : ''}${fmt(s.income)}`} tone="in" />
          <Flow label="Spent" value={`${s.spent > 0 ? '−' : ''}${fmt(s.spent)}`} tone="out"
            sub={change == null ? `${fmtShort(s.perUnit)} ${s.year ? 'a month' : 'a day'}` : (
              <><span className={change > 0 ? 'fin-up' : 'fin-down'}>{Math.abs(Math.round(change * 100))}% {change > 0 ? 'more' : 'less'}</span> than {prevName}</>
            )} />
          <Flow label={`Left from this ${s.year ? 'year' : 'month'}`} value={`${s.net > 0 ? '+' : ''}${signed(s.net)}`} tone={s.net < 0 ? 'out' : 'in'} />
        </div>
        {byAccount && <ByAccount acc={acc} startDay={startDay} endLabel={s.current ? 'Now' : 'At the end'} open={(key) => go('accounts', { account: key })} />}
        {(s.moved > 0 || s.passed > 0) && (
          <p className="fin-note">
            <Info size={13} />
            <span>
              Not counted:{' '}
              {[
                s.moved > 0 && `MVR ${fmtShort(s.moved)} moved between your accounts`,
                s.passed > 0 && `MVR ${fmtShort(s.passed)} that came in and went straight out`,
              ].filter(Boolean).join(' and ')}.{' '}
              <button type="button" className="fin-link" onClick={() => go('transactions', { cat: 'skip' })}>See them</button>
            </span>
          </p>
        )}
        {s.estimated > 0 && (
          <p className="fin-note"><Info size={13} /> Includes MVR {fmt(s.estimated)} worked out from SMS in other currencies, until the statement shows what was charged.</p>
        )}
      </Card>

      {check.total > 0 && (
        <Card className="fin-card fin-pass fin-tocheck">
          <p>
            <strong><ListChecks size={15} /> {check.total} to check:</strong>
            {[
              check.big.length && `${check.big.length} over MVR ${fin.settings.reviewOver.toLocaleString('en-US')}`,
              check.places.length && `${check.places.length} place${check.places.length > 1 ? 's' : ''} that look${check.places.length > 1 ? '' : 's'} the same`,
            ].filter(Boolean).join(' · ')}
          </p>
          <span className="fin-actions">
            <Button variant="primary" size="sm" onClick={() => go('review')}>Check</Button>
          </span>
        </Card>
      )}

      {(toGet > 0 || toGive > 0) && (
        <button type="button" className="card fin-card fin-owed-row" onClick={() => go('owed')}>
          <span>To get back <strong>MVR {fmt(toGet)}</strong></span>
          <span>To return <strong>MVR {fmt(toGive)}</strong></span>
          <span className="fin-link">Owed</span>
        </button>
      )}

      <div className="fin-grid">
        <div className="fin-col">
          <Card className="fin-card">
            <h2 className="fin-card-title">{s.year ? 'By month' : 'By day'}</h2>
            <DailyChart daily={s.buckets} month={month} year={s.year}
              onDay={(d) => (s.year ? go('overview', { m: d }) : go('transactions', { day: d }))} />
          </Card>

          <Card className="fin-card">
            <h2 className="fin-card-title">Where it went
              <button type="button" className="fin-link" onClick={() => nav('/finance/settings?s=categories', { state: { fromFinance: true } })}>Edit</button>
            </h2>
            {s.cats.length === 0 ? <p className="fin-empty">Nothing spent {s.year ? 'this year' : 'this month'}.</p> : (
              <ul className="fin-bars">
                {catRows(s.cats).map((r) => (r.group ? (
                  <li key={r.id} className={`fin-bar-group ${openGroups.has(r.id) ? 'is-open' : ''}`}>
                    <button type="button" className="fin-bar-row" aria-expanded={openGroups.has(r.id)} onClick={() => toggleGroup(r.id)}>
                      <span className="fin-cat-badge is-md cat-group" aria-hidden><Layers size={16} strokeWidth={2} /></span>
                      <BarBody label={r.label} total={r.total} share={r.share}
                        sub={`${r.items.length} categor${r.items.length === 1 ? 'y' : 'ies'}`} chevron />
                      <span className="fin-bar-share">{Math.round(r.share * 100)}%</span>
                    </button>
                    {openGroups.has(r.id) && (
                      <ul className="fin-bars fin-bar-kids">
                        {r.items.map((c) => <CatRow key={c.id} c={c} go={go} />)}
                        {r.items.length > 1 && (
                          <li><button type="button" className="fin-link fin-bar-all" onClick={() => go('transactions', { cat: r.id })}>All of {r.label}</button></li>
                        )}
                      </ul>
                    )}
                  </li>
                ) : <CatRow key={r.id} c={r} go={go} />))}
              </ul>
            )}
          </Card>
        </div>

        <div className="fin-col">
          {s.incomeCats.length > 0 && (
            <Card className="fin-card">
              <h2 className="fin-card-title">Where it came from</h2>
              <ul className="fin-bars">
                {s.incomeCats.map((c) => <CatRow key={c.id} c={c} go={go} />)}
              </ul>
            </Card>
          )}

          <Card className="fin-card">
            <h2 className="fin-card-title">Top places
              <button type="button" className="fin-link" onClick={() => go('transactions', { view: 'place' })}>All</button>
            </h2>
            {s.merchants.length === 0 ? <p className="fin-empty">Nothing yet.</p> : (
              <ol className="fin-list">
                {s.merchants.slice(0, 7).map((m) => (
                  <li key={m.key}>
                    <button type="button" className="fin-list-row" onClick={() => go('transactions', { place: m.key })}>
                      <CatBadge id={m.cat} size="sm" />
                      <span className="fin-list-name">{m.name}</span>
                      <span className="fin-list-count">{m.count}×</span>
                      <span className="fin-list-amt">{fmt(m.total)}</span>
                    </button>
                  </li>
                ))}
              </ol>
            )}
          </Card>

          {!s.year && fin.settings.limits.length > 0 && (
            <Card className="fin-card">
              <h2 className="fin-card-title">Limits
                <button type="button" className="fin-link" onClick={() => go('savings')}>Savings</button>
              </h2>
              <LimitList list={limitsOf(fin.settings.limits, fin.txns, month, fin.settings)} />
            </Card>
          )}

          <TripBrief fin={fin} onOpen={(trip) => go('trips', { trip })} />

          <SubsBrief fin={fin} onOpen={() => go('subscriptions')} />
        </div>
      </div>
    </div>
  );
}

function Flow({ label, value, sub, tone }) {
  return (
    <span className={`fin-flow-item ${tone ? `is-${tone}` : ''}`}>
      <span className="fin-flow-l">{label}</span>
      <span className="fin-flow-n">{value}</span>
      {sub ? <span className="fin-flow-s">{sub}</span> : null}
    </span>
  );
}

/** Start, in, out, moved and end of each account: a table on a computer; on a phone name and balance on one line, the rest under it. */
function ByAccount({ acc, startDay, endLabel, open }) {
  const heads = [`On ${startDay}`, 'Came in', 'Spent', 'Moved', endLabel];
  const num = (v) => (v == null ? '—' : signed(v));
  const cells = (r) => [num(r.start), fmt(r.came), fmt(r.spent), `${r.moved > 0 ? '+' : ''}${signed(r.moved)}`, num(r.end)];
  const loose = acc.loose.came > 0 || acc.loose.spent > 0;
  const gaps = acc.rows.filter((r) => Math.abs(r.gap) >= 0.01);
  // A little colour by column (came in, spent, moved), so a figure is found at a glance.
  const tone = (i, v) => (v === '—' || /^[+−-]?0\.00$/.test(v) ? 'is-zero'
    : i === 1 ? 'is-came' : i === 2 ? 'is-spent' : i === 3 ? 'is-moved' : /^[−-]/.test(v) ? 'is-spent' : i === 4 ? 'is-now' : '');
  const row = (key, name, values, cls = '') => (
    <tr key={key} className={cls}>
      <th scope="row">{cls ? name : <button type="button" className="fin-by-name" onClick={() => open(key)}>{name}</button>}</th>
      {values.map((v, i) => <td key={heads[i]} data-label={heads[i]} className={tone(i, v)}>{v}</td>)}
    </tr>
  );
  const small = (v) => `${v < 0 ? '−' : ''}${fmtShort(Math.abs(v))}`;
  const line = (r) => [r.start == null ? '—' : small(r.start), r.came ? small(r.came) : '—', r.spent ? small(r.spent) : '—', r.moved ? `${r.moved > 0 ? '+' : ''}${small(r.moved)}` : '—'];
  const block = (key, name, r, cls = '') => {
    const inside = (
      <>
        <span className="fin-by-top"><strong>{name}</strong><strong className={r.end < 0 ? 'is-spent' : ''}>{num(r.end)}</strong></span>
        <span className="fin-by-line">{line(r).map((v, i) => <span key={heads[i]} title={heads[i]} className={tone(i, v)}>{v}</span>)}</span>
      </>
    );
    return <li key={key} className={cls}>{cls ? <div>{inside}</div> : <button type="button" onClick={() => open(key)}>{inside}</button>}</li>;
  };
  return (
    <div className="fin-by">
      <div className="fin-by-phone">
        <p className="fin-by-top"><span>Account</span><span>{endLabel}</span></p>
        <p className="fin-by-line fin-by-heads" aria-hidden>{heads.slice(0, 4).map((h) => <span key={h}>{h}</span>)}</p>
        <ul>
          {acc.rows.map((r) => block(r.key, r.name, r))}
          {loose && block('loose', 'Not on an account', { start: null, came: acc.loose.came, spent: acc.loose.spent, moved: 0, end: null }, 'is-loose')}
          {block('total', 'All together', acc.total, 'is-total')}
        </ul>
      </div>
      <table>
        <thead><tr><th scope="col">Account</th>{heads.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
        <tbody>
          {acc.rows.map((r) => row(r.key, r.name, cells(r)))}
          {loose && row('loose', 'Not on an account', ['—', fmt(acc.loose.came), fmt(acc.loose.spent), '—', '—'], 'is-loose')}
        </tbody>
        <tfoot>{row('total', 'All together', cells(acc.total), 'is-total')}</tfoot>
      </table>
      <p className="fin-help">Moved is money between your own accounts, and amounts not counted: it changes a balance, not what you spent. Tap an account to check it.</p>
      {loose && (
        <p className="fin-note">
          <Info size={13} />
          <span>Not on an account: counted as spent or come in, but in no balance. Cards from your SMS get an account under Accounts.</span>
        </p>
      )}
      {gaps.map((r) => (
        <p key={r.key} className="fin-note">
          <Info size={13} />
          <span>{r.name}: MVR {signed(r.gap)} of the change isn’t in its transactions. A statement covering the whole period fills it.</span>
        </p>
      ))}
    </div>
  );
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Columns per day (or per month of a year), one hue; hover or tap one for its total, tap again
 * to open it — the day's transactions, or that month's summary.
 */
function DailyChart({ daily, month, year, onDay }) {
  const [hover, setHover] = useState(null);
  // Drawn at its real width, so labels stay 11px on a phone instead of shrinking with the drawing.
  const box = useRef(null);
  const [W, setW] = useState(620);
  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const max = Math.max(...daily, 1);
  // A round top for the scale: 1, 2, 2.5 or 5 × a power of ten.
  const mag = 10 ** Math.floor(Math.log10(max));
  const top = [1, 2, 2.5, 5, 10].map((f) => f * mag).find((v) => v >= max);
  const H = W < 480 ? 150 : 170; const L = 36; const B = 22; const T = 8;
  const bw = (W - L) / daily.length;
  const y = (v) => T + (H - T - B) * (1 - v / top);
  const ticks = [0, top / 2, top];
  const label = (v) => (v >= 1000 ? `${Math.round(v / 100) / 10}k` : String(Math.round(v)));
  const day = (i) => `${month}-${String(i + 1).padStart(2, '0')}`;
  const name = (i) => (year ? `${MONTHS[i]} ${month}` : shortDay(day(i)));
  const tick = (i) => (year ? (W < 480 ? MONTHS[i][0] : MONTHS[i]) : i === 0 || (i + 1) % 5 === 0 ? String(i + 1) : null);
  const h = hover != null ? daily[hover] : null;

  return (
    <figure className="fin-chart" ref={box} onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label="Spending by day">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W} y1={y(t)} y2={y(t)} className="fin-grid-line" />
            <text x={L - 6} y={y(t) + 4} className="fin-axis" textAnchor="end">{label(t)}</text>
          </g>
        ))}
        {daily.map((v, i) => {
          const x = L + i * bw;
          const bh = H - B - y(v);
          return (
            <g key={i}>
              {v > 0 && (
                <path className={`fin-col-bar ${hover === i ? 'is-on' : ''}`}
                  d={roundTop(x + bw * 0.18, y(v), bw * 0.64, Math.max(bh, 2), Math.min(3, bw * 0.3))} />
              )}
              {tick(i) && <text x={x + bw / 2} y={H - 6} className="fin-axis" textAnchor="middle">{tick(i)}</text>}
              {/* Hit area: the whole column, taller than the bar. */}
              <rect x={x} y={T} width={bw} height={H - T - B} fill="transparent"
                onMouseEnter={() => setHover(i)}
                onClick={() => (hover === i && v > 0 ? onDay(day(i)) : setHover(i))}>
                <title>{`${name(i)}: MVR ${fmt(v)}`}</title>
              </rect>
            </g>
          );
        })}
      </svg>
      <figcaption className="fin-chart-tip" aria-live="polite">
        {h != null ? (
          <>
            <strong>{name(hover)}</strong> · MVR {fmt(h)}
            {h > 0 && <button type="button" className="fin-link" onClick={() => onDay(day(hover))}>{year ? 'Open the month' : 'See transactions'}</button>}
          </>
        ) : year ? 'Tap a month for its total' : 'Tap a day for its total'}
      </figcaption>
    </figure>
  );
}

/** A bar with rounded top corners, square on the baseline. */
function roundTop(x, y, w, h, r) {
  const rr = Math.min(r, h, w / 2);
  return `M${x},${y + h} V${y + rr} Q${x},${y} ${x + rr},${y} H${x + w - rr} Q${x + w},${y} ${x + w},${y + rr} V${y + h} Z`;
}

/** What renews next, in its own currency, and what the active ones cost a month. */
function SubsBrief({ fin, onOpen }) {
  const active = useSubs(fin).filter((x) => x.s.data.active !== false);
  if (!active.length) return null;
  const next = active.filter((x) => x.at).slice(0, 3);
  return (
    <Card className="fin-card">
      <h2 className="fin-card-title"><Repeat size={15} /> Coming up
        <button type="button" className="fin-link" onClick={onOpen}>All subscriptions</button>
      </h2>
      <p className="fin-subs-total"><small>MVR</small> {fmt(active.reduce((n, x) => n + x.month, 0))} <span>a month · {active.length} active</span></p>
      {next.length > 0 && (
        <ul className="fin-list">
          {next.map(({ s, at, mvr }) => (
            <li key={s.id} className="fin-list-row is-static">
              <span className="fin-list-name">{s.title}<small>renews {shortDay(at)}</small></span>
              <span className="fin-sub-price">
                <strong>{s.data.currency || 'MVR'} {fmt(s.data.amount)}</strong>
                <small>{s.data.currency && s.data.currency !== 'MVR' && `≈ MVR ${fmt(mvr)}`}</small>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** The trip that is on, coming within a month, or just over: spent against its plan. */
function TripBrief({ fin, onOpen }) {
  const today = new Date();
  const iso = (days) => new Date(today.getTime() + days * 864e5).toISOString().slice(0, 10);
  const trip = mainTrip(fin.trips, iso(0));
  if (!trip?.data.from || trip.data.from > iso(30) || (trip.data.to || trip.data.from) < iso(-14)) return null;
  const s = tripSummary(trip, fin.txns, fin.settings);
  return (
    <Card className="fin-card">
      <h2 className="fin-card-title">{trip.title}
        <button type="button" className="fin-link" onClick={() => onOpen(trip.id)}>Open trip</button>
      </h2>
      <p className="fin-subs-total"><small>MVR</small> {fmt(s.spent)} <span>{s.planned ? `of ${fmt(s.planned)} planned` : tripDates(trip.data)}</span></p>
      {s.planned > 0 && <Meter spent={s.spent} planned={s.planned} />}
    </Card>
  );
}
