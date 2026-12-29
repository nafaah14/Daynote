import { useEffect, useState } from 'react';
import { ArrowUp, Check, ChevronDown, Plus } from 'lucide-react';
import { OneLine } from './components';
import './kit.css';

/**
 * The building blocks of the module screens since v1.2 (Reminders first, then Tasks, Lists,
 * Links, Notes and Payments): count tiles that double as filters, section headings, rounded
 * cards with a round tick or an icon, a row of filter chips, and the add bar that floats
 * above the bottom bar. Colours come from tokens, so every theme works.
 */

/** Tiles with a count each. `value` is the selected tile's id (or null); tapping it again clears. */
export function Tiles({ tiles, value, onChange, cols = 3, label = 'Show' }) {
  return (
    <div className="kit-tiles" role="tablist" aria-label={label} style={{ '--cols': cols }}>
      {tiles.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={value === t.id}
          className={`kit-tile ${value === t.id ? 'is-on' : ''} ${t.big ? 'is-big' : ''}`}
          style={{ '--tile': t.color }}
          onClick={() => onChange(value === t.id && !t.sticky ? null : t.id)}
        >
          <span className="kit-tile-icon"><t.icon size={17} strokeWidth={2.2} /></span>
          <span className="kit-tile-label">{t.label}</span>
          <span className="kit-tile-count">{t.count}</span>
        </button>
      ))}
    </div>
  );
}

/** "Showing late · Show all" under the tiles while one is picked. */
export function Showing({ label, onClear }) {
  return (
    <button type="button" className="kit-showing" onClick={onClear}>
      Showing {label} · <strong>Show all</strong>
    </button>
  );
}

/** A row of filter chips (tags, categories). `value` '' or null = All. */
export function ChipFilter({ items, value, onChange, allLabel = 'All', format = (x) => x }) {
  if (!items.length) return null;
  return (
    <div className="kit-chips" role="tablist">
      <button type="button" className={`kit-chip ${!value ? 'is-on' : ''}`} onClick={() => onChange(null)}>{allLabel}</button>
      {items.map((x) => (
        <button key={x} type="button" className={`kit-chip ${value === x ? 'is-on' : ''}`}
          onClick={() => onChange(value === x ? null : x)}>{format(x)}</button>
      ))}
    </div>
  );
}

/** A heading over a group of cards: label, count, an optional tone, fold or extra on the right. */
export function Section({ label, count, tone, folded, onToggle, right, children }) {
  const head = (
    <>
      <span className="kit-section-label">
        {onToggle && <ChevronDown size={15} className={`kit-fold ${folded ? 'is-folded' : ''}`} />}
        {label}
      </span>
      <span className="kit-section-right">
        {right}
        {count != null && <span className="kit-section-count">{count}</span>}
      </span>
    </>
  );
  return (
    <section className="kit-section">
      {onToggle ? (
        <button type="button" className={`kit-section-head ${tone || ''}`} onClick={onToggle} aria-expanded={!folded}>{head}</button>
      ) : (
        <h2 className={`kit-section-head ${tone || ''}`}>{head}</h2>
      )}
      {!folded && children}
    </section>
  );
}

export const Cards = ({ children, grid }) => <div className={`kit-cards ${grid ? 'is-grid' : ''}`}>{children}</div>;

/**
 * One item as a card: a round tick (`tick`) or something on the left (`lead`), the title and a
 * meta line, and actions on the right. The middle opens it (`onOpen`) or is a link (`href`).
 */
