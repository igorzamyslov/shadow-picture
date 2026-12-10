/**
 * The light cone and the top surface of every piece.
 *
 * A solid point at radius r and height h on a ray casts its shadow tip to
 * `r·Lz/(Lz − h)`. Setting that equal to `b_k` gives `h = Lz·(1 − r/b_k)`: the
 * cone. Any point on the cone casts exactly to the outline, wherever it sits
 * on the ray — which is why a rim piece's top *is* the cone, curved where the
 * outline curves, and why no piece capped by it can spill past the outline.
 */

import { pointInRing } from './polygon';
import { runAt } from './profile';
import { glassClearHeight } from './scene';
import { type Piece, type PolarProfile, type Scene, type TopPlane } from './types';

/** Cone height at a board point; 0 outside the target. */
export function coneHeight(scene: Scene, profile: PolarProfile, x: number, y: number): number {
  const hit = runAt(profile, x, y);
  if (!hit) return 0;
  return scene.lamp.heightMm * (1 - hit.r / hit.run.b);
}

export function planeHeight(plane: TopPlane, x: number, y: number): number {
  return plane ? plane.z0 + plane.gx * x + plane.gy * y : Number.POSITIVE_INFINITY;
}

/**
 * The piece's top formula `max(h_min, min(cone, plane, glassClear))` at
 * `(x, y)`, without testing whether the point is on the footprint. Exporters
 * evaluating vertices that lie exactly on the boundary want this one.
 */
export function pieceTopHeight(
  scene: Scene,
  profile: PolarProfile,
  piece: Piece,
  x: number,
  y: number,
): number {
  const r = Math.hypot(x - scene.lamp.x, y - scene.lamp.y);
  const h = Math.min(
    coneHeight(scene, profile, x, y),
    planeHeight(piece.plane, x, y),
    glassClearHeight(scene, r),
  );
  return Math.max(piece.minHeightMm, h);
}

/** Height of the piece's solid above `(x, y)`; 0 off the footprint. */
export function pieceHeight(
  scene: Scene,
  profile: PolarProfile,
  piece: Piece,
  x: number,
  y: number,
): number {
  if (!pointInRing(piece.footprint, { x, y })) return 0;
  return pieceTopHeight(scene, profile, piece, x, y);
}

/**
 * Points covering a footprint densely enough to bound its top: the boundary
 * every `step` mm (where the cone peaks — innermost points are on the edge)
 * plus an interior lattice.
 */
export function footprintSamples(piece: Piece, step = 0.5): { x: number; y: number }[] {
  const ring = piece.footprint;
  const out: { x: number; y: number }[] = [];
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    if (!a || !b) continue;
    minX = Math.min(minX, a.x);
    maxX = Math.max(maxX, a.x);
    minY = Math.min(minY, a.y);
    maxY = Math.max(maxY, a.y);
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step));
    for (let k = 0; k < n; k++) {
      out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
    }
  }
  const inner = step * 2;
  for (let y = minY + inner / 2; y < maxY; y += inner) {
    for (let x = minX + inner / 2; x < maxX; x += inner) {
      if (pointInRing(ring, { x, y })) out.push({ x, y });
    }
  }
  return out;
}

export function pieceMaxHeight(scene: Scene, profile: PolarProfile, piece: Piece): number {
  let h = 0;
  for (const p of footprintSamples(piece)) {
    h = Math.max(h, pieceTopHeight(scene, profile, piece, p.x, p.y));
  }
  return h;
}

/**
 * Farthest radius the piece's point-source shadow reaches, measured from the
 * lamp axis. Equals `b` for a rim piece whose top touches the cone.
 */
export function pieceReach(scene: Scene, profile: PolarProfile, piece: Piece): number {
  const lz = scene.lamp.heightMm;
  let reach = 0;
  for (const p of footprintSamples(piece)) {
    const h = pieceTopHeight(scene, profile, piece, p.x, p.y);
    const r = Math.hypot(p.x - scene.lamp.x, p.y - scene.lamp.y);
    reach = Math.max(reach, h >= lz ? Number.POSITIVE_INFINITY : (r * lz) / (lz - h));
  }
  return reach;
}
