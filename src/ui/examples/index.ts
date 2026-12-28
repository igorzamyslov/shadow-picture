/**
 * The built-in examples: which there are, and their outlines as pictures. They are drawn as SVG in
 * the page and as pixels for the solver, from the same path.
 */

import { type RasterImage } from '../../core/raster';
import { type Ring, type Vec2 } from '../../core/types';
import { OUTLINES, OUTLINE_SIZE } from './outlines';

export { OUTLINE_SIZE };

export interface ExampleShape {
  /** What the picture is called once it is open. */
  readonly name: string;
  readonly outline: string;
}

export interface Example {
  readonly name: string;
  /** What the shadow draws. */
  readonly picture: ExampleShape;
  /** What the blocks form with the lamp off, when that is a picture too. */
  readonly silhouette?: ExampleShape;
}

export const EXAMPLES: readonly Example[] = [
  {
    name: 'Portrait and heart',
    picture: { name: 'Portrait', outline: OUTLINES.portrait },
    silhouette: { name: 'Heart', outline: OUTLINES.heart },
  },
  { name: 'Cat', picture: { name: 'Cat', outline: OUTLINES.cat } },
  {
    name: 'Hare and moon',
    picture: { name: 'Hare', outline: OUTLINES.hare },
    silhouette: { name: 'Moon', outline: OUTLINES.moon },
  },
  { name: 'Songbird', picture: { name: 'Songbird', outline: OUTLINES.songbird } },
  {
    name: 'Tree and apple',
    picture: { name: 'Tree', outline: OUTLINES.tree },
    silhouette: { name: 'Apple', outline: OUTLINES.apple },
  },
  { name: 'Horse', picture: { name: 'Horse', outline: OUTLINES.horse } },
];

/** Straight steps a curve is drawn in: under 0.1 units off at the longest curve there is. */
const STEPS = 16;

/** The outline as a polygon, in its own units, y down. */
export function outlineRing(outline: string): Ring {
  const [x0 = 0, y0 = 0, ...rest] = (outline.match(/-?\d*\.?\d+/g) ?? []).map(Number);
  const ring: Vec2[] = [];
  let x = x0;
  let y = y0;
  for (let i = 0; i + 5 < rest.length; i += 6) {
    const [ax = 0, ay = 0, bx = 0, by = 0, cx = 0, cy = 0] = rest.slice(i, i + 6);
    for (let k = 0; k < STEPS; k++) {
      const t = k / STEPS;
      const a = 3 * (1 - t) ** 2 * t;
      const b = 3 * (1 - t) * t ** 2;
      const c = t ** 3;
      ring.push({ x: x + a * ax + b * bx + c * cx, y: y + a * ay + b * by + c * cy });
    }
    x += cx;
    y += cy;
  }
  return ring;
}

/** As many pixels as the solver works with at most (`solverPitchFor`), so none are made up. */
const EXAMPLE_PX = 800;
/** Lines sampled in each row of pixels; along a line the cover is exact. */
const LINES = 4;

/** The outline filled in black on white, its edge smoothed, so that it is read as a file is. */
export function outlineImage(outline: string, size = EXAMPLE_PX): RasterImage {
  const scale = size / OUTLINE_SIZE;
  const ring = outlineRing(outline);
  const data = new Uint8ClampedArray(size * size * 4);
  const cover = new Float32Array(size);
  for (let row = 0; row < size; row++) {
    cover.fill(0);
    for (let line = 0; line < LINES; line++) {
      const y = (row + (line + 0.5) / LINES) / scale;
      const crossings: number[] = [];
      let from = ring.at(-1);
      for (const to of ring) {
        if (from && from.y > y !== to.y > y) {
          crossings.push((from.x + ((y - from.y) / (to.y - from.y)) * (to.x - from.x)) * scale);
        }
        from = to;
      }
      crossings.sort((a, b) => a - b);
      for (let i = 0; i + 1 < crossings.length; i += 2) {
        const [start = 0, end = 0] = crossings.slice(i, i + 2);
        for (let x = Math.max(0, Math.floor(start)); x < Math.min(size, end); x++) {
          cover[x] = (cover[x] ?? 0) + Math.min(end, x + 1) - Math.max(start, x);
        }
      }
    }
    for (let x = 0; x < size; x++) {
      const grey = 255 * (1 - (cover[x] ?? 0) / LINES);
      data.set([grey, grey, grey, 255], (row * size + x) * 4);
    }
  }
  return { width: size, height: size, data };
}
