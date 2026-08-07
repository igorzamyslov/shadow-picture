/**
 * Marching squares: binary mask → closed world-space rings.
 *
 * This is the boundary between the raster world and the polygon world. Every
 * downstream stage works on smooth polygons, which is why nothing in the
 * exported geometry carries pixel stair-steps.
 */

import { type GridSpec, type Mask, mmPerPixel, pixelToWorld } from './raster';
import { area, decimate, pointInRing, signedArea, simplify, smooth } from './polygon';
import { type Contour, type Ring, type Vec2 } from './types';

/** Where a contour crosses a cell edge. Always at a half-integer coordinate. */
interface Crossing {
  readonly x: number;
  readonly y: number;
}

/** Half-integers double to integers, so keys are exact and collision-free. */
function key(p: Crossing): number {
  // Grids never exceed a few thousand pixels a side; 1e6 leaves ample headroom
  // and keeps the key inside the safe-integer range.
  return (Math.round(p.x * 2) + 500_000) * 1_000_000 + (Math.round(p.y * 2) + 500_000);
}

/**
 * Directed segments per marching-squares case, walking with the filled side on
 * the left. Bit 1 = top-left corner, 2 = top-right, 4 = bottom-right,
 * 8 = bottom-left.
 *
 * Cases 5 and 10 are the ambiguous saddles; both are resolved the same way
 * every time, which keeps loops closed even if the choice occasionally splits a
 * diagonal pinch into two regions.
 */
const CASE_EDGES: readonly (readonly (readonly ['T' | 'R' | 'B' | 'L', 'T' | 'R' | 'B' | 'L'])[])[] = [
  [],                       // 0
  [['L', 'T']],             // 1
  [['T', 'R']],             // 2
  [['L', 'R']],             // 3
  [['R', 'B']],             // 4
  [['L', 'T'], ['R', 'B']], // 5 saddle
  [['T', 'B']],             // 6
  [['L', 'B']],             // 7
  [['B', 'L']],             // 8
  [['B', 'T']],             // 9
  [['T', 'R'], ['B', 'L']], // 10 saddle
  [['B', 'R']],             // 11
  [['R', 'L']],             // 12
  [['R', 'T']],             // 13
  [['T', 'L']],             // 14
  [],                       // 15
];

/**
 * Trace every closed boundary of `mask` as a ring in world coordinates.
 *
 * Rings enclosing filled area come back counter-clockwise (positive signed
 * area); rings enclosing holes come back clockwise.
 */
export function traceRings(spec: GridSpec, mask: Mask): Ring[] {
  const { width, height } = mask;
  const at = (x: number, y: number): number => {
    if (x < 0 || y < 0 || x >= width || y >= height) return 0;
    return mask.data[y * width + x] === 1 ? 1 : 0;
  };

  // from-key → to-crossing. Each crossing has at most one outgoing edge.
  const next = new Map<number, Crossing>();
  const points = new Map<number, Crossing>();

  // Cells run one past each edge so shapes touching the border still close.
  for (let cy = 0; cy <= height; cy++) {
    for (let cx = 0; cx <= width; cx++) {
      const tl = at(cx - 1, cy - 1);
      const tr = at(cx, cy - 1);
      const br = at(cx, cy);
      const bl = at(cx - 1, cy);
      const code = tl | (tr << 1) | (br << 2) | (bl << 3);
      const edges = CASE_EDGES[code];
      if (!edges || edges.length === 0) continue;
      const corner = (which: 'T' | 'R' | 'B' | 'L'): Crossing => {
        switch (which) {
          case 'T': return { x: cx - 0.5, y: cy - 1 };
          case 'R': return { x: cx, y: cy - 0.5 };
          case 'B': return { x: cx - 0.5, y: cy };
          case 'L': return { x: cx - 1, y: cy - 0.5 };
        }
      };
      for (const [fromWhich, toWhich] of edges) {
        const from = corner(fromWhich);
        const to = corner(toWhich);
        const fk = key(from);
        points.set(fk, from);
        points.set(key(to), to);
        // A saddle can want two outgoing edges from one point in pathological
        // masks; first writer wins, which still yields closed loops.
        if (!next.has(fk)) next.set(fk, to);
      }
    }
  }

  const rings: Ring[] = [];
  const visited = new Set<number>();
  for (const startKey of next.keys()) {
    if (visited.has(startKey)) continue;
    const loop: Vec2[] = [];
    let currentKey = startKey;
    for (;;) {
      if (visited.has(currentKey)) break;
      visited.add(currentKey);
      const p = points.get(currentKey);
      if (!p) break;
      loop.push(pixelToWorld(spec, p.x, p.y));
      const to = next.get(currentKey);
      if (!to) break;
      currentKey = key(to);
      if (currentKey === startKey) break;
    }
    if (loop.length >= 3) rings.push(loop);
  }
  return rings;
}