export function ItemCard({ tick, lead, title, meta, onOpen, href, actions, done, late, children }) {
  const body = (
    <>
      <span className="kit-card-title">{title}</span>
      {meta && <span className="kit-card-meta">{meta}</span>}
    </>
  );
  return (
    <div className={`kit-card ${done ? 'is-done' : ''} ${late ? 'is-late' : ''}`}>
      {tick && (
        <button type="button" className="kit-tick" style={tick.color ? { '--tick': tick.color } : undefined}
          aria-label={tick.label || (tick.done ? 'Mark not done' : 'Mark done')} onClick={tick.onToggle}>
          {tick.done && <Check size={14} strokeWidth={3} />}
        </button>
      )}
      {!tick && lead && <span className="kit-lead">{lead}</span>}
      {href ? (
        <a className="kit-card-body" href={href} target="_blank" rel="noreferrer">{body}</a>
      ) : onOpen ? (
        <button type="button" className="kit-card-body" onClick={onOpen}>{body}</button>
      ) : (
        // Nothing to open (e.g. a title edited in place): a plain block, so inputs inside are valid.
        <div className="kit-card-body is-plain">{body}</div>
      )}
      {actions && <span className="kit-card-actions">{actions}</span>}
      {children}
    </div>
  );
}

/** A small round letter/icon badge for `lead`. */
export const Avatar = ({ children, color }) => (
  <span className="kit-avatar" style={{ '--av': color }}>{children}</span>
);

/** A status pill: tone in | gold | out | muted. */
export const Pill = ({ tone = 'muted', children }) => <span className={`kit-pill is-${tone}`}>{children}</span>;

/**
 * While the add bar's field has focus, the page shrinks to the space above the keyboard
 * (`interactive-widget=resizes-content`) and the bottom bar hides (`html.is-adding`).
 * Without it Android Chrome keeps the page full height and slides the whole view up to show
 * the field, pushing the list off the top — you couldn't see what you'd just added.
 * Only while typing here: on the whole page it would move every fixed element (see
 * useKeyboardInset in components.jsx). iPhone ignores the setting.
 */
const VIEWPORT = 'width=device-width, initial-scale=1.0';
function typingInAddBar(on) {
  const meta = document.querySelector('meta[name="viewport"]');
  if (meta) meta.setAttribute('content', on ? `${VIEWPORT}, interactive-widget=resizes-content` : VIEWPORT);
  document.documentElement.classList.toggle('is-adding', on);
}

/**
 * The add bar, floating above the bottom bar: type and press Enter for a quick add; the round
 * button opens the full form (with what you typed, when the screen passes it on).
 * With a `tray` (Reminders' day and time), it opens over the list while you're adding, and the
 * round button adds once something is typed; the bar itself never moves.
 */
export function AddBar({ value, onChange, onSubmit, placeholder, onMore, moreIcon: MoreIcon, moreLabel, accent, tray, trayOpen }) {
  const [inside, setInside] = useState(false);
  const adds = !!tray && !!value.trim();
  useEffect(() => typingInAddBar(false), []);
  return (
    <form className="kit-add" style={accent ? { '--add': accent } : undefined}
      onFocus={() => setInside(true)}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setInside(false); }}
      onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>
      {tray && (inside || trayOpen || adds) && (
        // A tap on a choice leaves the field focused, so the keyboard stays up.
        <div className="kit-add-tray" onMouseDown={(e) => { if (e.target.tagName !== 'INPUT') e.preventDefault(); }}>{tray}</div>
      )}
      <Plus size={18} className="kit-add-plus" />
      <OneLine className="kit-add-input" value={value} onChange={(e) => onChange(e.target.value)}
        onFocus={() => typingInAddBar(true)} onBlur={() => typingInAddBar(false)}
        placeholder={placeholder} aria-label={placeholder} enterKeyHint="done" />
      {adds ? (
        <button type="submit" className="kit-add-more" aria-label="Add" title="Add" onMouseDown={(e) => e.preventDefault()}>
          <ArrowUp size={20} strokeWidth={2.4} />
        </button>
      ) : onMore && (
        <button type="button" className="kit-add-more" aria-label={moreLabel} title={moreLabel} onClick={onMore}>
          {MoreIcon ? <MoreIcon size={19} /> : <Plus size={19} />}
        </button>
      )}
    </form>
  );
}
