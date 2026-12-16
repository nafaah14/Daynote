/**
 * Page maths for Canvas: the paper grid drawn over a board and the pages a PDF is cut into.
 *
 * Scene units are CSS pixels at 100 % (96 per inch), so an A4 page's printable area is about
 * 718 × 1047 units with 10 mm margins. The grid tiles the printable area (not the whole
 * sheet): whatever sits inside one grid cell prints on one page, and the margin is blank
 * paper around it. `scale` shrinks or grows the drawing on paper (0.5 = half size, so each
 * page holds twice the width of board); `origin` is where page 1's top-left sits on the board.
 */

export const PX_PER_MM = 96 / 25.4;

export const PAPERS = {
  a5: { label: 'A5', w: 148, h: 210 },
  a4: { label: 'A4', w: 210, h: 297 },
  a3: { label: 'A3', w: 297, h: 420 },
  letter: { label: 'Letter', w: 215.9, h: 279.4 },
  legal: { label: 'Legal', w: 215.9, h: 355.6 },
};

export const MARGINS = [
  { mm: 0, label: 'None' },
  { mm: 5, label: 'Narrow' },
  { mm: 10, label: 'Normal' },
  { mm: 20, label: 'Wide' },
];

/** Picture quality of the pages: dots per inch and JPEG quality. */
export const QUALITY = {
  small: { label: 'Small file', dpi: 100, jpeg: 0.7 },
  standard: { label: 'Standard', dpi: 150, jpeg: 0.82 },
  high: { label: 'High', dpi: 220, jpeg: 0.9 },
  print: { label: 'Print', dpi: 300, jpeg: 0.92 },
};

export const DEFAULT_PAGE = { paper: 'a4', orient: 'portrait', margin: 10, origin: { x: 0, y: 0 }, grid: true };

export const MIN_SCALE = 0.1;
export const MAX_SCALE = 4;

export function pageOf(data) {
  const p = { ...DEFAULT_PAGE, ...(data || {}) };
  if (!PAPERS[p.paper]) p.paper = DEFAULT_PAGE.paper;
  if (p.orient !== 'landscape') p.orient = 'portrait';
  p.margin = Math.max(0, Math.min(40, Number(p.margin) || 0));
  p.origin = { x: Number(p.origin?.x) || 0, y: Number(p.origin?.y) || 0 };
  return p;
}

/** The sheet in mm, turned for landscape. */
export function paperMm(page) {
  const { w, h } = PAPERS[page.paper] || PAPERS.a4;
  return page.orient === 'landscape' ? { w: Math.max(w, h), h: Math.min(w, h) } : { w: Math.min(w, h), h: Math.max(w, h) };
}

/** The printable area in mm (sheet less the margin on every side). */
export function printableMm(page) {
  const { w, h } = paperMm(page);
  return { w: Math.max(10, w - 2 * page.margin), h: Math.max(10, h - 2 * page.margin) };
}

/** One grid cell on the board at 100 %, in scene units. */
export function cellPx(page) {
  const { w, h } = printableMm(page);
  return { w: w * PX_PER_MM, h: h * PX_PER_MM };
}

export const clampScale = (s) => Math.max(MIN_SCALE, Math.min(MAX_SCALE, Number(s) || 1));

/** Union of [x, y, w, h] boxes → { minX, minY, maxX, maxY }, or null when there are none. */
export function unionOf(boxes) {
  if (!boxes.length) return null;
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  for (const b of boxes) {
    minX = Math.min(minX, b.x); minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.w); maxY = Math.max(maxY, b.y + b.h);
  }
  return { minX, minY, maxX, maxY };
}

const EPS = 0.5;
const overlaps = (a, b) => a.x < b.x + b.w - EPS && b.x < a.x + a.w - EPS && a.y < b.y + b.h - EPS && b.y < a.y + a.h - EPS;

/**
 * The pages for a print: every cell from `origin` (at `scale`) that the drawing reaches,
 * row by row, each { n, col, row, x, y, w, h } in scene units. With `skipBlank`, cells with
 * nothing in them are left out (pages are numbered after that).
 */
