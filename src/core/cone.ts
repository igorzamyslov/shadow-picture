/**
 * The light cone and the top surface of every piece.
 *
 * A solid point at radius r and height h on a ray casts its shadow tip to
 * `r·Lz/(Lz − h)`. Setting that equal to `b_k` gives `h = Lz·(1 − r/b_k)`: the
 * cone. Any point on the cone casts exactly to the outline, wherever it sits
 * on the ray — which is why a rim piece's top *is* the cone, curved where the
 * outline curves, and why no piece capped by it can spill past the outline.
 */

import { bounds, pointInRing } from './polygon';
import { binOfDirection, runAt } from './profile';
import { glassClearHeight, keepOutRadius } from './scene';
import { type Piece, type PolarProfile, type Ring, type Scene, type TopPlane, type Vec2 } from './types';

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

/**
 * How much coarser than usual a footprint may be sampled: 1 up to 100 mm
 * across, then in proportion, so checking a bed-sized block costs no more
 * than checking a large one on a 400 mm board.
 */
export function sampleScale(ring: Ring): number {
  const b = bounds(ring);
  return Math.max(1, Math.max(b.maxX - b.minX, b.maxY - b.minY) / 100);
}

/** Golden-section argmax of a unimodal `f` on `[lo, hi]`. */
function argmaxUnimodal(f: (t: number) => number, lo: number, hi: number): number {
  const g = (Math.sqrt(5) - 1) / 2;
  let a = lo;
  let b = hi;
  let c = b - g * (b - a);
  let d = a + g * (b - a);
  let fc = f(c);
  let fd = f(d);
  for (let k = 0; k < 80 && b - a > 1e-9; k++) {
    if (fc >= fd) {
      b = d;
      d = c;
      fd = fc;
      c = b - g * (b - a);
      fc = f(c);
    } else {
      a = c;
      c = d;
      fc = fd;
      d = a + g * (b - a);
      fd = f(d);
    }
  }
  return (a + b) / 2;
}

/** Roots of a convex `h` on `[lo, hi]` (at most two), by bisection either side of its minimum. */
function convexRoots(h: (t: number) => number, lo: number, hi: number): number[] {
  const tm = argmaxUnimodal((t) => -h(t), lo, hi);
  if (h(tm) > 0) return [];
  const out: number[] = [];
  const bisect = (a0: number, b0: number): void => {
    let a = a0;
    let b = b0;
    if (Math.sign(h(a)) === Math.sign(h(b))) return;
    for (let k = 0; k < 80 && b - a > 1e-10; k++) {
      const m = (a + b) / 2;
      if (Math.sign(h(m)) === Math.sign(h(a))) a = m;
      else b = m;
    }
    out.push((a + b) / 2);
  };
  bisect(lo, tm);
  bisect(tm, hi);
  return out;
}

/** Parameters t ∈ (0, 1) where `o + t·d` is at distance `rad` from `c`. */
function circleCrossings(o: Vec2, d: Vec2, c: Vec2, rad: number): number[] {
  const fx = o.x - c.x;
  const fy = o.y - c.y;
  const A = d.x * d.x + d.y * d.y;
  const B = 2 * (fx * d.x + fy * d.y);
  const C = fx * fx + fy * fy - rad * rad;
  const disc = B * B - 4 * A * C;
  if (A <= 0 || disc < 0) return [];
  const sq = Math.sqrt(disc);
  return [(-B - sq) / (2 * A), (-B + sq) / (2 * A)].filter((t) => t > 0 && t < 1);
}

/**
 * Exact maximum of `min(cone, plane, glass)` along the segment `o + t·d`,
 * `t ∈ [0, 1]`, with the cone read in one fixed `bin`. Along any straight
 * line the cone `Lz(1 − r/b)` is concave (r is convex), the glass clearance
 * `Lz − √(r_g² − r²)` is convex and the plane is linear. So once the segment
 * is split where the run or the glass formula changes, the maximum of the
 * min is at an end, at the peak of `min(cone, plane)` (concave, one peak), or
 * where the convex glass meets the cone or the plane (two crossings each).
 * Returns `floor` when nothing on the segment is taller: the cone at the
 * segment's nearest point to the axis bounds it, and settles most segments of
 * a piece once its peak has been found.
 */
