/**
 * Build rules (spec §9, amendment 10), checked on the finished geometry.
 *
 * The solvers enforce these while placing; this module re-checks a finished
 * piece independently so tests and exporters do not have to trust the solver.
 */

import { coneHeight, footprintSamples, pieceTopHeight } from './cone';
import { area, bounds, boundsOverlap, convexInradius, isConvex, minWidth, ringDistance } from './polygon';
import { runAt } from './profile';
import {
  MIN_PIECE_HEIGHT_MM,
  SOCKET_KEEP_OUT_MM,
  keepOutRadius,
  maxSolidHeight,
} from './scene';
import { type Piece, type PolarProfile, type Scene } from './types';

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

/** Every build rule a single piece breaks; empty when it is printable and placeable. */
export function buildRuleViolations(
  scene: Scene,
  profile: PolarProfile,
  piece: Piece,
  options: RuleCheckOptions = {},
): string[] {
  const out: string[] = [];
  const ring = piece.footprint;
  if (!isConvex(ring)) out.push('footprint is not convex');
  if (area(ring) < MIN_AREA_MM2) out.push(`area ${area(ring).toFixed(1)} < ${String(MIN_AREA_MM2)} mm²`);
  const inr = convexInradius(ring);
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
  const w = minWidth(ring);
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
