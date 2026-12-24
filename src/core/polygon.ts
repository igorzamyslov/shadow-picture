/**
 * Pure polygon maths on closed rings.
 *
 * A {@link Ring} never repeats its first vertex; the closing edge is implicit.
 * Positive signed area means counter-clockwise, which is the winding used for
 * outer boundaries.
 */

import { type Ring, type Vec2 } from './types';

export interface Bounds {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

/** Twice the signed area — the shoelace sum, without the final halving. */
function shoelace(ring: Ring): number {
  const n = ring.length;
  if (n < 3) return 0;
  let sum = 0;
  let prev = ring[n - 1];
  if (!prev) return 0;
  for (let i = 0; i < n; i++) {
    const cur = ring[i];
    if (!cur) continue;
    sum += prev.x * cur.y - cur.x * prev.y;
    prev = cur;
  }
  return sum;
}

/** Signed area. Positive for counter-clockwise rings. */
export function signedArea(ring: Ring): number {
  return shoelace(ring) / 2;
}

export function area(ring: Ring): number {
  return Math.abs(signedArea(ring));
}

/** Reverse winding. */
export function reverse(ring: Ring): Ring {
  return [...ring].reverse();
}

/** Force counter-clockwise winding. */
export function toCounterClockwise(ring: Ring): Ring {
  return signedArea(ring) < 0 ? reverse(ring) : ring;
}

/**
 * Area centroid. Falls back to the vertex mean for degenerate (zero-area)
 * rings so callers always get a usable point.
 */
export function centroid(ring: Ring): Vec2 {
  const n = ring.length;
  if (n === 0) return { x: 0, y: 0 };
  const a2 = shoelace(ring);
  if (Math.abs(a2) < 1e-12) {
    let sx = 0;
    let sy = 0;
    for (const p of ring) {
      sx += p.x;
      sy += p.y;
    }
    return { x: sx / n, y: sy / n };
  }
  let cx = 0;
  let cy = 0;
  let prev = ring[n - 1];
  if (!prev) return { x: 0, y: 0 };
  for (let i = 0; i < n; i++) {
    const cur = ring[i];
    if (!cur) continue;
    const cross = prev.x * cur.y - cur.x * prev.y;
    cx += (prev.x + cur.x) * cross;
    cy += (prev.y + cur.y) * cross;
    prev = cur;
  }
  return { x: cx / (3 * a2), y: cy / (3 * a2) };
}

export function bounds(ring: Ring): Bounds {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const p of ring) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}

export function perimeter(ring: Ring): number {
  const n = ring.length;
  if (n < 2) return 0;
  let total = 0;
  let prev = ring[n - 1];
  if (!prev) return 0;
  for (let i = 0; i < n; i++) {
    const cur = ring[i];
    if (!cur) continue;
    total += Math.hypot(cur.x - prev.x, cur.y - prev.y);
    prev = cur;
  }
  return total;
}

export function translate(ring: Ring, dx: number, dy: number): Ring {
  return ring.map((p) => ({ x: p.x + dx, y: p.y + dy }));
}

/** Uniformly scale a ring about `origin`. This is exactly what casting a shadow does. */
export function scaleAbout(ring: Ring, origin: Vec2, factor: number): Ring {
  return ring.map((p) => ({
    x: origin.x + factor * (p.x - origin.x),
    y: origin.y + factor * (p.y - origin.y),
  }));
}

/** Even-odd crossing test. Points exactly on an edge may return either result. */
export function pointInRing(ring: Ring, p: Vec2): boolean {
  const n = ring.length;
  if (n < 3) return false;
  let inside = false;
  let prev = ring[n - 1];
  if (!prev) return false;
  for (let i = 0; i < n; i++) {
    const cur = ring[i];
    if (!cur) continue;
    if (cur.y > p.y !== prev.y > p.y) {
      const t = (p.y - cur.y) / (prev.y - cur.y);
      if (p.x < cur.x + t * (prev.x - cur.x)) inside = !inside;
    }
    prev = cur;
  }
  return inside;
}

