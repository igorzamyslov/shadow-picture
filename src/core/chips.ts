/**
 * Chips: the cut-stock footprints scatter mode is built from.
 *
 * The photos show offcuts — straight saw cuts, a pair of parallel faces, a
 * clipped corner here and there, never a regular shape. Anything rounder or
 * more regular reads as pebbles or machined parts and gives the trick away.
 */

import { convexHull, minWidth, toCounterClockwise } from './polygon';
import { type Rng, gaussian, uniform } from './random';
import { type Ring, type Vec2 } from './types';

/** Sizes are specified at a 400 mm board and scale with the cluster. */
export const CHIP_MEDIAN_MM = 25;
export const CHIP_MIN_MM = 12;
export const CHIP_MAX_MM = 45;
/** Narrowest chip before jitter: keeps inradius ≥ 2 mm with margin. */
const CHIP_MIN_WIDTH_MM = 6;

/**
 * How large chips are cut: in proportion to the cluster they fill until the
 * printer stops them, from where on there are more of them instead.
 */
export interface ChipSize {
  /** Multiplies the sizes above. */
  readonly scale: number;
  /** No chip is longer than this, mm, however it lies; `Infinity` without a printer. */
  readonly longest: number;
  /** How many of these fill the place of one chip no printer limits; 1 when none does. */
  readonly perChip: number;
}

/** A capped chip is at least this share of the printer's limit. */
const CAPPED_FROM = 0.6;
/** Median length of capped chips, as a share of the limit. */
const CAPPED_MEDIAN = 0.75;

/** The chips to cut where `scale` × the reference sizes would fill the space, on a bed `longest` mm across. */
export function chipSize(scale: number, longest = Number.POSITIVE_INFINITY): ChipSize {
  const capped = Math.min(scale, (CAPPED_MEDIAN * longest) / CHIP_MEDIAN_MM);
  return { scale: capped, longest, perChip: (scale / capped) ** 2 };
}

/** Lognormal chip length, median 25 mm (12–45) at scale 1, times `shrink`. */
export function chipLength(rng: Rng, size: ChipSize, shrink = 1): number {
  const raw = CHIP_MEDIAN_MM * Math.exp(0.3 * gaussian(rng));
  const length = Math.min(CHIP_MAX_MM, Math.max(CHIP_MIN_MM, raw)) * size.scale * shrink;
  // Chips cut off at the bed's size would come out all alike, a grid of
  // bed-sized blocks; the ones too long are drawn anew, spread below it.
  return length > CAPPED_FROM * size.longest ? size.longest * uniform(rng, CAPPED_FROM, 1) : length;
}

function cutCorner(pts: Vec2[], i: number, c: number): Vec2[] {
  const n = pts.length;
  const v = pts[i];
  const prev = pts[(i + n - 1) % n];
  const next = pts[(i + 1) % n];
  if (!v || !prev || !next) return pts;
  const a = { x: v.x + (prev.x - v.x) * c, y: v.y + (prev.y - v.y) * c };
  const b = { x: v.x + (next.x - v.x) * c, y: v.y + (next.y - v.y) * c };
  return [...pts.slice(0, i), a, b, ...pts.slice(i + 1)];
}

/**
 * A convex chip of 4–6 straight sides, long axis at `angle`, centred on
 * `center`. Built as a trapezoid (the parallel pair), optionally with one or
 * two corners sawn off, then jittered ±1.5 mm — the parallel edges are jittered
 * as whole edges so they stay parallel. `coarse` scales the jitter with the
 * chips: at ±1.5 mm a 200 mm block reads as machined.
 */
export function makeChip(
  rng: Rng,
  center: Vec2,
  angle: number,
  length: number,
  width?: number,
  coarse = 1,
): Ring {
  // Aspect 1.5–3 as specified, but weighted towards the stubby end: photos 1
  // and 7 are chunky blocks, and a uniform draw gave too many slivers (median
  // √area 11 mm where 25 mm-long offcuts should give ~16).
  const aspect = 1.5 + 1.5 * rng() ** 2;
  const w = width ?? Math.max(length / aspect, CHIP_MIN_WIDTH_MM);
  const top = length * uniform(rng, 0.65, 1);
  const off = uniform(rng, -(length - top) / 2, (length - top) / 2);
  const jb = uniform(rng, -0.75, 0.75) * coarse;
  const jt = uniform(rng, -0.75, 0.75) * coarse;
  let pts: Vec2[] = [
    { x: -length / 2 + uniform(rng, -1.5, 1.5) * coarse, y: -w / 2 + jb },
    { x: length / 2 + uniform(rng, -1.5, 1.5) * coarse, y: -w / 2 + jb },
    { x: off + top / 2 + uniform(rng, -1.5, 1.5) * coarse, y: w / 2 + jt },
    { x: off - top / 2 + uniform(rng, -1.5, 1.5) * coarse, y: w / 2 + jt },
  ];
  if (rng() < 0.35) {
    const corner = Math.floor(rng() * 4);
    pts = cutCorner(pts, corner, uniform(rng, 0.2, 0.4));
    if (rng() < 0.3) {
      // A second, different corner: six sides at most.
      pts = cutCorner(pts, (corner + 3) % pts.length, uniform(rng, 0.2, 0.35));
    }
  }
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const world = pts.map((p) => ({
    x: center.x + c * p.x - s * p.y,
    y: center.y + s * p.x + c * p.y,
  }));
  // The hull only drops a vertex if jitter made it reflex; the result stays a
  // valid convex chip either way.
  return toCounterClockwise(convexHull(world));
}

/** Longest vertex-to-vertex distance. */
export function diameter(ring: Ring): number {
  let d = 0;
  for (const a of ring) for (const b of ring) d = Math.max(d, Math.hypot(a.x - b.x, a.y - b.y));
  return d;
}

/**
 * True for chips that look like regular polygons — squares, near-regular
 * pentagons and hexagons, anything about as wide as it is long. Those read as
 * manufactured parts; offcuts are elongated and irregular.
 *
 * A shape is k-fold symmetric (k = 3…6) if rotating it by 360°/k about its
 * vertex mean lands every vertex within 8 % of the diameter of another vertex.
 */
export function isNearRotationallySymmetric(ring: Ring): boolean {
  const d = diameter(ring);
  if (d <= 0 || minWidth(ring) / d > 0.8) return true;
  let cx = 0;
  let cy = 0;
  for (const p of ring) {
    cx += p.x / ring.length;
    cy += p.y / ring.length;
  }
  const tol = 0.08 * d;
  for (let k = 3; k <= 6; k++) {
    const c = Math.cos((2 * Math.PI) / k);
    const s = Math.sin((2 * Math.PI) / k);
    const matches = ring.every((p) => {
      const x = cx + c * (p.x - cx) - s * (p.y - cy);
      const y = cy + s * (p.x - cx) + c * (p.y - cy);
      return ring.some((q) => Math.hypot(q.x - x, q.y - y) < tol);
    });
    if (matches) return true;
  }
  return false;
}
