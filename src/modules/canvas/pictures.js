/**
 * Adding pictures to a board: shrink what is needlessly big, name each by its content (the
 * same picture twice is stored once), and place them one per page down the board's grid so
 * a run of screenshots prints a page each.
 */
import { cellPx } from './pages';

const MAX_SIDE = 2560;
const MAX_BYTES = 4 * 1024 * 1024;

const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

export const blobToDataUrl = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});

function decode(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Not a picture this browser can open.')); };
    img.src = url;
  });
}

/** One picture, ready for the board: { id, blob, dataURL, mimeType, width, height }. */
export async function readPicture(file) {
  let blob = file;
  let img = await decode(file);
  let { naturalWidth: w, naturalHeight: h } = img;
  const big = Math.max(w, h) > MAX_SIDE;
  if (big || file.size > MAX_BYTES || !/^image\/(png|jpeg|webp|gif)$/.test(file.type)) {
    const k = Math.min(1, MAX_SIDE / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * k);
    canvas.height = Math.round(h * k);
    const ctx = canvas.getContext('2d');
    // Screenshots stay PNG (sharp text); photos become JPEG.
    const png = file.type === 'image/png' && file.size <= MAX_BYTES * 2;
    if (!png) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); }
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    blob = await new Promise((res) => canvas.toBlob(res, png ? 'image/png' : 'image/jpeg', 0.88));
    if (!blob) throw new Error('That picture could not be read.');
    w = canvas.width; h = canvas.height;
    img = null;
  }
  const id = toHex(await crypto.subtle.digest('SHA-1', await blob.arrayBuffer()));
  return { id, blob, dataURL: await blobToDataUrl(blob), mimeType: blob.type, width: w, height: h };
}

/**
 * Where each picture goes: one per grid cell, in a column starting on the row below the
 * drawing (or page 1 on an empty board), each fitted inside the page and centred across it.
 * Returns [{ x, y, width, height }] in scene units.
 */
export function placePictures(pics, page, contentBox) {
  const cell = cellPx(page);
  const col = contentBox ? Math.floor((contentBox.minX - page.origin.x) / cell.w) : 0;
  let row = contentBox ? Math.floor((contentBox.maxY - page.origin.y - 0.5) / cell.h) + 1 : 0;
  return pics.map((p) => {
    const k = Math.min(1, cell.w / p.width, cell.h / p.height);
    const width = p.width * k;
    const height = p.height * k;
    const x = page.origin.x + col * cell.w + (cell.w - width) / 2;
    const y = page.origin.y + row * cell.h;
    row += 1;
    return { x, y, width, height };
  });
}