export interface ContourOptions {
  /** Douglas-Peucker tolerance in mm. `0` disables simplification. */
  readonly simplifyMm?: number;
  /** Chaikin rounds. Two or three turns a traced outline into a pebble. */
  readonly smoothRounds?: number;
  /** Drop vertices closer together than this, in mm, after smoothing. */
  readonly decimateMm?: number;
  /** Discard rings enclosing less than this area, in mm². */
  readonly minAreaMm2?: number;
}

/**
 * Contour resolution follows the raster that produced it.
 *
 * Marching squares emits about two vertices per boundary pixel, so simplifying
 * and decimating at just under one pixel keeps the outline faithful while
 * guaranteeing the refined ring is smaller than the traced one — whatever grid
 * resolution the caller chose.
 */
export function defaultContourOptions(spec: GridSpec): Required<ContourOptions> {
  const px = mmPerPixel(spec);
  return {
    simplifyMm: 0.75 * px,
    smoothRounds: 2,
    decimateMm: 1.1 * px,
    minAreaMm2: px * px,
  };
}

/** Simplify → smooth → decimate a single ring. */
export function refineRing(
  ring: Ring,
  options: Required<ContourOptions>,
): Ring {
  let out = ring;
  if (options.simplifyMm > 0) out = simplify(out, options.simplifyMm);
  if (options.smoothRounds > 0) out = smooth(out, options.smoothRounds);
  if (options.decimateMm > 0) out = decimate(out, options.decimateMm);
  return out;
}

/**
 * Trace a mask into refined {@link Contour}s, nesting holes inside the outer
 * boundary that contains them.
 */
export function maskToContours(
  spec: GridSpec,
  mask: Mask,
  options: ContourOptions = {},
): Contour[] {
  const o = { ...defaultContourOptions(spec), ...options };
  const refined = traceRings(spec, mask)
    .map((r) => refineRing(r, o))
    .filter((r) => r.length >= 3 && area(r) >= o.minAreaMm2);

  const outers: { ring: Ring; holes: Ring[]; size: number }[] = [];
  const holes: Ring[] = [];
  for (const ring of refined) {
    if (signedArea(ring) > 0) outers.push({ ring, holes: [], size: area(ring) });
    else holes.push(ring);
  }
  // Smallest containing outer wins, so a hole inside an island inside a hole
  // attaches to the right parent.
  outers.sort((a, b) => a.size - b.size);
  for (const hole of holes) {
    const probe = hole[0];
    if (!probe) continue;
    const parent = outers.find((candidate) => pointInRing(candidate.ring, probe));
    if (parent) parent.holes.push(hole);
  }
  return outers
    .sort((a, b) => b.size - a.size)
    .map(({ ring, holes: h }) => ({ outer: ring, holes: h }));
}

/**
 * The single largest outer ring of a mask, or `null` if there is none.
 *
 * Decomposed patches are small connected blobs, so this is the common case and
 * saves callers from unpacking a {@link Contour} list.
 */
export function largestRing(
  spec: GridSpec,
  mask: Mask,
  options: ContourOptions = {},
): Ring | null {
  const contours = maskToContours(spec, mask, options);
  return contours[0]?.outer ?? null;
}
