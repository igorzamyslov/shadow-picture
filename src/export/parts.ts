/**
 * Printable parts: each piece's solid plus the orientation key that lets the
 * builder put it down the right way round.
 *
 * Tops are slanted (the cone falls away from the lamp), so a block glued 180°
 * round casts the wrong shadow. Debossing an id into the base would need a
 * non-z-graph solid and a font; instead every part carries a small V groove,
 * full height, in the wall that faces the lamp. It is still a z-graph prism
 * (a non-convex footprint the mesher handles), so the part stays watertight,
 * and the template draws a tick at the same spot. The groove sits on the
 * lamp-facing side, whose shadow lands inside the cluster, so the picture is
 * untouched. Identity comes from the plate position table in `assembly.md`
 * and from the footprint itself: chips are never near-symmetric, so each part
 * fits only its own outline on the template.
 */

import { type PrismOptions, type TriangleMesh, pieceMesh } from '../core/mesh';
import { toCounterClockwise } from '../core/polygon';
import { type Piece, type PolarProfile, type Ring, type Scene, type Vec2 } from '../core/types';

export interface PartOptions {
  /** Cut the orientation groove. Default true. */
  readonly notch?: boolean;
  /** Mouth width of the groove, mm. */
  readonly notchWidthMm?: number;
  /** Depth of the groove into the wall, mm. */
  readonly notchDepthMm?: number;
  /** Top sampling pitch, mm. */
  readonly pitchMm?: number;
}

export const DEFAULT_NOTCH_WIDTH_MM = 1.6;
export const DEFAULT_NOTCH_DEPTH_MM = 0.8;
/** Keep the groove this far from the edge's corners so it never eats one. */
const NOTCH_CORNER_CLEARANCE_MM = 1;

export interface OrientationMark {
  /** Index of the footprint edge (start vertex) carrying the groove. */
  readonly edge: number;
  /** Centre of the groove's mouth, on the edge, world mm. */
  readonly point: Vec2;
  /** Unit outward normal of that edge: the direction toward the lamp side. */
  readonly outward: Vec2;
}

/**
 * Where the orientation groove goes: on the edge nearest the lamp among those
 * facing it and long enough to hold the groove, at the point nearest the lamp.
 */
export function orientationMark(scene: Scene, piece: Piece, options: PartOptions = {}): OrientationMark | null {
  const ring = toCounterClockwise(piece.footprint);
  const width = options.notchWidthMm ?? DEFAULT_NOTCH_WIDTH_MM;
  const margin = width / 2 + NOTCH_CORNER_CLEARANCE_MM;
  const lamp = { x: scene.lamp.x, y: scene.lamp.y };
  let best: (OrientationMark & { score: number }) | null = null;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    if (!a || !b) continue;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 2 * margin) continue;
    const tx = (b.x - a.x) / len;
    const ty = (b.y - a.y) / len;
    // Counter-clockwise ring: the outward normal is the edge direction turned right.
    const outward = { x: ty, y: -tx };
    const along = Math.min(len - margin, Math.max(margin, (lamp.x - a.x) * tx + (lamp.y - a.y) * ty));
    const point = { x: a.x + tx * along, y: a.y + ty * along };
    const facing = (lamp.x - point.x) * outward.x + (lamp.y - point.y) * outward.y;
    const dist = Math.hypot(lamp.x - point.x, lamp.y - point.y);
    // Facing edges always win; among them (or failing them) the nearest one.
    const score = (facing > 0 ? 0 : 1e6) + dist;
    if (!best || score < best.score) best = { edge: i, point, outward, score };
  }
  return best ? { edge: best.edge, point: best.point, outward: best.outward } : null;
}

/** The footprint as printed: the piece's own, with the groove cut in. */
export function printedFootprint(scene: Scene, piece: Piece, options: PartOptions = {}): Ring {
  const ring = toCounterClockwise(piece.footprint);
  if (options.notch === false) return ring;
  const mark = orientationMark(scene, piece, options);
  if (!mark) return ring;
  const w = (options.notchWidthMm ?? DEFAULT_NOTCH_WIDTH_MM) / 2;
  const d = options.notchDepthMm ?? DEFAULT_NOTCH_DEPTH_MM;
  // Edge tangent is the outward normal turned left.
  const t = { x: -mark.outward.y, y: mark.outward.x };
  const p = mark.point;
  const groove: Vec2[] = [
    { x: p.x - t.x * w, y: p.y - t.y * w },
    { x: p.x - mark.outward.x * d, y: p.y - mark.outward.y * d },
    { x: p.x + t.x * w, y: p.y + t.y * w },
  ];
  return [...ring.slice(0, mark.edge + 1), ...groove, ...ring.slice(mark.edge + 1)];
}

/** The part's solid in world coordinates (as it stands on the board). */
export function partMesh(scene: Scene, profile: PolarProfile, piece: Piece, options: PartOptions = {}): TriangleMesh {
  const prism: PrismOptions = options.pitchMm === undefined ? {} : { pitchMm: options.pitchMm };
  return pieceMesh(scene, profile, { ...piece, footprint: printedFootprint(scene, piece, options) }, prism);
}
