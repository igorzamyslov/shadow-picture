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

/** The fade is measured between these shares of the glow hidden: its tails are too faint to see. */
const LIGHT = 0.1;
const DARK = 0.9;
/** The shadow's edge is looked for this near the outline, as a share of the longer side; farther off it is a miss, which the match counts. */
const NEAR = 0.02;
/** And its fade is followed this far. */
const FAR = 0.15;

export interface Softness {
  /** Mean width of the fade along the outline, mm, and the width nine tenths of it stay under. */
  readonly meanMm: number;
  readonly p90Mm: number;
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
      if (light !== null) widths.push(dark === null ? 2 * (light - middle) : light - dark);
    }
  }
  if (widths.length === 0) return null;
  const mm = mmPerPixel(grid);
  return {
    meanMm: (mm * widths.reduce((a, b) => a + b, 0)) / widths.length,
    p90Mm: mm * percentile(widths, 90),
  };
}
