/**
 * Turning a board into pictures and a PDF, in the browser.
 *
 * The board is exported once as SVG (vector, any size). Each PDF page is that SVG with its
 * viewBox moved onto the page's cell and drawn at the page's pixel size, so every page is
 * sharp whatever the board's size — one huge picture cut into pages would hit the phone's
 * canvas limit (iOS stops at about 16 million pixels).
 */
import { exportToSvg, exportToBlob, getCommonBounds } from '@excalidraw/excalidraw';
import { jsPDF } from 'jspdf';
import { QUALITY, paperMm, printableMm, pagePixels } from './pages';

const WHITE = '#ffffff';

export const liveElements = (elements) => (elements || []).filter((e) => !e.isDeleted);

/** Each element's box as { x, y, w, h } (rotation and strokes included, as Excalidraw draws them). */
export function elementBoxes(elements) {
  return liveElements(elements).map((el) => {
    const [x1, y1, x2, y2] = getCommonBounds([el]);
    return { x: x1, y: y1, w: Math.max(0, x2 - x1), h: Math.max(0, y2 - y1) };
  });
}

/** The board as one SVG element, white paper, light colours, and where its (0, 0) is on the board. */
export async function boardSvg(elements, files) {
  const live = liveElements(elements);
  const svg = await exportToSvg({
    elements: live,
    appState: { exportBackground: true, viewBackgroundColor: WHITE, exportWithDarkMode: false, exportEmbedScene: false },
    files: files || {},
    exportPadding: 0,
  });
  const [minX, minY] = getCommonBounds(live);
  return { svg, minX, minY };
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('The drawing could not be turned into a picture.'));
    img.src = url;
  });
}

/** Draw a scene rectangle of the SVG onto a new canvas of the given pixel size. */
export async function drawRegion({ svg, minX, minY }, rect, px) {
  const clone = svg.cloneNode(true);
  clone.setAttribute('viewBox', `${rect.x - minX} ${rect.y - minY} ${rect.w} ${rect.h}`);
  clone.setAttribute('width', String(px.w));
  clone.setAttribute('height', String(px.h));
  clone.setAttribute('preserveAspectRatio', 'none');
  const text = new XMLSerializer().serializeToString(clone);
  const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
  try {
    const img = await loadImage(url);
    const canvas = document.createElement('canvas');
    canvas.width = px.w;
    canvas.height = px.h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = WHITE;
    ctx.fillRect(0, 0, px.w, px.h);
    ctx.drawImage(img, 0, 0, px.w, px.h);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * A small picture of the whole board for the print preview, with how many pixels one scene
 * unit is in it (to crop page thumbnails out of it and place the page frames on it).
 */
export async function overviewOf(art, boxes, maxSide = 1400) {
  if (!boxes.length) return null;
  const x2 = Math.max(...boxes.map((b) => b.x + b.w));
  const y2 = Math.max(...boxes.map((b) => b.y + b.h));
  const w = Math.max(1, x2 - art.minX);
  const h = Math.max(1, y2 - art.minY);
  const k = Math.min(2, maxSide / Math.max(w, h));
  const canvas = await drawRegion(art, { x: art.minX, y: art.minY, w, h }, { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) });
  return { canvas, k, x: art.minX, y: art.minY, w, h };
}

/** The PDF: one page per cell, the picture inside the margins. */
export async function makePdf({ elements, files, page, cells, quality, title, onProgress }) {
  const art = await boardSvg(elements, files);
  const sheet = paperMm(page);
  const area = printableMm(page);
  const px = pagePixels(page, quality);
  const q = (QUALITY[quality] || QUALITY.standard).jpeg;
  const doc = new jsPDF({ orientation: page.orient, unit: 'mm', format: [sheet.w, sheet.h], compress: true });
  doc.setProperties({ title: title || 'Canvas', creator: 'Daybook' });
  for (let i = 0; i < cells.length; i++) {
    onProgress?.(i, cells.length);
    if (i > 0) doc.addPage([sheet.w, sheet.h], page.orient);
    const canvas = await drawRegion(art, cells[i], px);
    doc.addImage(canvas.toDataURL('image/jpeg', q), 'JPEG', page.margin, page.margin, area.w, area.h, undefined, 'FAST');
    canvas.width = 0; canvas.height = 0; // give the memory back now, phones run out
  }
  onProgress?.(cells.length, cells.length);
  return doc.output('blob');
}

/** A small picture for the board's card in the list (data URL, ~10–30 KB). */
export async function thumbnailOf(elements, files) {
  const live = liveElements(elements);
  if (!live.length) return null;
  const blob = await exportToBlob({
    elements: live,
    appState: { exportBackground: true, viewBackgroundColor: WHITE, exportWithDarkMode: false },
    files: files || {},
    exportPadding: 12,
    maxWidthOrHeight: 360,
    mimeType: 'image/webp',
    quality: 0.6,
  });
  return new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => resolve(null);
    r.readAsDataURL(blob);
  });
}
