/**
 * Build rules (spec §9, amendment 10), checked on the finished geometry.
 *
 * The solvers enforce these while placing; this module re-checks a finished
 * piece independently so tests and exporters do not have to trust the solver.
 */

import { footprintSamples, pieceMaxHeight, pieceTopHeight, planeHeight, sampleScale } from './cone';
import {
  area,
  bounds,
  boundsOverlap,
  byXThenY,
  convexHull,
  convexInradius,
  distanceToSegment,
  hullOfSorted,
  inradius,
  isConvex,
  minWidth,
  ringDistance,
} from './polygon';
import { runAt } from './profile';
import {
  MIN_PIECE_HEIGHT_MM,
  glassClearHeight,
  keepOutRadius,
  maxSolidHeight,
  socketRadius,
} from './scene';
import { type Piece, type PieceLimit, type PolarProfile, type Ring, type Scene } from './types';

export const MIN_INRADIUS_MM = 2;
export const MIN_AREA_MM2 = 25;
export const MAX_HEIGHT_TO_WIDTH = 3;
/** Numerical slack for exact checks. */
const EPS = 1e-6;
/**
 * The solvers size pieces from their own sampled heights, which can sit a
 * hair under the exact peak checked here; this is far below print resolution.
 */
const HEIGHT_SLACK_MM = 0.05;

export interface RuleCheckOptions {
  /** Mosaic B-overhang tiles may stand where the cone is below `h_min`. */
  readonly allowOverhang?: boolean;
  /** The printer's limits, when the piece must fit one. */
  readonly maxPieceMm?: PieceLimit;
}

/**
 * A height-free width for sizing a footprint before its top is known: caliper
 * width for a convex ring; for a non-convex one, the smaller of its hull's
 * caliper width and its inscribed diameter. `inr` is the ring's inradius,
 * needed only when it is not convex. The rule itself judges a non-convex ring
 * by its local width where it is tall (`localWidthExcess`), which this can
 * overstate (a thin neck between two wide parts).
 */
export function footprintWidth(ring: Ring, inr: number): number {
  if (isConvex(ring)) return minWidth(ring);
  return Math.min(minWidth(convexHull(ring)), 2 * inr);
}

/**
 * `h ≤ 3·w` for a non-convex footprint, judged where the height is. At each
 * point p of height h the width is the caliper width of the footprint within
 * h of p: a wall is braced by whatever it joins within about its own height,
 * so a stub shorter than it is tall stands with its body while a long thin arm
 * stands alone. A convex ring gives its caliper width wherever the disc covers
 * it, and a sharp corner is judged with the body behind it, not as a fin.
 * Returns the worst `h − 3·w` (≤ 0 passes) and the height and width there.
 * A failing worst is exact; when everything passes, the excess reported is
 * ≤ 0 but not necessarily the tightest margin (points that clearly pass are
 * not measured).
 */
export function localWidthExcess(
  scene: Scene,
  profile: PolarProfile,
  piece: Piece,
): { excess: number; heightMm: number; widthMm: number } {
  const ring = piece.footprint;
  // The 0.5 mm samples and their hulls are the expensive part: built only
  // for a point that might fail, and sorted once for all its hulls.
  let pts: { x: number; y: number }[] | null = null;
  let few: { x: number; y: number }[] | null = null;
  const coarse = sampleScale(ring);
  const whole = minWidth(convexHull(ring));
  let worst = { excess: Number.NEGATIVE_INFINITY, heightMm: 0, widthMm: whole };
  for (const p of footprintSamples(piece, coarse)) {
    const h = pieceTopHeight(scene, profile, piece, p.x, p.y);
    // Width is never negative, so a point no taller than the worst excess cannot beat it.
    if (h <= worst.excess) continue;
    const r2 = h * h;
    let all = true;
    for (const v of ring) if ((v.x - p.x) ** 2 + (v.y - p.y) ** 2 > r2) all = false;
    let w: number;
    if (all) w = whole;
    else {
      // The part within h of p holds the disc of radius min(h, depth) about
      // p, so its width is at least twice that: a point deep enough inside
      // passes without building the hull, and cannot set the worst excess
      // once one is negative.
      const lower = 2 * Math.min(h, depthInRing(ring, p));
      if (h - MAX_HEIGHT_TO_WIDTH * lower <= Math.min(0, worst.excess)) continue;
      const within = (all: readonly { x: number; y: number }[]): number =>
        minWidth(hullOfSorted(all.filter((q) => (q.x - p.x) ** 2 + (q.y - p.y) ** 2 <= r2)));
      // So does any part of the samples: a sparse hull is a lower bound too,
      // and a cheap one, that settles most of the rest.
      few ??= footprintSamples(piece, 2 * coarse).sort(byXThenY);
      if (h - MAX_HEIGHT_TO_WIDTH * within(few) <= Math.min(0, worst.excess)) continue;
      pts ??= footprintSamples(piece, 0.5 * coarse).sort(byXThenY);
      w = within(pts);
    }
    const excess = h - MAX_HEIGHT_TO_WIDTH * w;
    if (excess > worst.excess) worst = { excess, heightMm: h, widthMm: w };
  }
  return worst;
}