/** Perpendicular distance from `p` to the segment `a`–`b`. */
export function distanceToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-18) return Math.hypot(p.x - a.x, p.y - a.y);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Douglas-Peucker on an open chain, inclusive of both endpoints. */
function simplifyChain(points: readonly Vec2[], tolerance: number): Vec2[] {
  const n = points.length;
  if (n < 3) return [...points];
  const first = points[0];
  const last = points[n - 1];
  if (!first || !last) return [...points];
  let maxDist = -1;
  let index = 0;
  for (let i = 1; i < n - 1; i++) {
    const p = points[i];
    if (!p) continue;
    const d = distanceToSegment(p, first, last);
    if (d > maxDist) {
      maxDist = d;
      index = i;
    }
  }
  if (maxDist <= tolerance) return [first, last];
  const left = simplifyChain(points.slice(0, index + 1), tolerance);
  const right = simplifyChain(points.slice(index), tolerance);
  left.pop();
  return [...left, ...right];
}

/**
 * Douglas-Peucker simplification of a closed ring.
 *
 * The ring is split at its two most distant vertices so the result does not
 * depend on where the vertex list happens to start.
 */
export function simplify(ring: Ring, tolerance: number): Ring {
  const n = ring.length;
  if (n < 4 || tolerance <= 0) return ring;
  // Anchor on the vertex pair that is farthest apart along the ring's longest
  // axis; any stable, winding-independent choice works.
  const b = bounds(ring);
  const horizontal = b.maxX - b.minX >= b.maxY - b.minY;
  let loIdx = 0;
  let hiIdx = 0;
  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < n; i++) {
    const p = ring[i];
    if (!p) continue;
    const key = horizontal ? p.x : p.y;
    if (key < lo) {
      lo = key;
      loIdx = i;
    }
    if (key > hi) {
      hi = key;
      hiIdx = i;
    }
  }
  if (loIdx === hiIdx) return ring;
  const start = Math.min(loIdx, hiIdx);
  const end = Math.max(loIdx, hiIdx);
  const chainA = ring.slice(start, end + 1);
  const chainB = [...ring.slice(end), ...ring.slice(0, start + 1)];
  const a = simplifyChain(chainA, tolerance);
  const c = simplifyChain(chainB, tolerance);
  // Both chains include the shared endpoints; drop the duplicates.
  a.pop();
  c.pop();
  const out = [...a, ...c];
  return out.length >= 3 ? out : ring;
}

/**
 * One round of Chaikin corner cutting on a closed ring.
 *
 * Each edge contributes two points at 1/4 and 3/4 along it, which converges to
 * a quadratic B-spline. This is what turns pixel-traced outlines into the
 * pebble shapes the tiles are supposed to be.
 */
export function chaikinOnce(ring: Ring): Ring {
  const n = ring.length;
  if (n < 3) return ring;
  const out: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    if (!a || !b) continue;
    out.push({ x: a.x + 0.25 * (b.x - a.x), y: a.y + 0.25 * (b.y - a.y) });
    out.push({ x: a.x + 0.75 * (b.x - a.x), y: a.y + 0.75 * (b.y - a.y) });
  }
  return out;
}

/** Repeated Chaikin smoothing. Two or three rounds is usually enough. */
export function smooth(ring: Ring, rounds: number): Ring {
  let out = ring;
  for (let i = 0; i < rounds; i++) out = chaikinOnce(out);
  return out;
}

/**
 * Drop vertices closer together than `minSpacing`, keeping the ring closed.
 *
 * Chaikin doubles the vertex count each round, so this runs afterwards to keep
 * meshes and STL exports a sane size.
 */
export function decimate(ring: Ring, minSpacing: number): Ring {
  const n = ring.length;
  if (n < 4 || minSpacing <= 0) return ring;
  const out: Vec2[] = [];
  const firstPoint = ring[0];
  if (!firstPoint) return ring;
  let anchor = firstPoint;
  out.push(anchor);
  for (let i = 1; i < n; i++) {
    const p = ring[i];
    if (!p) continue;
    if (Math.hypot(p.x - anchor.x, p.y - anchor.y) >= minSpacing) {
      out.push(p);
      anchor = p;
    }
  }
  // The closing edge may now be too short; drop the last vertex if so.
  const last = out[out.length - 1];
  if (out.length > 3 && last && Math.hypot(last.x - firstPoint.x, last.y - firstPoint.y) < minSpacing) {
    out.pop();
  }
  return out.length >= 3 ? out : ring;
}

