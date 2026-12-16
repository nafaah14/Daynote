import { useEffect, useState } from 'react';
import { CaptureUpdateAction, newElementWith } from '@excalidraw/excalidraw';
import { X } from 'lucide-react';
import { widthAt, sliderOf } from './pages';

/**
 * The Pen panel: more than Excalidraw's three widths and five colours. A width slider (fine
 * at the thin end), a full palette plus any colour, opacity, line style, and pen presets.
 * It sets what the next stroke / shape gets, and changes whatever is selected too. The last
 * pen is kept per device and comes back when a board opens.
 */

const PEN_KEY = 'daybook.canvas.pen';


// Excalidraw stores light-theme colours and inverts the board in dark mode.
export const COLOURS = [
  '#1e1e1e', '#495057', '#868e96', '#ced4da', '#ffffff',
  '#c92a2a', '#e03131', '#ff8787', '#e8590c', '#fd7e14',
  '#f08c00', '#fab005', '#ffd43b', '#2f9e44', '#40c057',
  '#8ce99a', '#0c8599', '#22b8cf', '#1971c2', '#228be6',
  '#74c0fc', '#5f3dc4', '#7950f2', '#ae3ec9', '#e64980',
  '#f783ac', '#846358', '#a5d8ff', '#b2f2bb', '#ffec99',
];

export const PRESETS = [
  { id: 'fine', label: 'Fine pen', pen: { strokeWidth: 0.6, opacity: 100 } },
  { id: 'pen', label: 'Pen', pen: { strokeWidth: 1.5, opacity: 100 } },
  { id: 'marker', label: 'Marker', pen: { strokeWidth: 5, opacity: 100 } },
  { id: 'highlighter', label: 'Highlighter', pen: { strokeWidth: 12, opacity: 35, strokeColor: '#fab005' } },
];

const STYLES = [
  { id: 'solid', label: 'Solid', dash: undefined },
  { id: 'dashed', label: 'Dashed', dash: '8 6' },
  { id: 'dotted', label: 'Dotted', dash: '1.5 5' },
];

export function savedPen() {
  try {
    const p = JSON.parse(localStorage.getItem(PEN_KEY) || 'null');
    if (!p) return {};
    const out = {};
    if (typeof p.strokeColor === 'string') out.currentItemStrokeColor = p.strokeColor;
    if (Number.isFinite(p.strokeWidth)) out.currentItemStrokeWidth = p.strokeWidth;
    if (Number.isFinite(p.opacity)) out.currentItemOpacity = p.opacity;
    if (['solid', 'dashed', 'dotted'].includes(p.strokeStyle)) out.currentItemStrokeStyle = p.strokeStyle;
    return out;
  } catch {
    return {};
  }
}

const penOf = (st) => ({
  strokeColor: st.currentItemStrokeColor,
  strokeWidth: st.currentItemStrokeWidth,
  opacity: st.currentItemOpacity,
  strokeStyle: st.currentItemStrokeStyle,
});

/** What the panel shows: the first selected drawing's look, else the pen's. */
function shownPen(api, st) {
  const sel = st.selectedElementIds || {};
  const el = Object.keys(sel).length
    ? api.getSceneElements().find((e) => sel[e.id] && e.type !== 'image')
    : null;
  const pen = penOf(st);
  if (!el) return pen;
  return {
    strokeColor: el.strokeColor,
    strokeWidth: el.type === 'text' ? pen.strokeWidth : el.strokeWidth,
    opacity: el.opacity,
    strokeStyle: el.strokeStyle || pen.strokeStyle,
  };
}

const APP_KEY = { strokeColor: 'currentItemStrokeColor', strokeWidth: 'currentItemStrokeWidth', opacity: 'currentItemOpacity', strokeStyle: 'currentItemStrokeStyle' };

/** What a selected element takes from a change (pictures keep their own look). */
function forElement(el, patch) {
  if (el.type === 'image') return null;
  const out = { ...patch };
  if (el.type === 'text') { delete out.strokeWidth; delete out.strokeStyle; }
  if (el.type === 'freedraw') delete out.strokeStyle;
  return Object.keys(out).length ? out : null;
}

