import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowDownLeft, ArrowUpRight, Landmark, Repeat, Upload, Info } from 'lucide-react';
import { Card, EmptyState, Button } from '../../core/ui/components';
import { CAT } from './categories';
import {
  monthSummary, shiftMonth, monthLabel, fmt, fmtShort, balances, nextRenewal, subMvr, subPerMonth,
  shortDay, passThroughs, chargesFor, subScope,
} from './money';
import { setSkip } from './store';
import { CatBadge } from './ui';

/**
 * The month (or year) at a glance: what went out (the headline), what came in, where it went by
 * category, the days (months) it went on, the merchants, account balances and subscriptions due.
 * Money that only passed through (the same amount in and out) is offered to leave out.
 * One accent colour throughout — every bar is labelled, so nothing relies on telling hues apart.
 */
export default function Overview({ fin, month, go }) {
  const nav = useNavigate();
  const s = useMemo(() => monthSummary(fin.txns, month, fin.settings), [fin, month]);
  const prev = useMemo(() => monthSummary(fin.txns, shiftMonth(month, -1), fin.settings), [fin, month]);
  const accounts = useMemo(() => balances(fin.txns), [fin]);
  const passing = useMemo(() => passThroughs(fin.txns, month), [fin, month]);

  if (!fin.txns.length) {
    return (
      <Card>
        <EmptyState icon={Upload} title="Nothing imported yet"
          body="Upload a statement from MIB or BML (CSV), or paste your bank's transaction SMS. Finance sorts them into categories and skips anything it has already seen."
          action={<Button variant="primary" onClick={() => nav('/finance/import')}>Import</Button>} />
      </Card>
    );
  }

  const change = prev.spent ? (s.spent - prev.spent) / prev.spent : null;
  const prevName = s.year ? shiftMonth(month, -1) : monthLabel(shiftMonth(month, -1), { month: 'long' });

  return (
    <div className="fin-overview">
      <Card className="fin-hero">
        <div className="fin-hero-main">
          <span className="fin-eyebrow">Spent in {s.year ? month : monthLabel(month, { month: 'long' })}</span>
          <span className="fin-hero-n"><small>MVR</small> {fmt(s.spent)}</span>
          <span className="fin-hero-sub">
            {change == null ? `${s.count} transactions` : (
              <>
                <span className={change > 0 ? 'fin-up' : 'fin-down'}>
                  {change > 0 ? <ArrowUpRight size={14} /> : <ArrowDownLeft size={14} />}
                  {Math.abs(Math.round(change * 100))}%
                </span>
                {' '}vs {prevName} (MVR {fmtShort(prev.spent)})
              </>
            )}
          </span>
        </div>
        <div className="fin-hero-stats">
          <Stat label="Money in" value={s.income} tone="in" />
          <Stat label={`${s.year ? 'A month' : 'A day'}${s.current ? ' so far' : ''}`} value={s.perUnit} />
          <Stat label="Net" value={s.net} tone={s.net >= 0 ? 'in' : 'out'} signed />
        </div>
        {s.estimated > 0 && (
          <p className="fin-note"><Info size={13} /> Includes MVR {fmt(s.estimated)} worked out from SMS in other currencies, until the statement shows what was charged.</p>
        )}
      </Card>

      {passing.map((p) => (
        <Card key={p.in.id} className="fin-card fin-pass">
          <p>
            <strong>Money passing through?</strong> MVR {fmt(p.in.data.mvr)} came in from {p.in.title} on {shortDay(p.in.data.date)} and
            the same went out to {p.out.title}{p.out.data.date !== p.in.data.date ? ` on ${shortDay(p.out.data.date)}` : ''}.
          </p>
          <span className="fin-actions">
            <Button variant="primary" size="sm" onClick={() => setSkip(fin, [p.in.id, p.out.id], true, { pairWith: null })}>Leave both out</Button>
            <Button size="sm" onClick={() => setSkip(fin, [p.in.id, p.out.id], false, { passOk: true })}>Keep them</Button>
          </span>
        </Card>
      ))}

      <div className="fin-grid">
        <div className="fin-col">
          <Card className="fin-card">
            <h2 className="fin-card-title">{s.year ? 'By month' : 'By day'}</h2>
            <DailyChart daily={s.buckets} month={month} year={s.year}
              onDay={(d) => (s.year ? go('overview', { m: d }) : go('transactions', { day: d }))} />
          </Card>

          <Card className="fin-card">
            <h2 className="fin-card-title">Where it went</h2>
            {s.cats.length === 0 ? <p className="fin-empty">Nothing spent {s.year ? 'this year' : 'this month'}.</p> : (
              <ul className="fin-bars">
                {s.cats.map((c) => (
                  <li key={c.id}>
                    <button type="button" className="fin-bar-row" onClick={() => go('transactions', { cat: c.id })}>
                      <CatBadge id={c.id} />
                      <span className="fin-bar-body">
                        <span className="fin-bar-top">
                          <span className="fin-bar-label">{CAT[c.id]?.label || c.id}</span>
                          <span className="fin-bar-amt">MVR {fmt(c.total)}</span>
                        </span>
                        <span className="fin-bar-track"><span className="fin-bar-fill" style={{ width: `${Math.max(c.share * 100, 1.5)}%` }} /></span>
                      </span>
                      <span className="fin-bar-share">{Math.round(c.share * 100)}%</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="fin-col">
          <Card className="fin-card">
            <h2 className="fin-card-title">Top places</h2>
            {s.merchants.length === 0 ? <p className="fin-empty">Nothing yet.</p> : (
              <ol className="fin-list">
                {s.merchants.slice(0, 7).map((m) => (
                  <li key={m.name}>
                    <button type="button" className="fin-list-row" onClick={() => go('transactions', { q: m.name })}>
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

          {accounts.length > 0 && (
            <Card className="fin-card">
              <h2 className="fin-card-title"><Landmark size={15} /> Accounts</h2>
              <ul className="fin-list">
                {accounts.map((a) => (
                  <li key={a.account} className="fin-list-row is-static">
                    <span className="fin-list-name">{a.account}<small>as of {shortDay(a.day)}</small></span>
                    <span className="fin-list-amt is-strong">MVR {fmt(a.balance)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <SubsBrief fin={fin} onOpen={() => go('subscriptions')} />
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value, tone, signed }) {
  return (
    <span className={`fin-stat ${tone ? `is-${tone}` : ''}`}>
      <span className="fin-stat-l">{label}</span>
      <span className="fin-stat-n">{signed && value > 0 ? '+' : signed && value < 0 ? '−' : ''}{fmtShort(Math.abs(value))}</span>
    </span>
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

function SubsBrief({ fin, onOpen }) {
  const active = fin.subs.filter((x) => x.data.active !== false);
  if (!active.length) return null;
  const scope = (x) => subScope(x, chargesFor(x, fin.txns));
  const perMonth = active.reduce((n, x) => n + subPerMonth(x, fin.settings, scope(x)), 0);
  const next = active
    .map((x) => ({ x, at: nextRenewal(x) }))
    .filter((n) => n.at)
    .sort((a, b) => a.at.localeCompare(b.at))
    .slice(0, 3);
  return (
    <Card className="fin-card">
      <h2 className="fin-card-title"><Repeat size={15} /> Subscriptions
        <button type="button" className="fin-link" onClick={onOpen}>All</button>
      </h2>
      <p className="fin-subs-total"><small>MVR</small> {fmt(perMonth)} <span>a month · {active.length} active</span></p>
      {next.length > 0 && (
        <ul className="fin-list">
          {next.map(({ x, at }) => (
            <li key={x.id} className="fin-list-row is-static">
              <span className="fin-list-name">{x.title}<small>renews {shortDay(at)}</small></span>
              <span className="fin-list-amt">{fmt(subMvr(x, fin.settings, scope(x)).value)}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