/**
 * Largest inscribed-circle radius, approximated by sampling the ring's own
 * vertices and centroid. Used as a cheap "is this tile thick enough to print"
 * test, so it errs on the low side rather than the high side.
 */
export function approximateMinFeature(ring: Ring): number {
  const n = ring.length;
  if (n < 3) return 0;
  const c = centroid(ring);
  let minDist = Number.POSITIVE_INFINITY;
  let prev = ring[n - 1];
  if (!prev) return 0;
  for (let i = 0; i < n; i++) {
    const cur = ring[i];
    if (!cur) continue;
    const d = distanceToSegment(c, prev, cur);
    if (d < minDist) minDist = d;
    prev = cur;
  }
  return Number.isFinite(minDist) ? minDist * 2 : 0;
}

/** Do the axis-aligned bounding boxes of two rings overlap? A cheap pre-filter. */
export function boundsOverlap(a: Bounds, b: Bounds, margin = 0): boolean {
  return (
    a.minX - margin <= b.maxX &&
    b.minX - margin <= a.maxX &&
    a.minY - margin <= b.maxY &&
    b.minY - margin <= a.maxY
  );
}

/** Centre and enclosing radius — the cheapest useful proximity filter. */
export function boundingCircle(ring: Ring): { center: Vec2; radius: number } {
  const c = centroid(ring);
  let radius = 0;
  for (const p of ring) {
    const d = Math.hypot(p.x - c.x, p.y - c.y);
    if (d > radius) radius = d;
  }
  return { center: c, radius };
}

/**
 * Convex hull by Andrew's monotone chain, counter-clockwise.
 *
 * Used to build the silhouette of a cylinder under a point light: the shadow
 * of a peg is the hull of the two discs its ends project to.
 */
export function convexHull(points: readonly Vec2[]): Ring {
  if (points.length < 3) return [...points];
  return hullOfSorted([...points].sort(byXThenY));
}

/** The order {@link hullOfSorted} takes its points in. */
export function byXThenY(a: Vec2, b: Vec2): number {
  return a.x === b.x ? a.y - b.y : a.x - b.x;
}

/** Convex hull of points already sorted by {@link byXThenY}: for many hulls of parts of one set. */
export function hullOfSorted(sorted: readonly Vec2[]): Ring {
  if (sorted.length < 3) return [...sorted];
  const cross = (o: Vec2, a: Vec2, b: Vec2): number =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (input: readonly Vec2[]): Vec2[] => {
    const out: Vec2[] = [];
    for (const p of input) {
      while (out.length >= 2) {
        const a = out[out.length - 2];
        const b = out[out.length - 1];
        if (!a || !b || cross(a, b, p) > 0) break;
        out.pop();
      }
      out.push(p);
    }
    out.pop();
    return out;
  };
  const lower = half(sorted);
  const upper = half([...sorted].reverse());
  const hull = [...lower, ...upper];
  return hull.length >= 3 ? hull : [...sorted];
}

function orientation(a: Vec2, b: Vec2, c: Vec2): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