function segmentMax(scene: Scene, profile: PolarProfile, piece: Piece, bin: number, o: Vec2, d: Vec2, floor: number): number {
  const lamp = scene.lamp;
  const rg = keepOutRadius(scene);
  const runs = profile.runs[bin] ?? [];
  const dd = d.x * d.x + d.y * d.y;
  /** Where the line `o + t·d` passes nearest the axis. */
  const tFoot = dd > 0 ? ((profile.center.x - o.x) * d.x + (profile.center.y - o.y) * d.y) / dd : 0;
  const tNear = Math.min(1, Math.max(0, tFoot));
  const rNear = Math.sqrt((o.x + tNear * d.x - profile.center.x) ** 2 + (o.y + tNear * d.y - profile.center.y) ** 2);
  let bound = 0;
  for (const run of runs) bound = Math.max(bound, lamp.heightMm * (1 - Math.max(rNear, run.a) / run.b));
  if (bound <= floor) return floor;
  const cuts = [0, 1];
  for (const run of runs) cuts.push(...circleCrossings(o, d, profile.center, run.a), ...circleCrossings(o, d, profile.center, run.b));
  cuts.push(...circleCrossings(o, d, lamp, rg));
  cuts.sort((p, q) => p - q);
  const pt = (t: number): Vec2 => ({ x: o.x + t * d.x, y: o.y + t * d.y });
  const rc = (t: number): number => Math.sqrt((o.x + t * d.x - profile.center.x) ** 2 + (o.y + t * d.y - profile.center.y) ** 2);
  const rl = (t: number): number => Math.sqrt((o.x + t * d.x - lamp.x) ** 2 + (o.y + t * d.y - lamp.y) ** 2);
  const lz = lamp.heightMm;
  let best = floor;
  for (let k = 0; k + 1 < cuts.length; k++) {
    const lo = cuts[k] ?? 0;
    const hi = cuts[k + 1] ?? 0;
    if (hi - lo < 1e-12) continue;
    const rm = rc((lo + hi) / 2);
    const run = runs.find((r) => rm >= r.a && rm <= r.b);
    const cone = (t: number): number => (run ? lz * (1 - rc(t) / run.b) : 0);
    const plane = (t: number): number => {
      const p = pt(t);
      return planeHeight(piece.plane, p.x, p.y);
    };
    const glassActive = rl((lo + hi) / 2) < rg;
    const glass = (t: number): number => (glassActive ? lz - Math.sqrt(Math.max(0, rg * rg - rl(t) ** 2)) : Number.POSITIVE_INFINITY);
    // Without a plane the peak is simply the point nearest the axis.
    const peak = piece.plane
      ? argmaxUnimodal((t) => Math.min(cone(t), plane(t)), lo, hi)
      : Math.min(hi, Math.max(lo, tFoot));
    const ts = [lo, hi, peak];
    if (glassActive) {
      ts.push(...convexRoots((t) => glass(t) - cone(t), lo, hi));
      if (piece.plane) ts.push(...convexRoots((t) => glass(t) - plane(t), lo, hi));
    }
    for (const t of ts) best = Math.max(best, Math.min(cone(t), plane(t), glass(t)));
  }
  return best;
}

/** Bin boundary angles crossed by the segment from `a` to `b`, as segment parameters. */
function binCrossings(profile: PolarProfile, a: Vec2, b: Vec2): number[] {
  const { bins, center: c } = profile;
  const w = (2 * Math.PI) / bins;
  let ta = Math.atan2(a.y - c.y, a.x - c.x);
  if (ta < 0) ta += 2 * Math.PI;
  let delta = Math.atan2(b.y - c.y, b.x - c.x) - ta;
  if (delta > Math.PI) delta -= 2 * Math.PI;
  if (delta < -Math.PI) delta += 2 * Math.PI;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const out: number[] = [];
  const lo = Math.min(ta, ta + delta);
  const hi = Math.max(ta, ta + delta);
  for (let j = Math.floor(lo / w) + 1; j * w < hi; j++) {
    const ux = Math.cos(j * w);
    const uy = Math.sin(j * w);
    // cross(u, a − c + t·d) = 0
    const den = ux * dy - uy * dx;
    if (Math.abs(den) < 1e-15) continue;
    const t = -(ux * (a.y - c.y) - uy * (a.x - c.x)) / den;
    if (t > 0 && t < 1) out.push(t);
  }
  return out.sort((p, q) => p - q);
}

/** Parameter intervals of the ray `c + s·u` (s ≥ 0) inside the ring. */
function rayInside(ring: Ring, c: Vec2, u: Vec2): [number, number][] {
  const ss: number[] = [];
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % ring.length];
    if (!p || !q) continue;
    const ex = q.x - p.x;
    const ey = q.y - p.y;
    const den = u.x * ey - u.y * ex;
    if (Math.abs(den) < 1e-15) continue;
    const s = ((p.x - c.x) * ey - (p.y - c.y) * ex) / den;
    const v = ((p.x - c.x) * u.y - (p.y - c.y) * u.x) / den;
    if (v >= 0 && v < 1 && s >= 0) ss.push(s);
  }
  ss.sort((p, q) => p - q);
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < ss.length; i += 2) out.push([ss[i] ?? 0, ss[i + 1] ?? 0]);
  return out;
}

