import { Children, Fragment, isValidElement, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search } from 'lucide-react';
import './picker.css';

/**
 * The app's dropdown: a field that opens a themed list under it. Replaces the native <select>,
 * whose phone list (a system dialog) ignores the app's theme.
 *
 * `Select` (components.jsx) renders this from ordinary <option> / <optgroup> children, and
 * onChange still gets `e.target.value` — so every screen moved over without changes.
 *
 * Back button: opening pushes a history entry; Back closes the list (and only the list — a
 * Sheet under it stays open). A pick closes the list first and reports the value once that
 * entry is gone, so a screen that writes its filters to the URL on change never has its new
 * URL popped by the list closing.
 */

const textOf = (children) => Children.toArray(children).map((c) => (typeof c === 'string' || typeof c === 'number' ? c : textOf(c?.props?.children))).join('');

/** <option> / <optgroup> children (fragments and arrays too) → [{ value, label, disabled } | { heading }]. */
export function readOptions(children) {
  const out = [];
  const walk = (nodes) => Children.forEach(nodes, (n) => {
    if (!isValidElement(n)) return;
    if (n.type === Fragment) return walk(n.props.children);
    if (n.type === 'optgroup') { out.push({ heading: n.props.label }); return walk(n.props.children); }
    if (n.type === 'option') {
      const label = textOf(n.props.children);
      out.push({ value: String(n.props.value ?? label), label, disabled: !!n.props.disabled });
    }
  });
  walk(children);
  return out;
}

const SEARCH_FROM = 12;
let seq = 0;

/** The page's CSS zoom (html is zoomed on phones): rects come back scaled, fixed offsets are not. */
const pageZoom = () => parseFloat(getComputedStyle(document.documentElement).zoom) || 1;