/** Proper segment intersection. Collinear touching does not count. */
export function segmentsIntersect(a1: Vec2, a2: Vec2, b1: Vec2, b2: Vec2): boolean {
  // Orientations within rounding of zero are collinear; without the tolerance
  // two collinear edges (two mosaic tiles inset from the same cut) flip signs
  // on float noise and read as crossing.
  const la = Math.hypot(a2.x - a1.x, a2.y - a1.y);
  const lb = Math.hypot(b2.x - b1.x, b2.y - b1.y);
  const eps = 1e-9 * Math.max(la, lb) * Math.max(la, lb, 1);
  const sgn = (v: number): number => (v > eps ? 1 : v < -eps ? -1 : 0);
  const d1 = sgn(orientation(b1, b2, a1));
  const d2 = sgn(orientation(b1, b2, a2));
  const d3 = sgn(orientation(a1, a2, b1));
  const d4 = sgn(orientation(a1, a2, b2));
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/**
 * Do two rings overlap in area?
 *
 * Bounding circle → bounding box → edge crossings → containment. Exact for
 * every case except two rings that touch only at a vertex, which is not a
 * collision worth flagging.
 */
export function ringsOverlap(a: Ring, b: Ring): boolean {
  if (a.length < 3 || b.length < 3) return false;
  const ca = boundingCircle(a);
  const cb = boundingCircle(b);
  if (Math.hypot(ca.center.x - cb.center.x, ca.center.y - cb.center.y) > ca.radius + cb.radius) {
    return false;
  }
  if (!boundsOverlap(bounds(a), bounds(b))) return false;
  for (let i = 0; i < a.length; i++) {
    const a1 = a[i];
    const a2 = a[(i + 1) % a.length];
    if (!a1 || !a2) continue;
    for (let j = 0; j < b.length; j++) {
      const b1 = b[j];
      const b2 = b[(j + 1) % b.length];
      if (!b1 || !b2) continue;
      if (segmentsIntersect(a1, a2, b1, b2)) return true;
    }
  }
  // No crossings: either disjoint, or one is wholly inside the other.
  const pa = a[0];
  const pb = b[0];
  if (pa && pointInRing(b, pa)) return true;
  if (pb && pointInRing(a, pb)) return true;
  return false;
}

/**
 * Smallest distance between two simple rings, `0` when they overlap.
 *
 * For disjoint polygons the closest pair always involves a vertex of one and
 * an edge of the other, so vertex–segment distances both ways are exact.
 */
export function ringDistance(a: Ring, b: Ring): number {
  if (ringsOverlap(a, b)) return 0;
  let best = Number.POSITIVE_INFINITY;
  const pass = (p: Ring, q: Ring): void => {
    for (const v of p) {
      for (let j = 0; j < q.length; j++) {
        const q1 = q[j];
        const q2 = q[(j + 1) % q.length];
        if (!q1 || !q2) continue;
        const d = distanceToSegment(v, q1, q2);
        if (d < best) best = d;
      }
    }
  };
  pass(a, b);
  pass(b, a);
  return best;
}

/** True when every turn of the ring goes the same way (collinear allowed). */
export function isConvex(ring: Ring): boolean {
  const n = ring.length;
  if (n < 3) return false;
  let sign = 0;
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    const c = ring[(i + 2) % n];
    if (!a || !b || !c) return false;
    const o = orientation(a, b, c);
    if (Math.abs(o) < 1e-12) continue;
    const s = Math.sign(o);
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return sign !== 0;
}

/**
 * Minimum caliper width of a convex ring: the narrowest slot it fits through.
 * For a convex polygon the narrowest direction is always normal to an edge.
 */
export function minWidth(ring: Ring): number {
  const n = ring.length;
  if (n < 3) return 0;
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    if (!a || !b) continue;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1e-12) continue;
    const nx = -(b.y - a.y) / len;
    const ny = (b.x - a.x) / len;
    let far = 0;
    for (const p of ring) far = Math.max(far, Math.abs((p.x - a.x) * nx + (p.y - a.y) * ny));
    if (far < best) best = far;
  }
  return Number.isFinite(best) ? best : 0;
}

/** Signed distance from `p` to the nearest edge line of a CCW convex ring; positive inside. */
function convexDepth(ring: Ring, p: Vec2): number {
  let depth = Number.POSITIVE_INFINITY;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    if (!a || !b) continue;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1e-12) continue;
    const d = ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / len;
    if (d < depth) depth = d;
  }
  return depth;
}

/**
 * Radius of the largest inscribed circle of a CCW convex ring.
 *
 * The depth function is concave over a convex polygon, so a coarse grid
 * followed by a shrinking pattern search converges on the true maximum.
 */
