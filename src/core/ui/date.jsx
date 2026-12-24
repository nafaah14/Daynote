import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import './picker.css';

/**
 * The app's date field: the value looks like every other .input and a themed calendar opens
 * under it, in place of the browser's own. Same props as <input type="date">: value
 * 'YYYY-MM-DD' (or ''), min, max, onChange with `e.target.value`. `Input type="date"`
 * (components.jsx) renders this.
 *
 * The month and year at the top zoom out: the title of the days shows the months, the year shows
 * years, so another year is three taps away. `level` 'month' or 'year' picks one of those instead
 * ('YYYY-MM' / 'YYYY'), with `label` as the text to press.
 *
 * `start` ('YYYY-MM' or 'YYYY') is what an empty field opens on: that month, or that year's months.
 *
 * Back closes only the calendar, and a pick is reported once its history entry is gone — the
 * same way as picker.jsx.
 */
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const two = (n) => String(n).padStart(2, '0');
const iso = (y, m, d) => `${y}-${two(m + 1)}-${two(d)}`;
const todayIso = () => { const d = new Date(); return iso(d.getFullYear(), d.getMonth(), d.getDate()); };
const show = (v) => { const [y, m, d] = v.split('-').map(Number); return `${d} ${MONTHS[m - 1].slice(0, 3)} ${y}`; };
const monthOf = (v) => { const [y, m] = v.split('-').map(Number); return { y, m: m - 1 }; };
const pageZoom = () => parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
let seq = 0;