export function pageCells(boxes, page, { origin = page.origin, scale = 1, skipBlank = true } = {}) {
  const u = unionOf(boxes);
  if (!u) return [];
  const cell = cellPx(page);
  const s = clampScale(scale);
  const w = cell.w / s;
  const h = cell.h / s;
  const c0 = Math.floor((u.minX - origin.x + EPS) / w);
  const c1 = Math.floor((u.maxX - origin.x - EPS) / w);
  const r0 = Math.floor((u.minY - origin.y + EPS) / h);
  const r1 = Math.floor((u.maxY - origin.y - EPS) / h);
  const out = [];
  // A drawing thousands of pages across is a mistake, not a print.
  if ((c1 - c0 + 1) * (r1 - r0 + 1) > 2000) return out;
  for (let row = r0; row <= r1; row++) {
    for (let col = c0; col <= c1; col++) {
      const rect = { x: origin.x + col * w, y: origin.y + row * h, w, h };
      if (skipBlank && !boxes.some((b) => overlaps(rect, b))) continue;
      out.push({ n: out.length + 1, col, row, ...rect });
    }
  }
  return out;
}

/** Scale and origin that fit the whole drawing `across` pages wide, starting at its top-left. */
export function fitWidth(boxes, page, across = 1) {
  const u = unionOf(boxes);
  if (!u) return { scale: 1, origin: page.origin };
  const cell = cellPx(page);
  const scale = clampScale((cell.w * across) / Math.max(1, u.maxX - u.minX));
  return { scale, origin: { x: u.minX, y: u.minY } };
}

/** Scale and origin that put the whole drawing on one page, centred. */
export function fitOnePage(boxes, page) {
  const u = unionOf(boxes);
  if (!u) return { scale: 1, origin: page.origin };
  const cell = cellPx(page);
  const bw = Math.max(1, u.maxX - u.minX);
  const bh = Math.max(1, u.maxY - u.minY);
  const scale = clampScale(Math.min(cell.w / bw, cell.h / bh));
  return {
    scale,
    origin: { x: u.minX - (cell.w / scale - bw) / 2, y: u.minY - (cell.h / scale - bh) / 2 },
  };
}

/** Grid lines that fall inside a visible scene rectangle (for the board overlay). */
export function gridLines(page, view) {
  const cell = cellPx(page);
  const xs = [];
  const ys = [];
  const maxLines = 400;
  for (let x = page.origin.x + Math.ceil((view.x0 - page.origin.x) / cell.w) * cell.w; x <= view.x1 && xs.length < maxLines; x += cell.w) xs.push(x);
  for (let y = page.origin.y + Math.ceil((view.y0 - page.origin.y) / cell.h) * cell.h; y <= view.y1 && ys.length < maxLines; y += cell.h) ys.push(y);
  return { xs, ys, cell };
}

/** Pixel size of one page's picture at a quality. */
export function pagePixels(page, quality) {
  const q = QUALITY[quality] || QUALITY.standard;
  const { w, h } = printableMm(page);
  return { w: Math.max(1, Math.round((w / 25.4) * q.dpi)), h: Math.max(1, Math.round((h / 25.4) * q.dpi)) };
}

/* Pen width slider (Pen.jsx): position 0–100 ↔ Excalidraw strokeWidth, exponential so the
   thin end has room (Excalidraw itself offers only 1, 2 and 4). */
export const MIN_WIDTH = 0.25;
export const MAX_WIDTH = 24;
export const widthAt = (t) => Math.round(MIN_WIDTH * (MAX_WIDTH / MIN_WIDTH) ** (Math.max(0, Math.min(100, t)) / 100) * 100) / 100;
export const sliderOf = (w) => Math.round((100 * Math.log(Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Number(w) || 1)) / MIN_WIDTH)) / Math.log(MAX_WIDTH / MIN_WIDTH));
