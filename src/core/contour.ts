/**
 * Marching squares: binary mask → closed rings.
 *
 * Mosaic tiles are cut on a raster (non-convex silhouettes have no polygon
 * boolean library to lean on) and come back to polygons here. Restored from
 * the first core (`a89b992`) and trimmed to the tracer.
 */

import { type Mask } from './raster';
import { type Vec2 } from './types';

/** Where a contour crosses a cell edge, in pixel-centre coordinates. */
interface Crossing {
  readonly x: number;
  readonly y: number;
}

/** Half-integers double to integers, so keys are exact and collision-free. */
function key(p: Crossing): number {
  return (Math.round(p.x * 2) + 500_000) * 1_000_000 + (Math.round(p.y * 2) + 500_000);
}

type Side = 'T' | 'R' | 'B' | 'L';

/**
 * Directed segments per case, filled side on the left. Bit 1 = top-left
 * corner, 2 = top-right, 4 = bottom-right, 8 = bottom-left. The saddles (5,
 * 10) are always resolved the same way so loops stay closed.
 */
const CASE_EDGES: readonly (readonly (readonly [Side, Side])[])[] = [
  [],
  [['L', 'T']],
  [['T', 'R']],
  [['L', 'R']],
  [['R', 'B']],
  [
    ['L', 'T'],
    ['R', 'B'],
  ],
  [['T', 'B']],
  [['L', 'B']],
  [['B', 'L']],
  [['B', 'T']],
  [
    ['T', 'R'],
    ['B', 'L'],
  ],
  [['B', 'R']],
  [['R', 'L']],
  [['R', 'T']],
  [['T', 'L']],
  [],
];

/**
 * Trace every closed boundary of `mask`. `toWorld` maps pixel-centre
 * coordinates (pixel `(i, j)` has its centre at `(i, j)`) to the output frame.
 * Winding is whatever the frame makes it; callers normalise.
 */
export function traceRings(mask: Mask, toWorld: (x: number, y: number) => Vec2): Vec2[][] {
  const { width, height } = mask;
  const at = (x: number, y: number): number => {
    if (x < 0 || y < 0 || x >= width || y >= height) return 0;
    return mask.data[y * width + x] === 1 ? 1 : 0;
  };
  const next = new Map<number, Crossing>();
  const points = new Map<number, Crossing>();
  for (let cy = 0; cy <= height; cy++) {
    for (let cx = 0; cx <= width; cx++) {
      const code =
        at(cx - 1, cy - 1) | (at(cx, cy - 1) << 1) | (at(cx, cy) << 2) | (at(cx - 1, cy) << 3);
      const edges = CASE_EDGES[code];
      if (!edges || edges.length === 0) continue;
      const corner = (which: Side): Crossing => {
        switch (which) {
          case 'T':
            return { x: cx - 0.5, y: cy - 1 };
          case 'R':
            return { x: cx, y: cy - 0.5 };
          case 'B':
            return { x: cx - 0.5, y: cy };
          case 'L':
            return { x: cx - 1, y: cy - 0.5 };
        }
      };
      for (const [f, t] of edges) {
        const from = corner(f);
        const to = corner(t);
        const fk = key(from);
        points.set(fk, from);
        points.set(key(to), to);
        if (!next.has(fk)) next.set(fk, to);
      }
    }
  }
  const rings: Vec2[][] = [];
  const visited = new Set<number>();
  for (const startKey of next.keys()) {
    if (visited.has(startKey)) continue;
    const loop: Vec2[] = [];
    let k = startKey;
    for (;;) {
      if (visited.has(k)) break;
      visited.add(k);
      const p = points.get(k);
      if (!p) break;
      loop.push(toWorld(p.x, p.y));
      const to = next.get(k);
      if (!to) break;
      k = key(to);
      if (k === startKey) break;
    }
    if (loop.length >= 3) rings.push(loop);
  }
  return rings;
}
