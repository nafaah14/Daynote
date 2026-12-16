import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Download, Minus, Plus, Share2, Check, RectangleVertical, RectangleHorizontal } from 'lucide-react';
import { useRepo } from '../../core/db/repo';
import { putFile, formatBytes } from '../../core/files';
import { useBackClose, Select, Toggle } from '../../core/ui/components';
import {
  PAPERS, MARGINS, QUALITY, paperMm, pageCells, fitWidth, fitOnePage, clampScale, unionOf, pagePixels,
} from './pages';
import { boardSvg, elementBoxes, makePdf, overviewOf } from './render';
import { PDF_TYPE, PDF_FILE } from './types';
import { downloadBlob, shareBlob, canShareFile, pdfName } from './share';

const QUALITY_KEY = 'daybook.canvas.quality';

const FITS = [
  { id: 'board', label: 'As on board', hint: 'The pages fall where the board shows them, at full size.' },
  { id: 'width', label: 'Fit width', hint: 'The drawing as wide as one page, as many pages down as it needs.' },
  { id: 'one', label: 'One page', hint: 'Everything shrunk onto a single page.' },
];

function layoutFor(fit, boxes, page) {
  if (fit === 'width') return fitWidth(boxes, page, 1);
  if (fit === 'one') return fitOnePage(boxes, page);
  return { scale: 1, origin: page.origin };
}

/** One page as it will print: the sheet, the margin, and its part of the drawing. */
function PageThumb({ cell, ov, page }) {
  const ref = useRef(null);
  const sheet = paperMm(page);
  useEffect(() => {
    const c = ref.current;
    if (!c || !ov) return;
    const px = pagePixels(page, 'small');
    const k = 220 / Math.max(px.w, px.h);
    c.width = Math.max(1, Math.round(px.w * k));
    c.height = Math.max(1, Math.round(px.h * k));
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(ov.canvas, (cell.x - ov.x) * ov.k, (cell.y - ov.y) * ov.k, cell.w * ov.k, cell.h * ov.k, 0, 0, c.width, c.height);
  }, [cell, ov, page]);
  const m = page.margin;
  return (
    <figure className="cv-thumb">
      <div className="cv-sheet" style={{ aspectRatio: `${sheet.w} / ${sheet.h}`, padding: `${(m / sheet.w) * 100}% ${(m / sheet.w) * 100}%` }}>
        <canvas ref={ref} />
      </div>
      <figcaption>{cell.n}</figcaption>
    </figure>
  );
}

/** The whole drawing with the page frames on it; drag to move where the pages fall. */
function Overview({ ov, boxes, cells, allCells, onDrag, onDragEnd }) {
  const svgRef = useRef(null);
  const drag = useRef(null);
  const [frozen, setFrozen] = useState(null);
  const url = useMemo(() => (ov ? ov.canvas.toDataURL('image/png') : null), [ov]);

  const live = useMemo(() => {
    const u = unionOf([...boxes, ...allCells]);
    if (!u) return null;
    const pad = Math.max(u.maxX - u.minX, u.maxY - u.minY) * 0.04;
    return { x: u.minX - pad, y: u.minY - pad, w: u.maxX - u.minX + 2 * pad, h: u.maxY - u.minY + 2 * pad };
  }, [boxes, allCells]);
  const view = frozen || live;
  if (!view) return null;
  const printed = new Set(cells.map((c) => `${c.col}:${c.row}`));
  const font = Math.max(view.w, view.h) / 28;

  const down = (e) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, k: view.w / svgRef.current.clientWidth };
    setFrozen(view);
  };
  const move = (e) => {
    if (!drag.current) return;
    const d = drag.current;
    onDrag((e.clientX - d.x) * d.k, (e.clientY - d.y) * d.k);
  };
  const up = () => {
    if (!drag.current) return;
    drag.current = null;
    setFrozen(null);
    onDragEnd();
  };

  return (
    <svg ref={svgRef} className="cv-ov" viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      role="img" aria-label="The drawing with its pages. Drag to move the pages.">
      {url && <image href={url} x={ov.x} y={ov.y} width={ov.w} height={ov.h} preserveAspectRatio="none" />}
      {allCells.map((c) => {
        const on = printed.has(`${c.col}:${c.row}`);
        const n = cells.find((x) => x.col === c.col && x.row === c.row)?.n;
        return (
          <g key={`${c.col}:${c.row}`} className={on ? 'is-page' : 'is-blank'}>
            <rect x={c.x} y={c.y} width={c.w} height={c.h} vectorEffect="non-scaling-stroke" />
            {on && <text x={c.x + font * 0.4} y={c.y + font * 1.1} fontSize={font}>{n}</text>}
          </g>
        );
      })}
    </svg>
  );
}

