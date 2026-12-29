/**
 * How soft the shadow's edge is along the picture's outline, measured on the simulated shadow.
 *
 * The score (`metrics.ts`) cuts the shadow at half the glow hidden, so an edge that fades over 5 mm
 * and one that fades over 50 mm match alike as long as their middles lie on the outline. This is
 * the number that tells them apart.
 *
 * A block's top at radius `r` and height `h` throws the glow's width `w` and height `t` to the
 * board enlarged: the edge moves by `w·h/(L − h)` for a lamp at `L` as the light crosses the glow
 * sideways, and by `t·r·h/(L − h)²` as it crosses it upwards. The glow is an ellipsoid, so the two
 * add as `√(a² + b²)`, and the middle 80 % of the fade, which is what is measured, is 0.61 of it.
 */

import { percentile } from './profile';
import { type Field, type GridSpec, type Mask, mmPerPixel } from './raster';
import { type Scene, type Vec2 } from './types';

/** The fade is measured between these shares of the glow hidden: its tails are too faint to see. */
const LIGHT = 0.1;
const DARK = 0.9;
/**
 * How wide the edge of a shadow is that ends at `b` from the lamp and is thrown by a block that
 * ends at `r`, mm: what `edgeSoftness` measures, from the geometry alone.
 */
export function expectedSoftness(lamp: Scene['lamp'], r: number, b: number): number {
  const times = Math.max(1, b / Math.max(r, 1e-9)) - 1;
  const across = lamp.emitterLateralMm * times;
  const up = (lamp.emitterAxialMm * b * times) / lamp.heightMm;
  return 0.61 * Math.sqrt(across * across + up * up);
}

/** The shadow's edge is looked for this near the outline, as a share of the longer side; farther off it is a miss, which the match counts. */
const NEAR = 0.02;
/** And its fade is followed this far. */
const FAR = 0.15;

/** How much of a picture a person takes in as one part, such as a head: a share of its longer side. */
const PART = 0.08;

/** How much one place on the outline counts in the part round another, `d2` being the squared distance as a share of the longer side. */
export const partWeight = (d2: number): number => Math.exp(-d2 / (2 * PART * PART));

/**
 * How soft the edge is in the softest part of the picture. A mean along the whole outline hides a
 * washed head behind a hem that is long and crisp. So each place gets the mean of what is round it,
 * and the answer is what only a twentieth of the outline goes over.
 */
export function softestPart(
  places: readonly Vec2[],
  widths: ArrayLike<number>,
  long: number,
): number {
  // In cells a quarter of a part wide, so a long outline takes no longer.
  const cells = new Map<string, { x: number; y: number; n: number; sum: number }>();
  const side = (PART * long) / 4;
  places.forEach(({ x, y }, i) => {
    const key = `${String(Math.floor(x / side))},${String(Math.floor(y / side))}`;
    let cell = cells.get(key);
    if (!cell) cells.set(key, (cell = { x: 0, y: 0, n: 0, sum: 0 }));
    cell.x += x;
    cell.y += y;
    cell.n++;
    cell.sum += widths[i] ?? 0;
  });
  const all = [...cells.values()].map(({ x, y, n, sum }) => ({ x: x / n, y: y / n, n, sum }));
  const round = all.map((c) => {
    let n = 0;
    let sum = 0;
    for (const o of all) {
      const w = partWeight(((c.x - o.x) ** 2 + (c.y - o.y) ** 2) / long ** 2);
      n += w * o.n;
      sum += w * o.sum;
    }
    return { mean: sum / n, n: c.n };
  });
  round.sort((a, b) => b.mean - a.mean);
  let left = 0.05 * places.length;
  for (const { mean, n } of round) if ((left -= n) < 0) return mean;
  return 0;
}

export interface Softness {
  /** Mean width of the fade along the outline, mm, and the width nine tenths of it stay under. */
  readonly meanMm: number;
  readonly p90Mm: number;
  /** The same over the softest part of the picture: what a person sees first (`softestPart`). */
  readonly partMm: number;
}

/**
 * `edge` is the signed distance to the picture's outline in pixels, negative inside, on the
 * field's own grid. Null where the shadow has no edge near the outline.
 */
export function edgeSoftness(
  grid: GridSpec,
  field: Field,
  target: Mask,
  edge: Float64Array,
): Softness | null {
  const { width: w, height: h } = grid;
  const long = Math.max(w, h);
  const near = Math.max(3, NEAR * long);
  const far = FAR * long;
  const step = 0.5;
  const read = (data: ArrayLike<number>, x: number, y: number): number => {
    const x0 = Math.min(Math.max(Math.floor(x), 0), w - 2);
    const y0 = Math.min(Math.max(Math.floor(y), 0), h - 2);
    const tx = Math.min(Math.max(x - x0, 0), 1);
    const ty = Math.min(Math.max(y - y0, 0), 1);
    const i = y0 * w + x0;
    return (
      (1 - ty) * ((1 - tx) * (data[i] ?? 0) + tx * (data[i + 1] ?? 0)) +
      ty * ((1 - tx) * (data[i + w] ?? 0) + tx * (data[i + w + 1] ?? 0))
    );
  };
  const widths: number[] = [];
  const places: Vec2[] = [];
  const SPAN = 2;
  for (let y = SPAN; y < h - SPAN; y++) {
    for (let x = SPAN; x < w - SPAN; x++) {
      const i = y * w + x;
      if (target.data[i] !== 1) continue;
      if (
        target.data[i - 1] === 1 &&
        target.data[i + 1] === 1 &&
        target.data[i - w] === 1 &&
        target.data[i + w] === 1
      )
        continue;
      // Outwards, square to the outline.
      const gx = (edge[i + SPAN] ?? 0) - (edge[i - SPAN] ?? 0);
      const gy = (edge[i + SPAN * w] ?? 0) - (edge[i - SPAN * w] ?? 0);
      const g = Math.hypot(gx, gy);
      if (g < SPAN) continue; // the tip of something thin: it has no one side
      const at = (d: number): number => read(field.data, x + (d * gx) / g, y + (d * gy) / g);
      /** Where the shadow passes `level` going from `d` by `by`; null if it does not. */
      const crossing = (level: number, d: number, by: number, most: number): number | null => {
        const from = at(d) >= level;
        for (let s = d + by; Math.abs(s - d) <= most; s += by)
          if (at(s) >= level !== from) return s - by / 2;
        return null;
      };
      const middle = at(0) >= 0.5 ? crossing(0.5, 0, step, near) : crossing(0.5, 0, -step, near);
      if (middle === null) continue;
      const light = crossing(LIGHT, middle, step, far);
      const dark = crossing(DARK, middle, -step, far);
      // Beside a gap or in a thin part the shadow is never full: the outer half tells.
      if (light === null) continue;
      widths.push(dark === null ? 2 * (light - middle) : light - dark);
      places.push({ x, y });
    }
  }
  if (widths.length === 0) return null;
  const mm = mmPerPixel(grid);
  return {
    meanMm: (mm * widths.reduce((a, b) => a + b, 0)) / widths.length,
    p90Mm: mm * percentile(widths, 90),
    partMm: mm * softestPart(places, widths, long),
  };
}