export function convexInradius(ring: Ring): number {
  if (ring.length < 3) return 0;
  const ccw = toCounterClockwise(ring);
  const bb = bounds(ccw);
  let best = centroid(ccw);
  let bestD = convexDepth(ccw, best);
  const steps = 8;
  for (let i = 0; i <= steps; i++) {
    for (let j = 0; j <= steps; j++) {
      const p = {
        x: bb.minX + ((bb.maxX - bb.minX) * i) / steps,
        y: bb.minY + ((bb.maxY - bb.minY) * j) / steps,
      };
      const d = convexDepth(ccw, p);
      if (d > bestD) {
        bestD = d;
        best = p;
      }
    }
  }
  let step = Math.max(bb.maxX - bb.minX, bb.maxY - bb.minY) / steps;
  while (step > 1e-3) {
    let moved = false;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ] as const) {
      const p = { x: best.x + dx * step, y: best.y + dy * step };
      const d = convexDepth(ccw, p);
      if (d > bestD) {
        bestD = d;
        best = p;
        moved = true;
      }
    }
    if (!moved) step /= 2;
  }
  return Math.max(0, bestD);
}

/**
 * Clip the ray `origin + t·dir` (t ≥ 0) against a CCW convex ring shrunk by
 * `inset`. Returns the parameter interval inside, or `null`.
 */
export function clipRayConvex(
  ring: Ring,
  origin: Vec2,
  dir: Vec2,
  inset = 0,
): { t0: number; t1: number } | null {
  let t0 = 0;
  let t1 = Number.POSITIVE_INFINITY;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    if (!a || !b) continue;
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const len = Math.hypot(ex, ey);
    if (len < 1e-12) continue;
    // Inside means (e × (p − a)) / |e| ≥ inset, which is linear in t.
    const c0 = (ex * (origin.y - a.y) - ey * (origin.x - a.x)) / len - inset;
    const c1 = (ex * dir.y - ey * dir.x) / len;
    if (Math.abs(c1) < 1e-15) {
      if (c0 < 0) return null;
      continue;
    }
    const t = -c0 / c1;
    if (c1 > 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return null;
  }
  return Number.isFinite(t1) ? { t0, t1 } : null;
}

/**
 * Keep the part of a ring on the side of the line through `point` where
 * `(p − point)·normal ≥ 0` — one Sutherland–Hodgman pass.
 *
 * Exact for convex subjects. A non-convex subject that the line would cut into
 * several pieces comes back as one ring joined by zero-width bridges, so
 * callers clip only subjects that lie (almost) wholly on the kept side.
 */
export function clipHalfPlane(ring: Ring, point: Vec2, normal: Vec2): Ring {
  const n = ring.length;
  if (n === 0) return ring;
  const side = (p: Vec2): number => (p.x - point.x) * normal.x + (p.y - point.y) * normal.y;
  const out: Vec2[] = [];
  let prev = ring[n - 1];
  if (!prev) return [];
  let sp = side(prev);
  for (let i = 0; i < n; i++) {
    const cur = ring[i];
    if (!cur) continue;
    const sc = side(cur);
    if (sc >= 0) {
      if (sp < 0) {
        const t = sp / (sp - sc);
        out.push({ x: prev.x + t * (cur.x - prev.x), y: prev.y + t * (cur.y - prev.y) });
      }
      out.push(cur);
    } else if (sp >= 0) {
      const t = sp / (sp - sc);
      out.push({ x: prev.x + t * (cur.x - prev.x), y: prev.y + t * (cur.y - prev.y) });
    }
    prev = cur;
    sp = sc;
  }
  return out;
}

/** Inward unit normal of edge `a → b` of a counter-clockwise ring. */
function inwardNormal(a: Vec2, b: Vec2): Vec2 | null {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len < 1e-12) return null;
  return { x: -(b.y - a.y) / len, y: (b.x - a.x) / len };
}

/**
 * Clip `subject` to the convex CCW ring `clip` shrunk by `inset` (each edge
 * moved inward by that much). With `inset = 0` this is plain Sutherland–Hodgman.
 */
export function clipToConvex(subject: Ring, clip: Ring, inset = 0): Ring {
  let out = subject;
  const n = clip.length;
  for (let i = 0; i < n && out.length > 0; i++) {
    const a = clip[i];
    const b = clip[(i + 1) % n];
    if (!a || !b) continue;
    const nrm = inwardNormal(a, b);
    if (!nrm) continue;
    out = clipHalfPlane(out, { x: a.x + nrm.x * inset, y: a.y + nrm.y * inset }, nrm);
  }
  return out;
}