export default function PrintPreview({ boardId, title, elements, files, page, onPage, onClose }) {
  useBackClose(onClose);
  const repo = useRepo();
  const boxes = useMemo(() => elementBoxes(elements), [elements]);
  const [fit, setFit] = useState('board');
  const [scale, setScale] = useState(1);
  const [origin, setOrigin] = useState(page.origin);
  const [quality, setQualityState] = useState(() => (QUALITY[localStorage.getItem(QUALITY_KEY)] ? localStorage.getItem(QUALITY_KEY) : 'standard'));
  const [skipBlank, setSkipBlank] = useState(true);
  const [ov, setOv] = useState(null);
  const [busy, setBusy] = useState(null);
  const [result, setResult] = useState(null);
  const [err, setErr] = useState('');
  const dragFrom = useRef(null);

  useEffect(() => {
    let off = false;
    (async () => {
      const art = await boardSvg(elements, files);
      const o = await overviewOf(art, boxes);
      if (!off) setOv(o);
    })().catch((e) => { if (!off) setErr(e?.message || 'The preview could not be drawn.'); });
    return () => { off = true; };
  }, [elements, files, boxes]);

  // Paper, turn or margin changed: lay out again the way that was picked.
  useEffect(() => {
    if (fit === 'custom') return;
    const l = layoutFor(fit, boxes, page);
    setScale(l.scale);
    setOrigin(l.origin);
  }, [fit, boxes, page]);

  const cells = useMemo(() => pageCells(boxes, page, { origin, scale, skipBlank }), [boxes, page, origin, scale, skipBlank]);
  const allCells = useMemo(() => pageCells(boxes, page, { origin, scale, skipBlank: false }), [boxes, page, origin, scale]);

  const setQuality = (q) => { setQualityState(q); localStorage.setItem(QUALITY_KEY, q); };
  const zoomTo = (s) => {
    // Grow or shrink around the drawing's top-left, so it stays where it is on page 1.
    const u = unionOf(boxes);
    const next = clampScale(s);
    if (u) {
      setOrigin((o) => ({ x: u.minX - ((u.minX - o.x) * scale) / next, y: u.minY - ((u.minY - o.y) * scale) / next }));
    }
    setScale(next);
    setFit('custom');
  };
  const onDrag = (dx, dy) => {
    if (!dragFrom.current) dragFrom.current = origin;
    setOrigin({ x: dragFrom.current.x + dx, y: dragFrom.current.y + dy });
    setFit('custom');
  };

  const create = async () => {
    if (!cells.length) return;
    setResult(null);
    setBusy({ done: 0, total: cells.length });
    try {
      const blob = await makePdf({
        elements, files, page, cells, quality, title,
        onProgress: (done, total) => setBusy({ done, total }),
      });
      const name = pdfName(title);
      const rec = repo.draft(PDF_TYPE, {
        title: title || 'Untitled board',
        links: [{ rel: 'board', id: boardId }],
        data: { boardId, pages: cells.length, paper: page.paper, orient: page.orient, quality, size: blob.size, name },
      });
      let saved = false;
      let error = '';
      try {
        await putFile(rec.id, PDF_FILE, blob);
        await repo.bulkWrite([rec]);
        saved = true;
      } catch (e) {
        error = e?.message || 'Could not keep it on the server.';
      }
      setResult({ blob, name, saved, error });
    } catch (e) {
      setErr(e?.message || 'The PDF could not be made.');
    } finally {
      setBusy(null);
    }
  };

  const share = async () => {
    try {
      if (!(await shareBlob(result.blob, result.name))) downloadBlob(result.blob, result.name);
    } catch (e) { setErr(e?.message || 'Could not share.'); }
  };

  const sheet = paperMm(page);
  const px = pagePixels(page, quality);

  return (
    <div className="cv-print" role="dialog" aria-modal="true" aria-label="Make a PDF">
      <header className="cv-bar">
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Back to the board"><ArrowLeft size={19} /></button>
        <h2 className="cv-print-title">Make a PDF</h2>
        <span className="cv-status">{cells.length} page{cells.length === 1 ? '' : 's'}</span>
        <div className="cv-bar-actions">
          <button type="button" className="cv-btn is-primary" onClick={create} disabled={!!busy || !cells.length}>
            <Download size={17} /><span>{busy ? `Page ${Math.min(busy.done + 1, busy.total)} of ${busy.total}` : 'Create PDF'}</span>
          </button>
        </div>
      </header>

      <div className="cv-print-body">
        <section className="cv-print-main">
          {!boxes.length ? (
            <p className="cv-print-empty">Nothing on the board yet — draw something or add pictures first.</p>
          ) : (
            <>
              <div className="cv-ov-wrap">
                <Overview ov={ov} boxes={boxes} cells={cells} allCells={allCells}
                  onDrag={onDrag} onDragEnd={() => { dragFrom.current = null; }} />
                <p className="cv-hint">Drag to move where the pages fall. Dashed pages are blank{skipBlank ? ' and left out' : ''}.</p>
              </div>
              <div className="cv-thumbs">
                {cells.map((c) => <PageThumb key={`${c.col}:${c.row}`} cell={c} ov={ov} page={page} />)}
              </div>
            </>
          )}
        </section>

        <aside className="cv-print-side">
          {err && <p className="cv-error">{err}</p>}
          {result && (
            <div className={`cv-result ${result.saved ? 'is-ok' : 'is-wait'}`}>
              <strong>{result.saved ? <><Check size={15} /> Saved to PDFs</> : 'Made, but not kept'}</strong>
              <span>{cells.length} page{cells.length === 1 ? '' : 's'} · {formatBytes(result.blob.size)}</span>
              {result.error && <span>{result.error} You can still download it.</span>}
              <div className="cv-result-actions">
                <button type="button" className="btn btn-sm" onClick={() => downloadBlob(result.blob, result.name)}><Download size={14} /> Download</button>
                {canShareFile(result.blob, result.name) && (
                  <button type="button" className="btn btn-sm" onClick={share}><Share2 size={14} /> Share</button>
                )}
              </div>
            </div>
          )}

          <div className="cv-field">
            <span className="cv-label">Paper</span>
            <div className="cv-row">
              <Select value={page.paper} onChange={(e) => onPage({ paper: e.target.value })}>
                {Object.entries(PAPERS).map(([id, p]) => <option key={id} value={id}>{p.label}</option>)}
              </Select>
              <div className="cv-seg" role="group" aria-label="Orientation">
                <button type="button" className={page.orient === 'portrait' ? 'is-on' : ''} onClick={() => onPage({ orient: 'portrait' })} title="Portrait">
                  <RectangleVertical size={16} />
                </button>
                <button type="button" className={page.orient === 'landscape' ? 'is-on' : ''} onClick={() => onPage({ orient: 'landscape' })} title="Landscape">
                  <RectangleHorizontal size={16} />
                </button>
              </div>
            </div>
            <span className="cv-sub">{Math.round(sheet.w)} × {Math.round(sheet.h)} mm · the board's page outlines follow this</span>
          </div>

          <div className="cv-field">
            <span className="cv-label">Margins</span>
            <div className="cv-seg is-wide" role="group" aria-label="Margins">
              {MARGINS.map((m) => (
                <button key={m.mm} type="button" className={page.margin === m.mm ? 'is-on' : ''} onClick={() => onPage({ margin: m.mm })}>{m.label}</button>
              ))}
            </div>
          </div>

          <div className="cv-field">
            <span className="cv-label">Fit</span>
            <div className="cv-seg is-wide" role="group" aria-label="Fit">
              {FITS.map((f) => (
                <button key={f.id} type="button" className={fit === f.id ? 'is-on' : ''} onClick={() => setFit(f.id)}>{f.label}</button>
              ))}
            </div>
            <span className="cv-sub">{fit === 'custom' ? 'Your own size and position.' : FITS.find((f) => f.id === fit)?.hint}</span>
          </div>

          <div className="cv-field">
            <span className="cv-label">Size on paper · {Math.round(scale * 100)} %</span>
            <div className="cv-row">
              <button type="button" className="icon-btn" onClick={() => zoomTo(scale / 1.1)} aria-label="Smaller"><Minus size={16} /></button>
              <input type="range" min={10} max={400} step={1} value={Math.round(scale * 100)} className="cv-range"
                onChange={(e) => zoomTo(Number(e.target.value) / 100)} aria-label="Size on paper" />
              <button type="button" className="icon-btn" onClick={() => zoomTo(scale * 1.1)} aria-label="Larger"><Plus size={16} /></button>
            </div>
          </div>

          <div className="cv-field">
            <span className="cv-label">Quality</span>
            <div className="cv-seg is-wide" role="group" aria-label="Quality">
              {Object.entries(QUALITY).map(([id, q]) => (
                <button key={id} type="button" className={quality === id ? 'is-on' : ''} onClick={() => setQuality(id)}>{q.label}</button>
              ))}
            </div>
            <span className="cv-sub">{QUALITY[quality].dpi} dpi · each page {px.w} × {px.h} pixels</span>
          </div>

          <div className="cv-field cv-row is-between">
            <span className="cv-label">Leave out blank pages</span>
            <Toggle checked={skipBlank} onChange={setSkipBlank} label="Leave out blank pages" />
          </div>
        </aside>
      </div>
    </div>
  );
}
