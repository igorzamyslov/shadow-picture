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
 * untouched. Which block is which, the guide's drawings of the plates say.
 *
 * A piece with no spot for a lamp-facing groove gets none rather than one on
 * the wrong side (which would teach the builder the wrong orientation); the
 * guide and the template flag it.
 */

import { type PrismOptions, type TriangleMesh, pieceMesh } from '../core/mesh';
import {
  centroid,
  distanceToSegment,
  isSimple,
  pointInRing,
  toCounterClockwise,
} from '../core/polygon';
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
/**
 * For a stencil, whose hole has a tooth for the groove. Without one some blocks nearly fit their
 * hole the wrong way round, and the usual groove stops the closest by 0.25 mm, hardly more than the
 * hole's clearance of 0.2 mm. This one stops it by 0.39 mm.
 */
export const STENCIL_NOTCH: PartOptions = { notchWidthMm: 2.4, notchDepthMm: 1.2 };
/** Keep the groove this far from the edge's corners so it never eats one. */
const NOTCH_CORNER_CLEARANCE_MM = 1;
/** Material that must stay between the groove's tip and any other wall: two passes of a 0.4 mm nozzle. */
const MIN_WALL_BEHIND_MM = 0.8;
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
  /** Of the groove: a block with no room for the one asked for gets the usual one. */
  readonly depthMm: number;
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

/** The bottom of the V. */
const grooveTip = ({ point, outward, depthMm }: OrientationMark): Vec2 => ({
  x: point.x - outward.x * depthMm,
  y: point.y - outward.y * depthMm,
});

/** The ring as printed: boundary from `to` round to `from`, then the V apex. */
function cutGroove(ring: Ring, mark: OrientationMark): Ring {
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
  push(grooveTip(mark));
  const first = out[0];
  const last = out[out.length - 1];
  if (first && last && out.length > 1 && Math.hypot(first.x - last.x, first.y - last.y) <= 1e-9)
    out.pop();
  return out;
}

/**
 * True when the groove bites into solid material: its tip is inside the
 * piece, the outline with the V in it does not cross itself, and at least
 * `MIN_WALL_BEHIND_MM` stands between the tip and every other wall. Near a
 * needle-sharp corner the opposite wall can be closer than the groove is deep;
 * the V then cuts right through it and the mesh comes out open.
 */
function biteIsSound(ring: Ring, mark: OrientationMark): boolean {
  const tip = grooveTip(mark);
  if (!pointInRing(ring, tip)) return false;
  const cut = cutGroove(ring, mark);
  if (!isSimple(cut)) return false;
  // The V's own two sides meet at the tip, the last vertex of `cut`.
  for (let i = 0; i + 2 < cut.length; i++) {
    const a = cut[i];
    const b = cut[i + 1];
    if (a && b && distanceToSegment(tip, a, b) < MIN_WALL_BEHIND_MM) return false;
  }
  return true;
}

type Candidate = OrientationMark & { readonly dist: number };

/**
 * On the edge nearest the lamp among those facing it, long enough to hold the
 * groove and with enough wall behind it. An edge that fails gives way to the
 * next nearest.
 */
function straightEdgeMark(
  ring: Ring,
  lamp: Vec2,
  halfWidth: number,
  depth: number,
): Candidate | null {
  const margin = halfWidth + NOTCH_CORNER_CLEARANCE_MM;
  const candidates: Candidate[] = [];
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
    const end = (u: number): BoundaryPoint => ({
      edge: i,
      t: u / len,
      p: { x: a.x + tx * u, y: a.y + ty * u },
    });
    candidates.push({
      point,
      outward,
      depthMm: depth,
      from: end(along - halfWidth),
      to: end(along + halfWidth),
      dist: Math.hypot(lamp.x - point.x, lamp.y - point.y),
    });
  }
  candidates.sort((p, q) => p.dist - q.dist);
  return candidates.find((c) => biteIsSound(ring, c)) ?? null;
}

/**
 * Curved tiles (mosaic) have no edge long enough for the groove, so bridge
 * several short edges: centre the mouth where the ray from the centroid toward
 * the lamp leaves the footprint, put its ends half a mouth either way along
 * the boundary, and cut the V into the chord between them. The chord, not the
 * edges, decides which way the groove faces, so it is checked against the lamp.
 */
function bridgedMark(ring: Ring, lamp: Vec2, halfWidth: number, depth: number): Candidate | null {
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
  const mark: OrientationMark = { point, outward, depthMm: depth, from, to };
  if (!biteIsSound(ring, mark)) return null;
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
  {
    notchWidthMm = DEFAULT_NOTCH_WIDTH_MM,
    notchDepthMm = DEFAULT_NOTCH_DEPTH_MM,
  }: PartOptions = {},
): OrientationMark | null {
  const ring = toCounterClockwise(piece.footprint);
  const lamp = { x: scene.lamp.x, y: scene.lamp.y };
  return (
    markOfSize(ring, lamp, notchWidthMm / 2, notchDepthMm) ??
    markOfSize(ring, lamp, DEFAULT_NOTCH_WIDTH_MM / 2, DEFAULT_NOTCH_DEPTH_MM)
  );
}

function markOfSize(
  ring: Ring,
  lamp: Vec2,
  halfWidth: number,
  depth: number,
): OrientationMark | null {
  const straight = straightEdgeMark(ring, lamp, halfWidth, depth);
  const bridged = bridgedMark(ring, lamp, halfWidth, depth);
  const pick =
    straight && (!bridged || straight.dist <= bridged.dist + STRAIGHT_EDGE_SLACK_MM)
      ? straight
      : bridged;
  if (!pick) return null;
  const { point, outward, depthMm, from, to } = pick;
  return { point, outward, depthMm, from, to };
}

/** The footprint as printed: the piece's own, with the groove cut in. */
export function printedFootprint(scene: Scene, piece: Piece, options: PartOptions = {}): Ring {
  const ring = toCounterClockwise(piece.footprint);
  if (options.notch === false) return ring;
  const mark = orientationMark(scene, piece, options);
  if (!mark) return ring;
  return cutGroove(ring, mark);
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