/** Distance from `p` to the nearest edge of `ring`. */
function depthInRing(ring: Ring, p: { x: number; y: number }): number {
  let d = Number.POSITIVE_INFINITY;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    if (a && b) d = Math.min(d, distanceToSegment(p, a, b));
  }
  return d;
}

/** Every build rule a single piece breaks; empty when it is printable and placeable. */
export function buildRuleViolations(
  scene: Scene,
  profile: PolarProfile,
  piece: Piece,
  options: RuleCheckOptions = {},
): string[] {
  const out: string[] = [];
  const ring = piece.footprint;
  // Chips are cut stock and must be convex; mosaic tiles follow B's outline
  // and the socket disc, so they may not be.
  const convex = isConvex(ring);
  if (!convex && piece.role !== 'tile') out.push('footprint is not convex');
  if (area(ring) < MIN_AREA_MM2)
    out.push(`area ${area(ring).toFixed(1)} < ${String(MIN_AREA_MM2)} mm²`);
  const inr = convex ? convexInradius(ring) : inradius(ring);
  if (inr < MIN_INRADIUS_MM - EPS)
    out.push(`inradius ${inr.toFixed(2)} < ${String(MIN_INRADIUS_MM)} mm`);
  if (piece.minHeightMm < MIN_PIECE_HEIGHT_MM) out.push('h_min below 1.5 mm');

  const lz = scene.lamp.heightMm;
  const rg = keepOutRadius(scene);
  const rs = socketRadius(scene);
  let hMax = 0;
  let belowMin = false;
  let tooNearAxis = false;
  let inGlass = false;
  let outside = false;
  for (const p of footprintSamples(piece, 0.5 * sampleScale(ring))) {
    // `pieceTopHeight`, with the profile looked up once for all the checks.
    const hit = runAt(profile, p.x, p.y);
    const cone = hit ? lz * (1 - hit.r / hit.run.b) : 0;
    const r = Math.hypot(p.x - scene.lamp.x, p.y - scene.lamp.y);
    const h = Math.max(
      piece.minHeightMm,
      Math.min(cone, planeHeight(piece.plane, p.x, p.y), glassClearHeight(scene, r)),
    );
    hMax = Math.max(hMax, h);
    if (r < rs - EPS) tooNearAxis = true;
    if (Math.hypot(r, lz - h) < rg - 1e-3) inGlass = true;
    if (!hit) outside = true;
    else if (cone < piece.minHeightMm - 1e-3) belowMin = true;
  }
  // The exact peak: the lattice above can miss the cone–glass ridge.
  hMax = Math.max(hMax, pieceMaxHeight(scene, profile, piece));
  if (convex) {
    const w = minWidth(ring);
    if (hMax > MAX_HEIGHT_TO_WIDTH * w + HEIGHT_SLACK_MM) {
      out.push(`height ${hMax.toFixed(1)} > 3 × min width ${w.toFixed(1)}`);
    }
  } else {
    const local = localWidthExcess(scene, profile, piece);
    if (local.excess > HEIGHT_SLACK_MM) {
      out.push(`height ${local.heightMm.toFixed(1)} > 3 × local width ${local.widthMm.toFixed(1)}`);
    }
  }
  if (hMax > maxSolidHeight(scene) + HEIGHT_SLACK_MM)
    out.push(`height ${hMax.toFixed(1)} > Lz − 8`);
  const limit = options.maxPieceMm;
  if (limit) {
    const b = bounds(ring);
    const w = b.maxX - b.minX;
    const d = b.maxY - b.minY;
    if (w > limit.width + EPS || d > limit.depth + EPS || hMax > limit.height + EPS) {
      out.push(
        `${w.toFixed(1)} × ${d.toFixed(1)} × ${hMax.toFixed(1)} mm is more than the printer takes`,
      );
    }
  }
  if (tooNearAxis) out.push('inside the lamp socket keep-out');
  if (inGlass) out.push('closer than 6 mm to the glass');
  if (!options.allowOverhang) {
    if (outside) out.push('footprint leaves the target');
    if (belowMin) out.push('stands where the cone is below h_min');
  }
  return out;
}

/** Pairs of pieces closer than `gapMm` (or overlapping). */
export function gapViolations(pieces: readonly Piece[], gapMm: number): [number, number][] {
  const out: [number, number][] = [];
  const bb = pieces.map((p) => bounds(p.footprint));
  for (let i = 0; i < pieces.length; i++) {
    for (let j = i + 1; j < pieces.length; j++) {
      const a = pieces[i];
      const b = pieces[j];
      const ba = bb[i];
      const bbj = bb[j];
      if (!a || !b || !ba || !bbj || !boundsOverlap(ba, bbj, gapMm)) continue;
      if (ringDistance(a.footprint, b.footprint) < gapMm - 1e-6) out.push([a.id, b.id]);
    }
  }
  return out;
}
