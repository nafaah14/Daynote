import { describe, it, expect } from 'vitest';
import {
  pageOf, widthAt, sliderOf, MIN_WIDTH, MAX_WIDTH, paperMm, printableMm, cellPx, pageCells, fitWidth, fitOnePage, gridLines, pagePixels, PX_PER_MM,
} from '../pages';
import { placePictures } from '../pictures';

const a4 = pageOf({ paper: 'a4', orient: 'portrait', margin: 10 });
const cell = cellPx(a4);

describe('paper', () => {
  it('turns for landscape and takes the margins off', () => {
    expect(paperMm(a4)).toEqual({ w: 210, h: 297 });
    expect(paperMm({ ...a4, orient: 'landscape' })).toEqual({ w: 297, h: 210 });
    expect(printableMm(a4)).toEqual({ w: 190, h: 277 });
    expect(cell.w).toBeCloseTo(190 * PX_PER_MM);
  });
  it('mends a bad page setup', () => {
    expect(pageOf({ paper: 'zz', orient: 'sideways', margin: 'x' })).toMatchObject({ paper: 'a4', orient: 'portrait', margin: 0 });
  });
  it('sizes a page picture by quality', () => {
    expect(pagePixels(a4, 'standard')).toEqual({ w: Math.round((190 / 25.4) * 150), h: Math.round((277 / 25.4) * 150) });
  });
});

describe('pageCells', () => {
  it('is empty for an empty board', () => {
    expect(pageCells([], a4)).toEqual([]);
  });
  it('one page for a drawing inside page 1', () => {
    const cells = pageCells([{ x: 10, y: 10, w: 100, h: 100 }], a4);
    expect(cells).toHaveLength(1);
    expect(cells[0]).toMatchObject({ n: 1, col: 0, row: 0, x: 0, y: 0 });
  });
  it('a drawing across a cut prints on both pages, row by row', () => {
    const cells = pageCells([{ x: cell.w - 20, y: cell.h - 20, w: 40, h: 40 }], a4);
    expect(cells.map((c) => [c.col, c.row])).toEqual([[0, 0], [1, 0], [0, 1], [1, 1]]);
  });
  it('touching a cut is not crossing it', () => {
    expect(pageCells([{ x: 0, y: 0, w: cell.w, h: cell.h }], a4)).toHaveLength(1);
  });
  it('leaves blank pages out and numbers what is left', () => {
    const boxes = [{ x: 10, y: 10, w: 10, h: 10 }, { x: 10, y: 2 * cell.h + 10, w: 10, h: 10 }];
    const skipped = pageCells(boxes, a4, { skipBlank: true });
    expect(skipped.map((c) => [c.row, c.n])).toEqual([[0, 1], [2, 2]]);
    expect(pageCells(boxes, a4, { skipBlank: false })).toHaveLength(3);
  });
  it('half size fits twice the board on a page', () => {
    const box = [{ x: 0, y: 0, w: cell.w * 1.9, h: 50 }];
    expect(pageCells(box, a4, { scale: 1 })).toHaveLength(2);
    expect(pageCells(box, a4, { scale: 0.5 })).toHaveLength(1);
  });
  it('follows a moved origin', () => {
    const cells = pageCells([{ x: 0, y: 0, w: 50, h: 50 }], a4, { origin: { x: 25, y: 0 } });
    expect(cells.map((c) => c.col)).toEqual([-1, 0]);
  });
});

describe('fit', () => {
  const wide = [{ x: 100, y: 200, w: cell.w * 3, h: 400 }];
  it('fit width makes the drawing one page wide', () => {
    const l = fitWidth(wide, a4);
    expect(l.scale).toBeCloseTo(1 / 3);
    expect(pageCells(wide, a4, l).length).toBe(1);
  });
  it('one page puts everything on a single page', () => {
    const tall = [{ x: -500, y: -500, w: 3000, h: 9000 }];
    const l = fitOnePage(tall, a4);
    expect(pageCells(tall, a4, l)).toHaveLength(1);
  });
});

describe('grid and pictures', () => {
  it('lists the cuts in view', () => {
    const { xs, ys } = gridLines(a4, { x0: -10, y0: -10, x1: cell.w * 2 + 1, y1: cell.h + 1 });
    expect(xs).toHaveLength(3);
    expect(ys).toHaveLength(2);
  });
  it('places pictures one per page below the drawing, fitted and centred', () => {
    const spots = placePictures([{ width: 1080, height: 2400 }, { width: 200, height: 100 }], a4, { minX: 0, minY: 0, maxX: 300, maxY: 300 });
    expect(spots[0].y).toBeCloseTo(cell.h);
    expect(spots[0].height).toBeCloseTo(cell.h);
    expect(spots[1].y).toBeCloseTo(cell.h * 2);
    expect(spots[1]).toMatchObject({ width: 200, height: 100 });
    expect(spots[1].x).toBeCloseTo((cell.w - 200) / 2);
  });
});

describe('pen width slider', () => {
  it('runs from the thinnest to the thickest', () => {
    expect(widthAt(0)).toBe(MIN_WIDTH);
    expect(widthAt(100)).toBe(MAX_WIDTH);
  });
  it('gives the thin end most of the slider', () => {
    expect(widthAt(50)).toBeLessThan(3);
  });
  it('finds the slider spot for a width, both ways', () => {
    for (const w of [0.25, 1, 2, 4, 12, 24]) expect(widthAt(sliderOf(w))).toBeCloseTo(w, 0);
    expect(sliderOf(999)).toBe(100);
    expect(sliderOf(undefined)).toBe(sliderOf(1));
  });
});
