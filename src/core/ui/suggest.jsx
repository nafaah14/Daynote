import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './picker.css';

/**
 * A text field with matching names offered in the app's own list under it, in place of
 * <input list> and <datalist>, which ignore the theme. Typing something new is always fine.
 */
const MAX = 6;
const pageZoom = () => parseFloat(getComputedStyle(document.documentElement).zoom) || 1;

export function Suggest({ value, onChange, options, ...rest }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [pos, setPos] = useState(null);
  const ref = useRef(null);
  const t = value.trim().toLowerCase();
  const shown = t ? options.filter((o) => o.toLowerCase().includes(t) && o.toLowerCase() !== t).slice(0, MAX) : [];
  const list = open && shown.length > 0;

  const pick = (o) => { onChange(o); setOpen(false); setActive(-1); };

  useLayoutEffect(() => {
    if (!list) return undefined;
    const place = () => {
      const r = ref.current?.getBoundingClientRect();
      if (!r) return;
      const z = pageZoom();
      setPos({ left: r.left / z, top: (r.bottom + 4) / z, width: r.width / z, maxHeight: 280 });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [list, shown.length]);

  const onKeyDown = (e) => {
    if (!list) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => (i + 1) % shown.length); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => (i <= 0 ? shown.length - 1 : i - 1)); }
    else if (e.key === 'Enter' && shown[active]) { e.preventDefault(); pick(shown[active]); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); }
  };

  return (
    <>
      <input {...rest} ref={ref} className="input" value={value} autoComplete="off"
        onChange={(e) => { onChange(e.target.value); setOpen(true); setActive(-1); }}
        onBlur={() => setOpen(false)} onKeyDown={onKeyDown} />
      {list && createPortal(
        // Pressing in the list must not take focus from the field (that would close it first).
        <div className="picker-pop" role="listbox" style={pos || { visibility: 'hidden' }} onPointerDown={(e) => e.preventDefault()}>
          <div className="picker-list">
            {shown.map((o, i) => (
              <button key={o} type="button" role="option" aria-selected={i === active} tabIndex={-1}
                className={`picker-opt ${i === active ? 'is-active' : ''}`} onClick={() => pick(o)}><span>{o}</span></button>
            ))}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