/** A convex CCW ring shrunk by `d` on every edge; empty if it vanishes. */
export function insetConvex(ring: Ring, d: number): Ring {
  const out = clipToConvex(ring, ring, d);
  return out.length >= 3 && area(out) > 1e-9 ? out : [];
}

/** Signed distance to the ring's boundary: positive inside, negative outside. */
export function signedDistance(ring: Ring, p: Vec2): number {
  let d = Number.POSITIVE_INFINITY;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    if (!a || !b) continue;
    d = Math.min(d, distanceToSegment(p, a, b));
  }
  return pointInRing(ring, p) ? d : -d;
}

/**
 * Largest inscribed-circle radius of any simple ring, convex or not.
 *
 * The depth function of a non-convex polygon has several local maxima, so a
 * lattice picks the best basin and a pattern search climbs it. It can only
 * under-estimate, which is the safe side for a "thick enough to print" test.
 */
export function inradius(ring: Ring): number {
  if (ring.length < 3) return 0;
  const bb = bounds(ring);
  const steps = 14;
  let best = centroid(ring);
  let bestD = signedDistance(ring, best);
  for (let i = 0; i <= steps; i++) {
    for (let j = 0; j <= steps; j++) {
      const p = {
        x: bb.minX + ((bb.maxX - bb.minX) * (i + 0.5)) / (steps + 1),
        y: bb.minY + ((bb.maxY - bb.minY) * (j + 0.5)) / (steps + 1),
      };
      const d = signedDistance(ring, p);
      if (d > bestD) {
        bestD = d;
        best = p;
      }
    }
  }
  let step = Math.max(bb.maxX - bb.minX, bb.maxY - bb.minY) / (steps + 1);
  while (step > 1e-3) {
    let moved = false;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ] as const) {
      const p = { x: best.x + dx * step, y: best.y + dy * step };
      const d = signedDistance(ring, p);
      if (d > bestD) {
        bestD = d;
        best = p;
        moved = true;
      }
    }
    if (!moved) step /= 2;
  }
  return Math.max(0, bestD);
}

/** True when no two non-adjacent edges of the ring cross. O(n²). */
export function isSimple(ring: Ring): boolean {
  const n = ring.length;
  if (n < 3) return false;
  for (let i = 0; i < n; i++) {
    const a1 = ring[i];
    const a2 = ring[(i + 1) % n];
    if (!a1 || !a2) return false;
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const b1 = ring[j];
      const b2 = ring[(j + 1) % n];
      if (!b1 || !b2) return false;
      if (segmentsIntersect(a1, a2, b1, b2)) return false;
    }
  }
  return true;
}

/** Distance from a point to a ring's boundary (0 inside). */
export function ringPointDistance(ring: Ring, p: Vec2): number {
  if (pointInRing(ring, p)) return 0;
  let d = Number.POSITIVE_INFINITY;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    if (a && b) d = Math.min(d, distanceToSegment(p, a, b));
  }
  return d;
}

/** Closest pair of points between two disjoint rings (vertex–edge search). */
export function closestPair(a: Ring, b: Ring): { d: number; from: Vec2; to: Vec2 } {
  let best = { d: Number.POSITIVE_INFINITY, from: { x: 0, y: 0 }, to: { x: 0, y: 0 } };
  const pass = (p: Ring, q: Ring, flip: boolean): void => {
    for (const v of p) {
      for (let j = 0; j < q.length; j++) {
        const q1 = q[j];
        const q2 = q[(j + 1) % q.length];
        if (!q1 || !q2) continue;
        const dx = q2.x - q1.x;
        const dy = q2.y - q1.y;
        const len2 = dx * dx + dy * dy;
        const t = len2 > 0 ? Math.max(0, Math.min(1, ((v.x - q1.x) * dx + (v.y - q1.y) * dy) / len2)) : 0;
        const w = { x: q1.x + t * dx, y: q1.y + t * dy };
        const d = Math.sqrt((w.x - v.x) ** 2 + (w.y - v.y) ** 2);
        if (d < best.d) best = flip ? { d, from: w, to: v } : { d, from: v, to: w };
      }
    }
  };
  pass(a, b, false);
  pass(b, a, true);
  return best;
}