/**
 * The selection as it was before a slider started moving. A slider changes the drawing live
 * without recording it; on release the old look goes back unrecorded and the final value is
 * applied once, recorded — so one drag is one undo step. (Excalidraw's EVENTUALLY didn't
 * reach the undo stack this way.)
 */
let dragBase = null;

/**
 * Change the pen and anything selected. `live` while a slider moves, then a final call
 * without it when it's let go.
 */
export function applyPen(api, patch, { live = false } = {}) {
  const st = api.getAppState();
  const appState = {};
  for (const [k, v] of Object.entries(patch)) appState[APP_KEY[k]] = v;
  const sel = st.selectedElementIds || {};
  const scene = api.getSceneElementsIncludingDeleted();
  const picked = scene.filter((el) => sel[el.id] && !el.isDeleted && forElement(el, patch));

  if (live && !dragBase) dragBase = new Map(picked.map((el) => [el.id, el]));
  const base = dragBase;
  if (!live && base) {
    dragBase = null;
    // The look from before the drag, back without a record, so the change below is one step.
    api.updateScene({ elements: scene.map((el) => base.get(el.id) || el), captureUpdate: CaptureUpdateAction.NEVER });
  }

  const from = (el) => (base && base.get(el.id)) || el;
  const elements = api.getSceneElementsIncludingDeleted().map((el) => {
    if (!sel[el.id] || el.isDeleted) return el;
    const p = forElement(el, patch);
    return p ? newElementWith(from(el), p) : el;
  });
  api.updateScene({
    appState,
    ...(picked.length ? { elements } : {}),
    captureUpdate: picked.length && !live ? CaptureUpdateAction.IMMEDIATELY : CaptureUpdateAction.NEVER,
  });
  if (!live) {
    try {
      localStorage.setItem(PEN_KEY, JSON.stringify({ ...penOf(st), ...patch }));
    } catch { /* private mode */ }
  }
}