export function Picker({ options, value, onChange, disabled, className = '', style, placeholder = 'Choose…', id, title, allowNew = false, 'aria-label': ariaLabel }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(-1);
  const [pos, setPos] = useState(null);
  const fieldRef = useRef(null);
  const listRef = useRef(null);
  const searchRef = useRef(null);
  const pending = useRef(undefined);
  const pushed = useRef(false);
  const viaMouse = useRef(false);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const cur = String(value ?? '');
  const picked = options.find((o) => !o.heading && o.value === cur);
  const searchable = allowNew || options.filter((o) => !o.heading).length > SEARCH_FROM;

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return options;
    const found = options.filter((o) => !o.heading && o.label.toLowerCase().includes(t));
    // `allowNew`: what was typed can be picked as it is, offered last so a match comes first.
    if (allowNew && !found.some((o) => o.label.toLowerCase() === t)) found.push({ value: q.trim(), label: `New: ${q.trim()}` });
    return found;
  }, [options, q, allowNew]);
  const choosable = shown.map((o, i) => (o.heading || o.disabled ? -1 : i)).filter((i) => i >= 0);

  // Closing: drop our history entry, then report the pick (see the note above).
  const finish = () => {
    setOpen(false);
    setQ('');
    const v = pending.current;
    pending.current = undefined;
    if (v !== undefined && v !== cur) onChangeRef.current?.({ target: { value: v }, currentTarget: { value: v } });
    fieldRef.current?.focus({ preventScroll: true });
  };
  const finishRef = useRef(finish);
  finishRef.current = finish;

  const close = (v) => {
    pending.current = v;
    if (pushed.current) window.history.back(); // popstate → finish
    else finish();
  };

  useEffect(() => {
    if (!open) return;
    const myId = ++seq;
    window.history.pushState({ picker: myId }, '');
    pushed.current = true;
    const onPop = () => { pushed.current = false; finishRef.current(); };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      // Unmounted while open (the screen went away): take our entry back off.
      if (pushed.current) { pushed.current = false; window.history.back(); }
    };
  }, [open]);

  // Place the list under the field (above it only when there's clearly more room there).
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const el = fieldRef.current;
      if (!el) return;
      const z = pageZoom();
      const r = el.getBoundingClientRect();
      const vh = (window.visualViewport?.height || window.innerHeight);
      // A searched list on a touch screen hangs from the top at one size: the keyboard and the
      // results would otherwise move the search box.
      if (searchable && !viaMouse.current) {
        const height = Math.min(520, vh - 24) / z;
        setPos({ left: 12 / z, width: (window.innerWidth - 24) / z, top: ((window.visualViewport?.offsetTop || 0) + 12) / z, height, maxHeight: height, up: false });
        return;
      }
      const below = vh - r.bottom - 12;
      const above = r.top - 12;
      const want = Math.min(340, (listRef.current?.scrollHeight || 340) + 2);
      const up = below < Math.min(want, 220) && above > below;
      const room = Math.max(140, up ? above : below);
      const width = Math.max(r.width, 200);
      const left = Math.min(Math.max(8, r.left), window.innerWidth - width - 8);
      setPos({
        left: left / z, width: width / z, maxHeight: Math.min(340, room) / z,
        ...(up ? { bottom: (window.innerHeight - r.top + 4) / z } : { top: (r.bottom + 4) / z }),
        up,
      });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    window.visualViewport?.addEventListener('resize', place);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      window.visualViewport?.removeEventListener('resize', place);
    };
  }, [open, shown.length, searchable]);

  // Opening: mark the picked one and bring it into view; focus search only with a mouse
  // (on a phone that would pop the keyboard up over the list).
  useEffect(() => {
    if (!open) return;
    const i = shown.findIndex((o) => !o.heading && o.value === cur);
    setActive(i >= 0 ? i : choosable[0] ?? -1);
    requestAnimationFrame(() => {
      listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
      if (searchable && viaMouse.current) searchRef.current?.focus({ preventScroll: true });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // A tap or click anywhere else only closes it, like a native list: the tap doesn't also
  // press what's under it. (A link pressed then would navigate before the list's history
  // entry is gone, and taking that entry off would undo the navigation.)
  useEffect(() => {
    if (!open) return;
    const swallow = (e) => { e.preventDefault(); e.stopPropagation(); };
    let unswallow = null;
    const onDown = (e) => {
      if (listRef.current?.contains(e.target) || fieldRef.current?.contains(e.target)) return;
      swallow(e);
      document.addEventListener('click', swallow, true);
      const t = setTimeout(() => document.removeEventListener('click', swallow, true), 600);
      unswallow = () => { clearTimeout(t); document.removeEventListener('click', swallow, true); };
      close(undefined);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      // Keep swallowing the click that follows this pointerdown, then stop.
      if (unswallow) setTimeout(unswallow, 600);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const move = (d) => {
    if (!choosable.length) return;
    const at = choosable.indexOf(active);
    const next = choosable[(at + d + choosable.length) % choosable.length] ?? choosable[0];
    setActive(next);
    listRef.current?.querySelector(`[data-i="${next}"]`)?.scrollIntoView({ block: 'nearest' });
  };

  const onKey = (e) => {
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); viaMouse.current = true; setOpen(true); }
      return;
    }
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (e.key === 'Enter') {
      // Typed a search and pressed Enter: the first match.
      e.preventDefault();
      const o = shown[active] || shown.find((x) => !x.heading && !x.disabled);
      if (o && !o.heading && !o.disabled) close(o.value);
    }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(undefined); }
    else if (e.key === 'Tab') close(undefined);
    else if (!searchable && e.key.length === 1) {
      // Type to jump, like a native select.
      const k = e.key.toLowerCase();
      const i = shown.findIndex((o, j) => j > active && !o.heading && o.label.toLowerCase().startsWith(k));
      const j = i >= 0 ? i : shown.findIndex((o) => !o.heading && o.label.toLowerCase().startsWith(k));
      if (j >= 0) { setActive(j); listRef.current?.querySelector(`[data-i="${j}"]`)?.scrollIntoView({ block: 'nearest' }); }
    }
  };

  return (
    <>
      <button
        ref={fieldRef} type="button" id={id} title={title} style={style}
        className={`input picker-field ${open ? 'is-open' : ''} ${className}`}
        disabled={disabled} aria-haspopup="listbox" aria-expanded={open} aria-label={ariaLabel}
        onPointerDown={(e) => { viaMouse.current = e.pointerType === 'mouse'; }}
        onClick={() => (open ? close(undefined) : setOpen(true))}
        onKeyDown={onKey}
      >
        <span className={`picker-value ${picked ? '' : 'is-empty'}`}>{picked ? picked.label : placeholder}</span>
        <ChevronDown size={16} className="picker-chev" aria-hidden />
      </button>
      {open && createPortal(
        <div
          ref={listRef} className={`picker-pop ${pos?.up ? 'is-up' : ''}`} role="listbox" aria-label={ariaLabel}
          style={pos ? { left: pos.left, width: pos.width, maxHeight: pos.maxHeight, height: pos.height, top: pos.top, bottom: pos.bottom } : { visibility: 'hidden' }}
          onKeyDown={onKey}
        >
          {searchable && (
            <div className="picker-search">
              <Search size={14} aria-hidden />
              <input ref={searchRef} value={q} placeholder="Search" onChange={(e) => { setQ(e.target.value); setActive(-1); }} />
            </div>
          )}
          <div className="picker-list">
            {shown.length === 0 && <div className="picker-none">Nothing matches</div>}
            {shown.map((o, i) => (o.heading
              ? <div key={`h${i}`} className="picker-head">{o.heading}</div>
              : (
                <button
                  key={`${o.value}-${i}`} type="button" data-i={i} role="option" aria-selected={o.value === cur}
                  disabled={o.disabled}
                  className={`picker-opt ${o.value === cur ? 'is-picked' : ''} ${i === active ? 'is-active' : ''}`}
                  onPointerEnter={() => setActive(i)}
                  onClick={() => close(o.value)}
                >
                  <span>{o.label || ' '}</span>
                  {o.value === cur && <Check size={15} aria-hidden />}
                </button>
              )))}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