/**
 * Tallest point of the piece's top, exact to the root finders' precision.
 *
 * Within one angular bin and one run the top is `max(h_min, min(cone,
 * plane, glass))` with the cone and glass radial, so its maximum over the
 * footprint lies on the cell boundary — the footprint's edges and the bin
 * rays through it — or, with a tilted plane, at a few interior points where
 * the plane balances the cone or the glass (on the ray along or against its
 * gradient, or where all three meet). Each boundary segment is maximised
 * exactly (`segmentMax`), the interior points are solved in closed form, and
 * a 1 mm lattice is kept as a cross-check. Sampling alone missed the
 * cone–glass ridge by 0.2 mm.
 */
export function pieceMaxHeight(scene: Scene, profile: PolarProfile, piece: Piece): number {
  let h = 0;
  // A coarse cross-check only: the exact boundary and interior searches
  // below find the peak, and a 0.5 mm lattice here was a third of the time
  // the mosaic's rule re-check took.
  for (const p of footprintSamples(piece, sampleScale(piece.footprint))) {
    h = Math.max(h, pieceTopHeight(scene, profile, piece, p.x, p.y));
  }
  const ring = piece.footprint;
  const c = profile.center;
  const w = (2 * Math.PI) / profile.bins;
  const bins = new Set<number>();
  const boundaries = new Set<number>();
  // Edges, split at every bin ray they cross.
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    if (!a || !b) continue;
    const d = { x: b.x - a.x, y: b.y - a.y };
    const ts = [0, ...binCrossings(profile, a, b), 1];
    for (let k = 0; k + 1 < ts.length; k++) {
      const t0 = ts[k] ?? 0;
      const t1 = ts[k + 1] ?? 0;
      const tm = (t0 + t1) / 2;
      const bin = binOfDirection(profile.bins, a.x + tm * d.x - c.x, a.y + tm * d.y - c.y);
      bins.add(bin);
      if (k > 0) boundaries.add(bin);
      const o = { x: a.x + t0 * d.x, y: a.y + t0 * d.y };
      h = segmentMax(scene, profile, piece, bin, o, { x: (t1 - t0) * d.x, y: (t1 - t0) * d.y }, h);
    }
  }
  // Bin rays inside the footprint, read from the bin on either side.
  for (const j of boundaries) {
    const u = { x: Math.cos(j * w), y: Math.sin(j * w) };
    for (const [s0, s1] of rayInside(ring, c, u)) {
      const o = { x: c.x + s0 * u.x, y: c.y + s0 * u.y };
      const d = { x: (s1 - s0) * u.x, y: (s1 - s0) * u.y };
      for (const bin of [j, (j - 1 + profile.bins) % profile.bins]) {
        h = segmentMax(scene, profile, piece, bin, o, d, h);
      }
    }
  }
  // Interior balance points of a tilted plane.
  const plane = piece.plane;
  const g = plane ? Math.hypot(plane.gx, plane.gy) : 0;
  if (plane && g > 0) {
    const lz = scene.lamp.heightMm;
    const rg = keepOutRadius(scene);
    const ux = plane.gx / g;
    const uy = plane.gy / g;
    const p0 = planeHeight(plane, c.x, c.y);
    const candidates: Vec2[] = [];
    // Cone = plane on the ray along the gradient (cone falls, plane rises).
    for (const run of profile.runs[binOfDirection(profile.bins, ux, uy)] ?? []) {
      const r = (lz - p0) / (lz / run.b + g);
      if (r >= run.a && r <= run.b) candidates.push({ x: c.x + r * ux, y: c.y + r * uy });
    }
    // Glass = plane on the ray against it (glass rises, plane falls).
    const gp = (r: number): number => lz - Math.sqrt(Math.max(0, rg * rg - r * r)) - (p0 - g * r);
    for (const r of convexRoots(gp, 0, rg)) candidates.push({ x: c.x - r * ux, y: c.y - r * uy });
    // Cone = glass = plane: the cone–glass ridge circle meets the plane.
    for (const bin of bins) {
      for (const run of profile.runs[bin] ?? []) {
        const rs = rg / Math.sqrt(1 + (lz * lz) / (run.b * run.b));
        if (rs < run.a || rs > run.b) continue;
        const q = (lz * (1 - rs / run.b) - p0) / (rs * g);
        if (Math.abs(q) > 1) continue;
        const psi = Math.atan2(uy, ux);
        for (const phi of [psi + Math.acos(q), psi - Math.acos(q)]) {
          const p = { x: c.x + rs * Math.cos(phi), y: c.y + rs * Math.sin(phi) };
          if (binOfDirection(profile.bins, p.x - c.x, p.y - c.y) === bin) candidates.push(p);
        }
      }
    }
    for (const p of candidates) {
      if (pointInRing(ring, p)) h = Math.max(h, pieceTopHeight(scene, profile, piece, p.x, p.y));
    }
  }
  return Math.max(piece.minHeightMm, h);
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
