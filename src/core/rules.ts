/**
 * Build rules (spec §9, amendment 10), checked on the finished geometry.
 *
 * The solvers enforce these while placing; this module re-checks a finished
 * piece independently so tests and exporters do not have to trust the solver.
 */

import { coneHeight, footprintSamples, pieceTopHeight } from './cone';
import {
  area,
  bounds,
  boundsOverlap,
  convexHull,
  convexInradius,
  inradius,
  isConvex,
  minWidth,
  ringDistance,
} from './polygon';
import { runAt } from './profile';
import {
  MIN_PIECE_HEIGHT_MM,
  SOCKET_KEEP_OUT_MM,
  keepOutRadius,
  maxSolidHeight,
} from './scene';
import { type Piece, type PolarProfile, type Ring, type Scene } from './types';

export const MIN_INRADIUS_MM = 2;
export const MIN_AREA_MM2 = 25;
export const MAX_HEIGHT_TO_WIDTH = 3;
export const MIN_GAP_MM = 1;
/** Numerical slack for exact checks. */
const EPS = 1e-6;
/**
 * Heights here are sampled on a different lattice from the solver's, so the
 * maxima can differ by a hair; this is far below print resolution.
 */
const HEIGHT_SLACK_MM = 0.05;

export interface RuleCheckOptions {
  /** Mosaic B-overhang tiles may stand where the cone is below `h_min`. */
  readonly allowOverhang?: boolean;
}

/**
 * The width `h ≤ 3·w` is judged against. Caliper width for a convex ring. A
 * non-convex one (a mosaic tile following B's outline) that is nearly convex —
 * its area ≥ 90 % of its hull's — stands like its hull; a genuinely bent one
 * is judged by its inscribed circle, which never overstates. `inr` is the
 * ring's inradius, needed only when it is not convex.
 */
export function footprintWidth(ring: Ring, inr: number): number {
  if (isConvex(ring)) return minWidth(ring);
  const hull = convexHull(ring);
  const w = minWidth(hull);
  return area(ring) >= 0.9 * area(hull) ? w : Math.min(w, 2 * inr);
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
  if (area(ring) < MIN_AREA_MM2) out.push(`area ${area(ring).toFixed(1)} < ${String(MIN_AREA_MM2)} mm²`);
  const inr = convex ? convexInradius(ring) : inradius(ring);
  if (inr < MIN_INRADIUS_MM - EPS) out.push(`inradius ${inr.toFixed(2)} < ${String(MIN_INRADIUS_MM)} mm`);
  if (piece.minHeightMm < MIN_PIECE_HEIGHT_MM) out.push('h_min below 1.5 mm');

  const lz = scene.lamp.heightMm;
  const rg = keepOutRadius(scene);
  let hMax = 0;
  let belowMin = false;
  let tooNearAxis = false;
  let inGlass = false;
  let outside = false;
  for (const p of footprintSamples(piece)) {
    const h = pieceTopHeight(scene, profile, piece, p.x, p.y);
    hMax = Math.max(hMax, h);
    const r = Math.hypot(p.x - scene.lamp.x, p.y - scene.lamp.y);
    if (r < SOCKET_KEEP_OUT_MM - EPS) tooNearAxis = true;
    if (Math.hypot(r, lz - h) < rg - 1e-3) inGlass = true;
    if (!runAt(profile, p.x, p.y)) outside = true;
    else if (coneHeight(scene, profile, p.x, p.y) < piece.minHeightMm - 1e-3) belowMin = true;
  }
  const w = footprintWidth(ring, convex ? 0 : inr);
  if (hMax > MAX_HEIGHT_TO_WIDTH * w + HEIGHT_SLACK_MM) {
    out.push(`height ${hMax.toFixed(1)} > 3 × min width ${w.toFixed(1)}`);
  }
  if (hMax > maxSolidHeight(scene) + HEIGHT_SLACK_MM) out.push(`height ${hMax.toFixed(1)} > Lz − 8`);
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
