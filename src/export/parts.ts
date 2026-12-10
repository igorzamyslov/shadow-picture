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
 *
 * A piece with no spot for a lamp-facing groove gets none rather than one on
 * the wrong side (which would teach the builder the wrong orientation); the
 * guide and the template flag it.
 */

import { type PrismOptions, type TriangleMesh, pieceMesh } from '../core/mesh';
import { centroid, isSimple, pointInRing, toCounterClockwise } from '../core/polygon';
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
/**
 * A straight lamp-facing wall is preferred (the V cuts it cleanly), unless it
 * lies this much farther from the lamp than the bridged groove would: then it
 * is round the side of the piece and no longer reads as "the lamp side".
 */
const STRAIGHT_EDGE_SLACK_MM = 2;

/** A point on the footprint boundary: edge `edge` (start vertex), fraction `t` along it. */
export interface BoundaryPoint {
  readonly edge: number;
  readonly t: number;
  readonly p: Vec2;
}

export interface OrientationMark {
  /** Centre of the groove's mouth, world mm: where the template tick starts. */
  readonly point: Vec2;
  /** Unit outward normal of the mouth: the direction toward the lamp side. */
  readonly outward: Vec2;
  /**
   * The mouth's ends on the (counter-clockwise) footprint. Usually both on one
   * straight edge; on a curved tile with no edge long enough they span several
   * short edges, and the boundary between them is replaced by the V.
   */
  readonly from: BoundaryPoint;
  readonly to: BoundaryPoint;
}

interface Walk {
  readonly ring: Ring;
  /** Arc length at each vertex; `cum[n]` is the perimeter. */
  readonly cum: readonly number[];
}

function walk(ring: Ring): Walk {
  const cum = [0];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    cum.push((cum[i] ?? 0) + (a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0));
  }
  return { ring, cum };
}

/** The boundary point at arc length `s` (wrapped). */
function pointAt(w: Walk, s: number): BoundaryPoint | null {
  const n = w.ring.length;
  const per = w.cum[n] ?? 0;
  if (!(per > 0)) return null;
  const u = ((s % per) + per) % per;
  for (let i = 0; i < n; i++) {
    const c0 = w.cum[i] ?? 0;
    const c1 = w.cum[i + 1] ?? 0;
    if (u > c1 && i < n - 1) continue;
    const a = w.ring[i];
    const b = w.ring[(i + 1) % n];
    if (!a || !b) return null;
    const t = c1 > c0 ? Math.min(1, Math.max(0, (u - c0) / (c1 - c0))) : 0;
    return { edge: i, t, p: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t } };
  }
  return null;
}

/** Arc length of the outermost crossing of the ray `origin + s·dir` (s > 0) with the ring. */
function rayExit(w: Walk, origin: Vec2, dir: Vec2): number | null {
  const n = w.ring.length;
  let bestS = -Infinity;
  let arc: number | null = null;
  for (let i = 0; i < n; i++) {
    const a = w.ring[i];
    const b = w.ring[(i + 1) % n];
    if (!a || !b) continue;
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const den = dir.x * ey - dir.y * ex;
    if (Math.abs(den) < 1e-12) continue;
    const ox = a.x - origin.x;
    const oy = a.y - origin.y;
    const s = (ox * ey - oy * ex) / den;
    const t = (ox * dir.y - oy * dir.x) / den;
    if (s <= 0 || t < 0 || t > 1) continue;
    if (s > bestS) {
      bestS = s;
      arc = (w.cum[i] ?? 0) + t * Math.hypot(ex, ey);
    }
  }
  return arc;
}

const facing = (lamp: Vec2, point: Vec2, outward: Vec2): number =>
  (lamp.x - point.x) * outward.x + (lamp.y - point.y) * outward.y;

/** The ring as printed: boundary from `to` round to `from`, then the V apex. */
function cutGroove(ring: Ring, mark: OrientationMark, depth: number): Ring {
  const n = ring.length;
  const out: Vec2[] = [];
  const push = (q: Vec2): void => {
    const last = out[out.length - 1];
    // A mouth end can land exactly on a vertex; a repeated point would be a zero-length edge.
    if (!last || Math.hypot(q.x - last.x, q.y - last.y) > 1e-9) out.push(q);
  };
  const { from, to } = mark;
  push(to.p);
  // Vertices strictly after `to` up to and including the start of `from`'s edge.
  const count = from.edge === to.edge && from.t <= to.t ? n : (from.edge - to.edge + n) % n;
  for (let k = 1; k <= count; k++) {
    const q = ring[(to.edge + k) % n];
    if (q) push(q);
  }
  push(from.p);
  push({ x: mark.point.x - mark.outward.x * depth, y: mark.point.y - mark.outward.y * depth });
  const first = out[0];
  const last = out[out.length - 1];
  if (first && last && out.length > 1 && Math.hypot(first.x - last.x, first.y - last.y) <= 1e-9)
    out.pop();
  return out;
}