export function DateField({ value, onChange, min, max, disabled, className = '', style, id, title, placeholder = 'Pick a date', level = 'day', label, start, 'aria-label': ariaLabel }) {
  const [open, setOpen] = useState(false);
  // A month or year value as a day, so it can be read like one.
  const dayOf = (v) => (v.length === 4 ? `${v}-01-01` : v.length === 7 ? `${v}-01` : v);
  const base = level === 'day' ? 'days' : level === 'month' ? 'months' : 'years';
  const [zoom, setZoom] = useState(base);
  const [view, setView] = useState(() => monthOf(dayOf(value || todayIso())));
  const [pos, setPos] = useState(null);
  const fieldRef = useRef(null);
  const popRef = useRef(null);
  const pending = useRef(undefined);
  const pushed = useRef(false);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const today = todayIso();
  const out = (d) => (min && d < min) || (max && d > max);

  const finish = () => {
    setOpen(false);
    const v = pending.current;
    pending.current = undefined;
    if (v !== undefined && v !== (value || '')) onChangeRef.current?.({ target: { value: v }, currentTarget: { value: v } });
    fieldRef.current?.focus({ preventScroll: true });
  };
  const finishRef = useRef(finish);
  finishRef.current = finish;
  const close = (v) => {
    pending.current = v;
    if (pushed.current) window.history.back();
    else finish();
  };

  const toggle = () => {
    if (open) return close(undefined);
    // The month (or year) today is in opens on today's month.
    const from = !value && start && !today.startsWith(start) ? start : '';
    const at = value ? dayOf(value) : from ? dayOf(from) : (min && today < min ? min : max && today > max ? dayOf(max) : today);
    setView(monthOf(at));
    setZoom(from.length === 4 && level === 'day' ? 'months' : base);
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return undefined;
    window.history.pushState({ datefield: ++seq }, '');
    pushed.current = true;
    const onPop = () => { pushed.current = false; finishRef.current(); };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      if (pushed.current) { pushed.current = false; window.history.back(); }
    };
  }, [open]);

  // Under the field, or above it when there is no room below.
  useLayoutEffect(() => {
    if (!open) return undefined;
    const place = () => {
      const el = fieldRef.current;
      if (!el) return;
      const z = pageZoom();
      const r = el.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.visualViewport?.height || window.innerHeight;
      const width = Math.min(300 * z, vw - 16);
      const height = (popRef.current?.offsetHeight || 340) * z;
      const up = vh - r.bottom - 12 < height && r.top - 12 > vh - r.bottom - 12;
      const top = up ? Math.max(8, r.top - 4 - height) : Math.min(r.bottom + 4, Math.max(8, vh - height - 8));
      setPos({ left: Math.min(Math.max(8, r.left), vw - width - 8) / z, top: top / z, width: width / z });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [open]);

  // A tap anywhere else only closes it.
  useEffect(() => {
    if (!open) return undefined;
    const swallow = (e) => { e.preventDefault(); e.stopPropagation(); };
    const onDown = (e) => {
      if (popRef.current?.contains(e.target) || fieldRef.current?.contains(e.target)) return;
      swallow(e);
      document.addEventListener('click', swallow, true);
      setTimeout(() => document.removeEventListener('click', swallow, true), 600);
      close(undefined);
    };
    const onKey = (e) => { if (e.key === 'Escape') { swallow(e); close(undefined); } };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    return () => { document.removeEventListener('pointerdown', onDown, true); document.removeEventListener('keydown', onKey, true); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const step = (d) => setView(({ y, m }) => { const x = new Date(y, m + d, 1); return { y: x.getFullYear(), m: x.getMonth() }; });
  const first = new Date(view.y, view.m, 1).getDay();
  const length = new Date(view.y, view.m + 1, 0).getDate();
  // Twelve years to a page.
  const from = view.y - ((view.y - 2016) % 12 + 12) % 12;
  // The first and last day of what is on the page, and how far an arrow moves.
  const page = zoom === 'days' ? { first: iso(view.y, view.m, 1), last: iso(view.y, view.m, length), by: 1, unit: 'Month' }
    : zoom === 'months' ? { first: iso(view.y, 0, 1), last: iso(view.y, 11, 31), by: 12, unit: 'Year' }
      : { first: iso(from, 0, 1), last: iso(from + 11, 11, 31), by: 144, unit: 'Years' };
  const prevOff = min && page.first <= dayOf(min);
  const nextOff = max && page.last >= dayOf(max);
  // A month or year with no day inside min and max.
  const outOf = (v) => (min && v < min.slice(0, v.length)) || (max && v > max.slice(0, v.length));
  const pickMonth = (m) => {
    if (level === 'month') return close(`${view.y}-${two(m + 1)}`);
    setView({ y: view.y, m });
    return setZoom('days');
  };
  const pickYear = (y) => {
    if (level === 'year') return close(String(y));
    setView({ y, m: view.m });
    return setZoom('months');
  };

  return (
    <>
      {level === 'day' ? (
        <button ref={fieldRef} type="button" id={id} title={title} style={style} disabled={disabled}
          className={`input picker-field ${open ? 'is-open' : ''} ${className}`}
          aria-haspopup="dialog" aria-expanded={open} aria-label={ariaLabel && value ? `${ariaLabel}: ${show(value)}` : ariaLabel}
          onClick={toggle}>
          <span className={`picker-value ${value ? '' : 'is-empty'}`}>{value ? show(value) : placeholder}</span>
          <CalendarDays size={16} className="date-icon" aria-hidden />
        </button>
      ) : (
        <button ref={fieldRef} type="button" id={id} title={title} style={style} disabled={disabled} className={className}
          aria-haspopup="dialog" aria-expanded={open} aria-label={ariaLabel} onClick={toggle}>{label}</button>
      )}
      {open && createPortal(
        <div ref={popRef} className="picker-pop date-pop" role="dialog" aria-label={ariaLabel || 'Pick a date'}
          style={pos || { visibility: 'hidden' }}>
          <div className="date-head">
            <button type="button" className="date-nav" aria-label={`${page.unit} before`} disabled={!!prevOff} onClick={() => step(-page.by)}><ChevronLeft size={18} /></button>
            {zoom === 'years' ? <strong>{from} – {from + 11}</strong> : (
              <button type="button" className="date-title" title={zoom === 'days' ? 'Pick a month' : 'Pick a year'}
                onClick={() => setZoom(zoom === 'days' ? 'months' : 'years')}>
                {zoom === 'days' ? `${MONTHS[view.m]} ${view.y}` : view.y}
              </button>
            )}
            <button type="button" className="date-nav" aria-label={`${page.unit} after`} disabled={!!nextOff} onClick={() => step(page.by)}><ChevronRight size={18} /></button>
          </div>
          {zoom === 'days' && (
            // Always six weeks, so the calendar never changes height between months.
            <div className="date-grid">
              {DAYS.map((d) => <span key={d} className="date-dow">{d}</span>)}
              {Array.from({ length: 42 }, (_, i) => {
                const n = i - first + 1;
                if (n < 1 || n > length) return <span key={i} />;
                const d = iso(view.y, view.m, n);
                return (
                  <button key={i} type="button" disabled={!!out(d)} aria-pressed={d === value}
                    className={`date-day ${d === value ? 'is-picked' : ''} ${d === today ? 'is-today' : ''}`}
                    onClick={() => close(d)}>{n}</button>
                );
              })}
            </div>
          )}
          {zoom === 'months' && (
            <div className="date-big">
              {MONTHS.map((name, m) => {
                const v = `${view.y}-${two(m + 1)}`;
                const picked = value?.slice(0, 7) === v;
                return (
                  <button key={name} type="button" disabled={!!outOf(v)} aria-pressed={picked}
                    className={`date-day ${picked ? 'is-picked' : ''} ${today.startsWith(v) ? 'is-today' : ''}`}
                    onClick={() => pickMonth(m)}>{name.slice(0, 3)}</button>
                );
              })}
            </div>
          )}
          {zoom === 'years' && (
            <div className="date-big">
              {Array.from({ length: 12 }, (_, i) => String(from + i)).map((y) => {
                const picked = value?.slice(0, 4) === y;
                return (
                  <button key={y} type="button" disabled={!!outOf(y)} aria-pressed={picked}
                    className={`date-day ${picked ? 'is-picked' : ''} ${today.startsWith(y) ? 'is-today' : ''}`}
                    onClick={() => pickYear(Number(y))}>{y}</button>
                );
              })}
            </div>
          )}
          <div className="date-foot">
            {level === 'day' ? (
              <>
                <button type="button" onClick={() => close('')}>Clear</button>
                <button type="button" disabled={!!out(today)} onClick={() => close(today)}>Today</button>
              </>
            ) : (
              <button type="button" onClick={() => close(today.slice(0, level === 'month' ? 7 : 4))}>{level === 'month' ? 'This month' : 'This year'}</button>
            )}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