/** A wiggle drawn at the stroke's look, for the panel's preview and the presets. */
function Sample({ width, colour, opacity, dash, freedraw = true, h = 36 }) {
  // A freehand stroke's thickness is about 2.5 × its strokeWidth (perfect-freehand size 4.25×,
  // thinned). Drawn in screen pixels (non-scaling stroke), so it is the board at 100 %.
  const px = Math.max(0.6, freedraw ? width * 2.5 : width);
  return (
    <svg className="cv-pen-sample" viewBox={`0 0 120 ${h}`} preserveAspectRatio="none" height={h} aria-hidden="true">
      <path d={`M ${6 + px / 2} ${h / 2 + 6} C 30 ${h / 2 - 14}, 50 ${h / 2 + 16}, 72 ${h / 2} S 104 ${h / 2 - 8}, ${114 - px / 2} ${h / 2 - 4}`}
        fill="none" stroke={colour} strokeOpacity={opacity / 100} strokeWidth={Math.min(px, h - 4)}
        strokeLinecap="round" strokeDasharray={dash} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** The button in the top bar: the pen's colour and thickness. */
export function PenButton({ api, tick, open, onToggle }) {
  void tick;
  const pen = api ? shownPen(api, api.getAppState()) : {};
  const colour = pen.strokeColor || '#1e1e1e';
  const w = pen.strokeWidth || 1;
  return (
    <button type="button" className={`cv-btn cv-pen-btn ${open ? 'is-on' : ''}`} onClick={onToggle} aria-expanded={open} title="Pen: colour, width, opacity">
      <span className="cv-pen-dot cv-ink" style={{ background: colour, width: Math.max(6, Math.min(18, 4 + w * 1.4)), height: Math.max(6, Math.min(18, 4 + w * 1.4)) }} />
      <span>Pen</span>
    </button>
  );
}

export function PenPanel({ api, tick, dark, onClose }) {
  void tick;
  const st = api.getAppState();
  const pen = shownPen(api, st);
  const [slider, setSlider] = useState(() => sliderOf(pen.strokeWidth || 1));
  const [custom, setCustom] = useState(pen.strokeColor || '#1e1e1e');

  // Follow changes made in Excalidraw's own panel.
  useEffect(() => { setSlider(sliderOf(pen.strokeWidth || 1)); }, [pen.strokeWidth]);

  useEffect(() => {
    const key = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);

  const selected = Object.keys(st.selectedElementIds || {}).length;
  const tool = st.activeTool?.type;
  const isFree = tool === 'freedraw' || tool === 'selection' || !tool;
  const style = STYLES.find((s) => s.id === pen.strokeStyle) || STYLES[0];
  const width = widthAt(slider);

  const setWidth = (t, commit) => {
    setSlider(t);
    applyPen(api, { strokeWidth: widthAt(t) }, { live: !commit });
  };
  const preset = (p) => {
    applyPen(api, p.pen);
    api.setActiveTool({ type: 'freedraw' });
  };

  return (
    <>
      <div className="cv-pen-scrim" onPointerDown={onClose} />
      <section className={`cv-pen ${dark ? 'is-dark' : ''}`} role="dialog" aria-label="Pen">
        <header className="cv-pen-head">
          <strong>Pen</strong>
          <span className="cv-sub">{selected ? `Changes the ${selected} selected and what you draw next` : 'For what you draw next'}</span>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </header>

        <div className="cv-pen-presets">
          {PRESETS.map((p) => {
            const c = p.pen.strokeColor || pen.strokeColor;
            const on = Math.abs(p.pen.strokeWidth - pen.strokeWidth) < 0.01 && p.pen.opacity === pen.opacity && (!p.pen.strokeColor || p.pen.strokeColor === pen.strokeColor);
            return (
              <button key={p.id} type="button" className={`cv-pen-preset ${on ? 'is-on' : ''}`} onClick={() => preset(p)}>
                <span className="cv-ink"><Sample width={p.pen.strokeWidth} colour={c} opacity={p.pen.opacity} h={28} /></span>
                <span>{p.label}</span>
              </button>
            );
          })}
        </div>

        <div className="cv-pen-preview cv-ink">
          <Sample width={width} colour={pen.strokeColor} opacity={pen.opacity} dash={isFree ? undefined : style.dash} freedraw={isFree} h={44} />
        </div>

        <div className="cv-field">
          <span className="cv-label">Width · {width}</span>
          <input type="range" className="cv-range" min={0} max={100} step={1} value={slider}
            onChange={(e) => setWidth(Number(e.target.value), false)}
            onPointerUp={(e) => setWidth(Number(e.currentTarget.value), true)}
            onKeyUp={(e) => setWidth(Number(e.currentTarget.value), true)}
            onBlur={(e) => { if (dragBase) setWidth(Number(e.currentTarget.value), true); }}
            aria-label="Stroke width" />
        </div>

        <div className="cv-field">
          <span className="cv-label">Colour</span>
          <div className="cv-pen-colours">
            {COLOURS.map((c) => (
              <button key={c} type="button" className={`cv-swatch cv-ink ${pen.strokeColor === c ? 'is-on' : ''}`}
                style={{ background: c }} onClick={() => applyPen(api, { strokeColor: c })} aria-label={c} title={c} />
            ))}
            <label className="cv-swatch is-custom" title="Any colour">
              <input type="color" value={/^#[0-9a-f]{6}$/i.test(custom) ? custom : '#1e1e1e'}
                onChange={(e) => { setCustom(e.target.value); applyPen(api, { strokeColor: e.target.value }); }}
                aria-label="Any colour" />
            </label>
          </div>
        </div>

        <div className="cv-field">
          <span className="cv-label">Opacity · {pen.opacity} %</span>
          <input type="range" className="cv-range" min={5} max={100} step={5} value={pen.opacity}
            onChange={(e) => applyPen(api, { opacity: Number(e.target.value) }, { live: true })}
            onPointerUp={(e) => applyPen(api, { opacity: Number(e.currentTarget.value) })}
            aria-label="Opacity" />
        </div>

        <div className="cv-field">
          <span className="cv-label">Line style <span className="cv-sub">· shapes, lines and arrows</span></span>
          <div className="cv-seg is-wide" role="group" aria-label="Line style">
            {STYLES.map((s) => (
              <button key={s.id} type="button" className={style.id === s.id ? 'is-on' : ''} onClick={() => applyPen(api, { strokeStyle: s.id })}>{s.label}</button>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}