/** On the edge nearest the lamp among those facing it and long enough to hold the groove. */
function straightEdgeMark(
  ring: Ring,
  lamp: Vec2,
  halfWidth: number,
): (OrientationMark & { dist: number }) | null {
  const margin = halfWidth + NOTCH_CORNER_CLEARANCE_MM;
  let best: (OrientationMark & { dist: number }) | null = null;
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
    const along = Math.min(
      len - margin,
      Math.max(margin, (lamp.x - a.x) * tx + (lamp.y - a.y) * ty),
    );
    const point = { x: a.x + tx * along, y: a.y + ty * along };
    if (facing(lamp, point, outward) <= 0) continue;
    const dist = Math.hypot(lamp.x - point.x, lamp.y - point.y);
    if (best && dist >= best.dist) continue;
    const end = (u: number): BoundaryPoint => ({
      edge: i,
      t: u / len,
      p: { x: a.x + tx * u, y: a.y + ty * u },
    });
    best = { point, outward, from: end(along - halfWidth), to: end(along + halfWidth), dist };
  }
  return best;
}

/**
 * Curved tiles (mosaic) have no edge long enough for the groove, so bridge
 * several short edges: centre the mouth where the ray from the centroid toward
 * the lamp leaves the footprint, put its ends half a mouth either way along
 * the boundary, and cut the V into the chord between them. The chord, not the
 * edges, decides which way the groove faces, so it is checked against the lamp.
 */
function bridgedMark(
  ring: Ring,
  lamp: Vec2,
  halfWidth: number,
  depth: number,
): (OrientationMark & { dist: number }) | null {
  const w = walk(ring);
  const c = centroid(ring);
  const len = Math.hypot(lamp.x - c.x, lamp.y - c.y);
  if (!(len > 1e-9)) return null;
  const s = rayExit(w, c, { x: (lamp.x - c.x) / len, y: (lamp.y - c.y) / len });
  if (s === null) return null;
  const per = w.cum[ring.length] ?? 0;
  // The mouth must leave most of the outline intact, or it is no longer a key.
  if (per < 6 * halfWidth) return null;
  const from = pointAt(w, s - halfWidth);
  const to = pointAt(w, s + halfWidth);
  if (!from || !to) return null;
  const dx = to.p.x - from.p.x;
  const dy = to.p.y - from.p.y;
  const chord = Math.hypot(dx, dy);
  if (chord < halfWidth) return null;
  const outward = { x: dy / chord, y: -dx / chord };
  const point = { x: (from.p.x + to.p.x) / 2, y: (from.p.y + to.p.y) / 2 };
  if (facing(lamp, point, outward) <= 0) return null;
  const mark: OrientationMark = { point, outward, from, to };
  const apex = { x: point.x - outward.x * depth, y: point.y - outward.y * depth };
  // The V must bite into the piece and leave a simple outline for the mesher.
  if (!pointInRing(ring, apex) || !isSimple(cutGroove(ring, mark, depth))) return null;
  return { ...mark, dist: Math.hypot(lamp.x - point.x, lamp.y - point.y) };
}

/**
 * Where the orientation groove goes — always on the lamp side, i.e. its mouth's
 * outward normal points toward the lamp. Null only when no such spot exists
 * (the exporters then flag the piece for orientation by its outline).
 */
export function orientationMark(
  scene: Scene,
  piece: Piece,
  options: PartOptions = {},
): OrientationMark | null {
  const ring = toCounterClockwise(piece.footprint);
  const halfWidth = (options.notchWidthMm ?? DEFAULT_NOTCH_WIDTH_MM) / 2;
  const depth = options.notchDepthMm ?? DEFAULT_NOTCH_DEPTH_MM;
  const lamp = { x: scene.lamp.x, y: scene.lamp.y };
  const straight = straightEdgeMark(ring, lamp, halfWidth);
  const bridged = bridgedMark(ring, lamp, halfWidth, depth);
  const pick =
    straight && (!bridged || straight.dist <= bridged.dist + STRAIGHT_EDGE_SLACK_MM)
      ? straight
      : bridged;
  return pick ? { point: pick.point, outward: pick.outward, from: pick.from, to: pick.to } : null;
}

/** The footprint as printed: the piece's own, with the groove cut in. */
export function printedFootprint(scene: Scene, piece: Piece, options: PartOptions = {}): Ring {
  const ring = toCounterClockwise(piece.footprint);
  if (options.notch === false) return ring;
  const mark = orientationMark(scene, piece, options);
  if (!mark) return ring;
  return cutGroove(ring, mark, options.notchDepthMm ?? DEFAULT_NOTCH_DEPTH_MM);
}

/** The part's solid in world coordinates (as it stands on the board). */
export function partMesh(
  scene: Scene,
  profile: PolarProfile,
  piece: Piece,
  options: PartOptions = {},
): TriangleMesh {
  const prism: PrismOptions = options.pitchMm === undefined ? {} : { pitchMm: options.pitchMm };
  return pieceMesh(
    scene,
    profile,
    { ...piece, footprint: printedFootprint(scene, piece, options) },
    prism,
  );
}
