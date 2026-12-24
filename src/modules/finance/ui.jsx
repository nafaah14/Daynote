import { ChevronLeft, ChevronRight } from 'lucide-react';
import { DateField } from '../../core/ui/date';
import { CAT } from './categories';
import { iconOf } from './icons';
import { fmt, monthLabel, shiftMonth, thisMonth, isYear, mvrOf, shortDay } from './money';

/**
 * Month | Year, then ‹ December 2026 › (or ‹ 2026 ›) — never past today. Switching to Year keeps
 * the month's year; back to Month opens this month in that year (or its December).
 */
export function MonthBar({ value, onChange }) {
  const year = isYear(value);
  const last = year ? thisMonth().slice(0, 4) : thisMonth();
  const toMonth = () => {
    const now = thisMonth();
    onChange(value === now.slice(0, 4) ? now : `${value}-12`);
  };
  return (
    <div className="fin-period">
      <div className="segmented fin-period-seg" role="radiogroup" aria-label="Show a">
        <button type="button" role="radio" aria-checked={!year} className={`segment ${!year ? 'is-on' : ''}`} onClick={() => year && toMonth()}>Month</button>
        <button type="button" role="radio" aria-checked={year} className={`segment ${year ? 'is-on' : ''}`} onClick={() => !year && onChange(value.slice(0, 4))}>Year</button>
      </div>
      <div className="fin-month" role="group" aria-label={year ? 'Year' : 'Month'}>
        <button type="button" className="fin-month-btn" aria-label={year ? 'Previous year' : 'Previous month'} onClick={() => onChange(shiftMonth(value, -1))}>
          <ChevronLeft size={18} />
        </button>
        <DateField level={year ? 'year' : 'month'} value={value} max={last} onChange={(e) => onChange(e.target.value)}
          className={`fin-month-label ${year ? 'is-year' : ''}`} label={monthLabel(value)}
          aria-label={`${monthLabel(value)}: pick another ${year ? 'year' : 'month'}`} />
        <button type="button" className="fin-month-btn" aria-label={year ? 'Next year' : 'Next month'} disabled={value >= last} onClick={() => onChange(shiftMonth(value, 1))}>
          <ChevronRight size={18} />
        </button>
      </div>
    </div>
  );
}

/** A category's icon in its round badge. */
export function CatBadge({ id, size = 'md' }) {
  const c = CAT[id] || CAT.other;
  const Icon = iconOf(c.id);
  return (
    <span className={`fin-cat-badge is-${size} cat-${c.in ? 'income' : c.id}`} title={c.label} aria-hidden>
      <Icon size={size === 'sm' ? 14 : 16} strokeWidth={2} />
    </span>
  );
}

/** − MVR 120.50 / + MVR 3,000.00, in the money-out / money-in tones (muted when not counted). */
export function Amount({ dir, value, est, muted, cur = 'MVR' }) {
  return (
    <span className={`fin-amt ${dir === 'in' ? 'is-in' : 'is-out'} ${muted ? 'is-muted' : ''}`}>
      {dir === 'in' ? '+' : '−'}{est ? '≈ ' : ''}<small>{cur}</small> {fmt(value)}
    </span>
  );
}

/** A transaction in a list of ties or of ones to pick. Without `onOpen` it's only shown. */
export function MiniTxn({ fin, t, label, note, warn, onOpen, end }) {
  const { value, est } = mvrOf(t.data, fin.settings);
  const Tag = onOpen ? 'button' : 'div';
  return (
    <Tag className="fin-mini" {...(onOpen ? { type: 'button', onClick: onOpen } : {})}>
      <span className="fin-mini-body">
        {label && <small>{label}</small>}
        <span className="fin-mini-name">{t.title}</span>
        <small>{shortDay(t.data.date)}{t.data.time ? ` ${t.data.time}` : ''} · {t.data.account || 'Unknown account'} · #{fin.refs.get(t.id)}{note ? ` · ${note}` : ''}</small>
        {warn && <small className="fin-warn">{warn}</small>}
      </span>
      <Amount dir={t.data.dir} value={value} est={est} />
      {end}
    </Tag>
  );
}
