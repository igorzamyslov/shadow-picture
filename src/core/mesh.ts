/**
 * Triangle meshes for the printable pieces.
 *
 * Every piece is a z-graph prism: a flat base on z = 0, vertical walls round
 * its footprint, and a top that follows the piece's height field (the light
 * cone, a tilted cap, the glass clearance). The mesher here builds that solid
 * for any simple footprint, convex or not, closed and outward-facing so it
 * slices without repair.
 */

import { pieceTopHeight } from './cone';
import { glassClearHeight } from './scene';
import { pointInRing, signedArea, toCounterClockwise } from './polygon';
import {
  type Piece,
  type PolarProfile,
  type Ring,
  type Scene,
  type Vec2,
  type Vec3,
} from './types';

export interface TriangleMesh {
  /** 9 floats per triangle (3 vertices × xyz). */
  readonly positions: Float32Array;
  /** 9 floats per triangle, normals replicated per vertex. */
  readonly normals: Float32Array;
}

export function triangleCount(mesh: TriangleMesh): number {
  return mesh.positions.length / 9;
}

/** Accumulates triangles, computing a flat normal for each. */
export class MeshBuilder {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];

  addTriangle(a: Vec3, b: Vec3, c: Vec3): void {
    const ux = b.x - a.x;
    const uy = b.y - a.y;
    const uz = b.z - a.z;
    const vx = c.x - a.x;
    const vy = c.y - a.y;
    const vz = c.z - a.z;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-12) {
      nx /= len;
      ny /= len;
      nz /= len;
    }
    this.positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    for (let i = 0; i < 3; i++) this.normals.push(nx, ny, nz);
  }

  /** Two triangles for a planar quad, wound `a → b → c → d`. */
  addQuad(a: Vec3, b: Vec3, c: Vec3, d: Vec3): void {
    this.addTriangle(a, b, c);
    this.addTriangle(a, c, d);
  }

  append(mesh: TriangleMesh): void {
    for (const v of mesh.positions) this.positions.push(v);
    for (const v of mesh.normals) this.normals.push(v);
  }

  build(): TriangleMesh {
    return {
      positions: Float32Array.from(this.positions),
      normals: Float32Array.from(this.normals),
    };
  }
}

export function mergeMeshes(meshes: readonly TriangleMesh[]): TriangleMesh {
  let positionCount = 0;
  for (const m of meshes) positionCount += m.positions.length;
  const positions = new Float32Array(positionCount);
  const normals = new Float32Array(positionCount);
  let offset = 0;
  for (const m of meshes) {
    positions.set(m.positions, offset);
    normals.set(m.normals, offset);
    offset += m.positions.length;
  }
  return { positions, normals };
}

/** Translate every vertex. Normals are unchanged. */
export function translateMesh(mesh: TriangleMesh, delta: Vec3): TriangleMesh {
  const positions = Float32Array.from(mesh.positions);
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] = (positions[i] ?? 0) + delta.x;
    positions[i + 1] = (positions[i + 1] ?? 0) + delta.y;
    positions[i + 2] = (positions[i + 2] ?? 0) + delta.z;
  }
  return { positions, normals: Float32Array.from(mesh.normals) };
}

/** Axis-aligned bounds of a mesh. */
export function meshBounds(mesh: TriangleMesh): { min: Vec3; max: Vec3 } {
  const min = { x: Infinity, y: Infinity, z: Infinity };
  const max = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (let i = 0; i < mesh.positions.length; i += 3) {
    const x = mesh.positions[i] ?? 0;
    const y = mesh.positions[i + 1] ?? 0;
    const z = mesh.positions[i + 2] ?? 0;
    if (x < min.x) min.x = x;
    if (y < min.y) min.y = y;
    if (z < min.z) min.z = z;
    if (x > max.x) max.x = x;
    if (y > max.y) max.y = y;
    if (z > max.z) max.z = z;
  }
  return { min, max };
}

/**
 * Undirected edges not shared by exactly two triangles. Zero for a closed
 * surface; holes, duplicated faces and T-junctions all show up here, which is
 * what makes a mesh unsliceable. Vertices are matched on their float32 values.
 */
export function meshOpenEdges(mesh: { readonly positions: Float32Array }): number {
  const p = mesh.positions;
  const ids = new Map<string, number>();
  const vertexId = (i: number): number => {
    const k = `${String(p[i])},${String(p[i + 1])},${String(p[i + 2])}`;
    let id = ids.get(k);
    if (id === undefined) {
      id = ids.size;
      ids.set(k, id);
    }
    return id;
  };
  const counts = new Map<number, number>();
  // Vertex ids stay far below 2^26, so a pair packs exactly into one double.
  const SHIFT = 2 ** 26;
  for (let t = 0; t < p.length; t += 9) {
    const a = vertexId(t);
    const b = vertexId(t + 3);
    const c = vertexId(t + 6);
    for (const [u, v] of [
      [a, b],
      [b, c],
      [c, a],
    ] as const) {
      const key = u < v ? u * SHIFT + v : v * SHIFT + u;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  let open = 0;
  for (const count of counts.values()) if (count !== 2) open++;
  return open;
}

/** Signed volume by the divergence theorem; positive when the normals face out. */
export function meshVolume(mesh: { readonly positions: Float32Array }): number {
  const p = mesh.positions;
  let total = 0;
  for (let t = 0; t < p.length; t += 9) {
    const ax = p[t] ?? 0;
    const ay = p[t + 1] ?? 0;
    const az = p[t + 2] ?? 0;
    const bx = p[t + 3] ?? 0;
    const by = p[t + 4] ?? 0;
    const bz = p[t + 5] ?? 0;
    const cx = p[t + 6] ?? 0;
    const cy = p[t + 7] ?? 0;
    const cz = p[t + 8] ?? 0;
    total += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
  }
  return total / 6;
}

// ---------------------------------------------------------------------------
// Height-field prism
// ---------------------------------------------------------------------------

/**
 * Default top sampling pitch for printing. The cone is nearly ruled (its
 * tangential curvature is ~h/r²), so linear facets 1 mm across sit within a
 * few µm of it; the error that remains is at the creases and at the angular
 * bin steps of the profile, both bounded by slope × pitch / 4.
 */
export const PRINT_PITCH_MM = 1;
/** How far a facet may ramp above a step of the cone between bins, mm. */
const STEP_SLACK_MM = 0.12;
/** Coarse pitch for on-screen previews: a tenth of the triangles. */
export const PREVIEW_PITCH_MM = 3;

export interface PrismOptions {
  /** Spacing of the sampling grid on the top, mm. */
  readonly pitchMm?: number;
  /**
   * A ceiling the facets must stay under, not only the vertices. A chord
   * across a convex ceiling (the glass keep-out) or across a step rises above
   * it between vertices, so vertices are lowered until every facet probe
   * (edge midpoints, a quarter-lattice) is under it.
   */
  readonly ceilingAt?: (x: number, y: number) => number;
  /**
   * Make cliffs of the top walls. See `RadialBreaks`. Ignored (horizontal
   * slabs are used) when the footprint has no cliff or wraps the axis.
   */
  readonly radial?: RadialBreaks;
}

/**
 * The top steps wherever it crosses a bin-boundary ray out of `center` (the
 * lamp axis) and the outline radius jumps. With this, the mesher finds those
 * rays across the footprint and cuts along them, so that the step is a near-
 * vertical wall instead of a ramp lowered under the low side.
 */
export interface RadialBreaks {
  readonly center: Vec2;
  /** Angular bins about `center`; boundaries are at multiples of 2π / bins. */
  readonly bins: number;
  /** A jump of the top across a boundary beyond this is a cliff, mm. Default `STEP_SLACK_MM`. */
  readonly cliffMm?: number;
}

/**
 * Break points closer than this on a line merge, mm. Far below print
 * resolution, and well above float32 spacing at board scale, so vertices that
 * are distinct here stay distinct in the STL.
 */
const SNAP_MM = 1e-3;
/** Footprint vertices snap to multiples of this (2⁻¹⁰ mm) for the same reason. */
const GRID_QUANTUM = 1 / 1024;

interface Edge {
  readonly a: Vec2;
  readonly b: Vec2;
  /** Index into the ring's edge list, for per-edge caches. */
  readonly i: number;
  /**
   * Line parameter (y, or ray angle) and coordinate along that line (x, or
   * radius) of each end, kept so a crossing at an end is exact.
   */
  readonly sa: number;
  readonly sb: number;
  readonly ta: number;
  readonly tb: number;
}

/** A top vertex (mutable z, for the ceiling pass) and the base vertex under it. */
interface Post {
  readonly top: { x: number; y: number; z: number };
  readonly base: Vec3;
}

/** Drop repeated vertices (including a repeated closing vertex). */
function cleanRing(ring: Ring): Vec2[] {
  const out: Vec2[] = [];
  for (const raw of toCounterClockwise(ring)) {
    const p = {
      x: Math.round(raw.x / GRID_QUANTUM) * GRID_QUANTUM,
      y: Math.round(raw.y / GRID_QUANTUM) * GRID_QUANTUM,
    };
    const last = out[out.length - 1];
    if (last && Math.hypot(p.x - last.x, p.y - last.y) < 1e-9) continue;
    out.push(p);
  }
  const first = out[0];
  const last = out[out.length - 1];
  if (out.length > 1 && first && last && Math.hypot(first.x - last.x, first.y - last.y) < 1e-9)
    out.pop();
  return out;
}

/** Sorted, deduplicated copy (values closer than `tol` merge). */
function uniqueSorted(values: number[], tol: number): number[] {
  values.sort((a, b) => a - b);
  const out: number[] = [];
  for (const v of values) {
    const last = out[out.length - 1];
    if (last === undefined || v - last > tol) out.push(v);
  }
  return out;
}

/** Index of the value in sorted `xs` nearest to `x`. */
function nearestIndex(xs: readonly number[], x: number): number {
  let lo = 0;
  let hi = xs.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((xs[mid] ?? 0) < x) lo = mid;
    else hi = mid;
  }
  return Math.abs((xs[lo] ?? Infinity) - x) <= Math.abs((xs[hi] ?? Infinity) - x) ? lo : hi;
}

interface Trapezoid {
  /** Index of the line at its bottom; its top is line `line + 1`. */
  readonly line: number;
  readonly left: Edge;
  readonly right: Edge;
}

/**
 * Twice the signed area of `(p, v, n)` in plan, and whether it is too thin to
 * be a triangle (collinear up to rounding of the interpolated side points).
 */
function earArea(p: Vec2, v: Vec2, n: Vec2): number {
  const c = (v.x - p.x) * (n.y - p.y) - (v.y - p.y) * (n.x - p.x);
  const scale = Math.hypot(v.x - p.x, v.y - p.y) * Math.hypot(n.x - p.x, n.y - p.y);
  return c > 1e-9 * scale ? c : 0;
}

/**
 * Triangulate a convex polygon (counter-clockwise, possibly with collinear
 * runs) by clipping, each time, the non-degenerate ear with the shortest
 * diagonal that does not run along a collinear run. Between two rows a pitch apart this zips the rows; along a long,
 * nearly horizontal side it pairs each side point with the nearest row points,
 * so no triangle grows longer than the spacing of the points around it.
 */
function triangulateConvex(poly: Post[], emit: (a: Post, b: Post, c: Post) => void): void {
  const ring = [...poly];
  while (ring.length > 3) {
    let best = -1;
    let bestLen = Infinity;
    for (let k = 0; k < ring.length; k++) {
      const p = ring[(k - 1 + ring.length) % ring.length];
      const v = ring[k];
      const n = ring[(k + 1) % ring.length];
      if (!p || !v || !n || earArea(p.top, v.top, n.top) === 0) continue;
      // If the rest of the ring runs straight from n back to p, the diagonal
      // p–n would pass over its vertices and leave a T-junction.
      const nn = ring[(k + 2) % ring.length];
      if (ring.length > 3 && nn && earArea(n.top, nn.top, p.top) === 0) continue;
      const len = Math.hypot(n.top.x - p.top.x, n.top.y - p.top.y);
      if (len < bestLen) {
        bestLen = len;
        best = k;
      }
    }
    // Every remaining vertex is collinear: nothing left with area.
    if (best < 0) return;
    const p = ring[(best - 1 + ring.length) % ring.length];
    const v = ring[best];
    const n = ring[(best + 1) % ring.length];
    if (p && v && n) emit(p, v, n);
    ring.splice(best, 1);
  }
  const [a, b, c] = ring;
  if (a && b && c && earArea(a.top, b.top, c.top) > 0) emit(a, b, c);
}

/** Where a line meets an edge, and how to place and lift a point on a line. */
interface Frame {
  /** Line parameters, ascending: y for horizontal lines, angle for rays. */
  readonly lines: readonly number[];
  readonly pointAt: (s: number, t: number) => Vec2;
  /** Coordinate along line `s` where an edge not ending on it crosses it. */
  readonly cross: (e: Edge, s: number) => number;
  /**
   * Ring vertices that were moved or computed off-axis, by line index then t.
   * A post there must be the vertex itself, not a recomputation of it.
   */
  readonly exact: ReadonlyMap<number, ReadonlyMap<number, Vec2>>;
  /**
   * Lines whose posts may be spaced `COARSE_FACTOR` pitches apart: the thin
   * ones flanking a cliff, whose top is ruled (linear along the ray) anyway.
   */
  readonly coarse: ReadonlySet<number>;
  /** Top of a post at `(s, t)`, i.e. at `p`. */
  readonly height: (s: number, t: number, p: Vec2) => number;
}

/** Coordinate along line `s` where `e` meets it; exact at the edge's own ends. */
function edgeT(frame: Frame, e: Edge, s: number): number {
  if (s === e.sa) return e.ta;
  if (s === e.sb) return e.tb;
  return frame.cross(e, s);
}

/** Frame of horizontal lines: parameter y, coordinate x. */
function horizontalFrame(
  heightAt: (x: number, y: number) => number,
  lines: readonly number[],
): Frame {
  return {
    lines,
    pointAt: (s, t) => ({ x: t, y: s }),
    cross: (e, s) => e.a.x + ((e.b.x - e.a.x) * (s - e.a.y)) / (e.b.y - e.a.y),
    exact: new Map(),
    coarse: new Set(),
    height: (_s, _t, p) => heightAt(p.x, p.y),
  };
}

/** Bin-boundary angle offset used to read the top just beside a ray, rad. */
const RAY_PROBE_RAD = 1e-7;
/** The lamp axis must be at least this far from the footprint to use rays, mm. */
const MIN_POLAR_RADIUS_MM = 5;
/** Largest angular span of a footprint about the axis that rays can parameterise, rad. */
const MAX_POLAR_SPAN_RAD = 2.8;
/** Arc spacing no two rays may have where the footprint is nearest the axis, mm. */
const RAY_SNAP_ARC_MM = 5e-4;
/** Arc between a cliff ray and the lines flanking it, at the nearest point, mm. */
const CLIFF_FLANK_ARC_MM = 2e-3;
/** Post spacing along the thin lines at a cliff, in pitches. */
const COARSE_FACTOR = 4;

function wrapPi(a: number): number {
  const t = (a + Math.PI) % (2 * Math.PI);
  return (t < 0 ? t + 2 * Math.PI : t) - Math.PI;
}

function distToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const u = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
  return Math.hypot(a.x + u * dx - p.x, a.y + u * dy - p.y);
}

/**
 * Frame of rays out of `center`, with the cliffs of the top turned into walls.
 *
 * The top of a piece steps at every bin boundary ray where the outline radius
 * jumps. A mesh whose facets cross such a ray ramps over the step and has to
 * be lowered under it, shaving a pitch off the high side. Here the slab lines
 * are rays instead, and each cliff ray gets three: the ray itself, with posts
 * at the lower of its two sides, and one a hair to either side, each inside
 * its own bin. The only facets crossing the cliff are then ~mm-thin ramps
 * from the low post up to the true top of the high side: a wall.
 *
 * Returns nothing — the caller falls back to horizontal slabs — when the
 * footprint has no cliff, wraps the axis, or is too close to it.
 */
function planRays(
  pts: readonly Vec2[],
  radial: RadialBreaks,
  pitch: number,
  heightAt: (x: number, y: number) => number,
): { frame: Frame; edges: Edge[] } | undefined {
  const { center: c, bins } = radial;
  const cliffMm = radial.cliffMm ?? STEP_SLACK_MM;
  const n = pts.length;
  if (pointInRing(pts, c)) return undefined;
  let rMin = Infinity;
  let rMax = 0;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    if (!a || !b) return undefined;
    rMin = Math.min(rMin, distToSegment(c, a, b));
    rMax = Math.max(rMax, Math.hypot(a.x - c.x, a.y - c.y));
    mx += a.x / n;
    my += a.y / n;
  }
  if (rMin < MIN_POLAR_RADIUS_MM) return undefined;

  // Angles relative to the footprint's own direction, so its span is contiguous.
  const phi = Math.atan2(my - c.y, mx - c.x);
  const rel = pts.map((p) => wrapPi(Math.atan2(p.y - c.y, p.x - c.x) - phi));
  const radius = pts.map((p) => Math.hypot(p.x - c.x, p.y - c.y));
  const sLo = Math.min(...rel);
  const sHi = Math.max(...rel);
  if (sHi - sLo > MAX_POLAR_SPAN_RAD) return undefined;
  const pointAt = (s: number, t: number): Vec2 => ({
    x: c.x + t * Math.cos(phi + s),
    y: c.y + t * Math.sin(phi + s),
  });

  // Cliff rays: bin boundaries across the footprint where its top jumps.
  const binW = (2 * Math.PI) / bins;
  const crossRing = (s: number): number[] => {
    const ux = Math.cos(phi + s);
    const uy = Math.sin(phi + s);
    const ts: number[] = [];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      if ((rel[i] ?? 0) < s === (rel[j] ?? 0) < s) continue;
      const a = pts[i];
      const b = pts[j];
      if (!a || !b) continue;
      const fa = (a.x - c.x) * uy - (a.y - c.y) * ux;
      const fb = (b.x - c.x) * uy - (b.y - c.y) * ux;
      const w = fa / (fa - fb);
      ts.push((a.x - c.x + w * (b.x - a.x)) * ux + (a.y - c.y + w * (b.y - a.y)) * uy);
    }
    return ts.sort((p, q) => p - q);
  };
  const beside = (s: number, t: number, side: number): number => {
    const q = pointAt(s + side * RAY_PROBE_RAD, t);
    return heightAt(q.x, q.y);
  };
  const cliffs: number[] = [];
  const step = Math.min(pitch, 1);
  for (let j = Math.ceil((phi + sLo) / binW); j * binW <= phi + sHi; j++) {
    const s = j * binW - phi;
    const ts = crossRing(s);
    let steep = false;
    for (let k = 0; k + 1 < ts.length && !steep; k += 2) {
      const t0 = ts[k] ?? 0;
      const t1 = ts[k + 1] ?? 0;
      const m = Math.max(1, Math.ceil((t1 - t0) / step));
      for (let q = 0; q <= m && !steep; q++) {
        const t = t0 + ((t1 - t0) * q) / m;
        steep = Math.abs(beside(s, t, 1) - beside(s, t, -1)) > cliffMm;
      }
    }
    if (steep) cliffs.push(s);
  }
  if (cliffs.length === 0) return undefined;

  // Lines: cliff rays and their flanks, ring vertices, then a regular grid.
  // Angles within `tol` merge; a vertex moved onto a line stays at its radius.
  const tol = RAY_SNAP_ARC_MM / rMin;
  const flank = Math.min(CLIFF_FLANK_ARC_MM / rMin, binW / 4);
  const fixed = uniqueSorted(
    cliffs.flatMap((s) => [s - flank, s, s + flank]),
    0,
  );
  const side: number[] = rel.map((a) => a);
  const free: number[] = [];
  rel.forEach((a, i) => {
    const near = fixed[nearestIndex(fixed, a)];
    if (near !== undefined && Math.abs(near - a) <= tol) side[i] = near;
    else free.push(a);
  });
  free.sort((p, q) => p - q);
  const owned: number[] = [];
  const own = new Map<number, number>();
  for (const a of free) {
    const last = owned[owned.length - 1];
    if (last !== undefined && a - last <= tol) own.set(a, last);
    else {
      owned.push(a);
      own.set(a, a);
    }
  }
  rel.forEach((a, i) => {
    const o = own.get(a);
    if (o !== undefined && side[i] === a) side[i] = o;
  });
  const sMin = Math.min(...side);
  const sMax = Math.max(...side);
  const base = uniqueSorted([...fixed, ...owned], 0).filter((s) => s >= sMin && s <= sMax);
  const dTheta = pitch / rMax;
  const all = [...base];
  for (let k = Math.ceil(sMin / dTheta); k * dTheta < sMax; k++) {
    const s = k * dTheta;
    const near = base[nearestIndex(base, s)] ?? Infinity;
    if (Math.abs(near - s) > 0.25 * dTheta) all.push(s);
  }
  const lines = uniqueSorted(all, 0);
  const lineOf = new Map<number, number>();
  lines.forEach((s, L) => lineOf.set(s, L));

  // Ring on the lines. Vertices that moved are recomputed; the rest are kept.
  const exact = new Map<number, Map<number, Vec2>>();
  const ring: { s: number; t: number; p: Vec2 }[] = [];
  pts.forEach((p, i) => {
    const s = side[i] ?? 0;
    const t = radius[i] ?? 0;
    const q = s === rel[i] ? p : pointAt(s, t);
    const prev = ring[ring.length - 1];
    if (prev?.s === s && Math.abs(prev.t - t) < 1e-9) return;
    ring.push({ s, t, p: q });
    const L = lineOf.get(s);
    if (L === undefined) return;
    const row = exact.get(L) ?? new Map<number, Vec2>();
    row.set(t, q);
    exact.set(L, row);
  });
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first?.s === last?.s && Math.abs((first?.t ?? 0) - (last?.t ?? 1)) < 1e-9) ring.pop();
  if (ring.length < 3) return undefined;
  const edges: Edge[] = [];
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length];
    if (b) edges.push({ a: a.p, b: b.p, i, sa: a.s, sb: b.s, ta: a.t, tb: b.t });
  });

  const cliffLines = new Set(cliffs.filter((s) => lineOf.has(s)));
  const frame: Frame = {
    lines,
    pointAt,
    cross: (e, s) => {
      const ux = Math.cos(phi + s);
      const uy = Math.sin(phi + s);
      const fa = (e.a.x - c.x) * uy - (e.a.y - c.y) * ux;
      const fb = (e.b.x - c.x) * uy - (e.b.y - c.y) * ux;
      const w = fa / (fa - fb);
      return (e.a.x - c.x + w * (e.b.x - e.a.x)) * ux + (e.a.y - c.y + w * (e.b.y - e.a.y)) * uy;
    },
    exact,
    coarse: new Set([...cliffLines].flatMap((s) => [s - flank, s, s + flank])),
    // On the cliff itself the top is ambiguous; take the lower side so the
    // vertical wall stands on it.
    height: (s, t, p) =>
      cliffLines.has(s) ? Math.min(beside(s, t, -1), beside(s, t, 1)) : heightAt(p.x, p.y),
  };
  return { frame, edges };
}

/**
 * Closed solid over a simple footprint: base on z = 0, vertical walls, top at
 * `heightAt(x, y)` (which must be > 0 on the footprint, boundary included).
 *
 * The footprint is cut into slabs by parallel lines — horizontal at every
 * vertex y and at a regular pitch, or rays from `options.radial.center` when
 * the top has cliffs there — and within a slab the polygon is a set of
 * trapezoids (found by even-odd crossings), so this works for non-convex
 * rings. Each line carries one shared, sorted set of break points — every
 * trapezoid corner on it plus a global grid along it — and both slabs touching
 * the line use exactly those points, so there are no T-junctions. A
 * trapezoid's slanted sides are split every ≤ pitch too (a nearly horizontal
 * edge crosses a slab over tens of mm, and a single chord there would cut
 * across the top), with the same points shared by the wall on that edge. The
 * base mirrors the top's triangulation at z = 0, which makes the solid
 * watertight by construction.
 */
export function heightfieldPrism(
  ring: Ring,
  heightAt: (x: number, y: number) => number,
  options: PrismOptions = {},
): TriangleMesh {
  const pitch = Math.max(0.05, options.pitchMm ?? PRINT_PITCH_MM);
  const pts = cleanRing(ring);
  if (pts.length < 3 || Math.abs(signedArea(pts)) < 1e-9) return new MeshBuilder().build();
  const cut =
    (options.radial ? planRays(pts, options.radial, pitch, heightAt) : undefined) ??
    planSlabs([pts], pitch, heightAt);
  const slabs = cutSlabs(cut.frame, cut.edges);
  const lattice = new PostLattice(cut.frame, slabs, pitch, heightAt);
  const top = topFacets(slabs.trapezoids, lattice);
  const walls = wallQuads(cut.edges, lattice);
  if (options.ceilingAt) lowerUnderCeiling(top, options.ceilingAt);
  return closeSolid(top, walls);
}

/** Horizontal lines at every vertex y, plus grid lines not hugging a vertex y (slivers). */
function planSlabs(
  rings: readonly (readonly Vec2[])[],
  pitch: number,
  heightAt: (x: number, y: number) => number,
): { frame: Frame; edges: Edge[] } {
  const edges: Edge[] = [];
  for (const pts of rings)
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      if (a && b) edges.push({ a, b, i: edges.length, sa: a.y, sb: b.y, ta: a.x, tb: b.x });
    }
  const vertexYs = uniqueSorted(
    rings.flatMap((pts) => pts.map((p) => p.y)),
    0,
  );
  const minY = vertexYs[0] ?? 0;
  const maxY = vertexYs[vertexYs.length - 1] ?? 0;
  const lineYs = [...vertexYs];
  for (let k = Math.ceil(minY / pitch); k * pitch < maxY; k++) {
    const y = k * pitch;
    const near = vertexYs[nearestIndex(vertexYs, y)] ?? Infinity;
    if (Math.abs(near - y) > 0.25 * pitch) lineYs.push(y);
  }
  return { frame: horizontalFrame(heightAt, uniqueSorted(lineYs, 0)), edges };
}

/** The footprint between its lines. */
interface Slabs {
  readonly trapezoids: readonly Trapezoid[];
  /** By line, the coordinates of the trapezoid corners it must carry. */
  readonly corners: readonly number[][];
  /** By line, the stretches of it inside the footprint. */
  readonly intervals: readonly (readonly [number, number])[][];
}

/** Trapezoids per slab, found by even-odd crossings half way up it. */
function cutSlabs(frame: Frame, edges: readonly Edge[]): Slabs {
  const { lines } = frame;
  const trapezoids: Trapezoid[] = [];
  const corners: number[][] = lines.map(() => []);
  const intervals: [number, number][][] = lines.map(() => []);
  for (let s = 0; s + 1 < lines.length; s++) {
    const s0 = lines[s] ?? 0;
    const s1 = lines[s + 1] ?? 0;
    const sm = (s0 + s1) / 2;
    const hits: { t: number; e: Edge }[] = [];
    for (const e of edges) {
      if (e.sa < sm !== e.sb < sm) hits.push({ t: edgeT(frame, e, sm), e });
    }
    hits.sort((p, q) => p.t - q.t);
    for (let h = 0; h + 1 < hits.length; h += 2) {
      const l = hits[h];
      const r = hits[h + 1];
      if (!l || !r) continue;
      trapezoids.push({ line: s, left: l.e, right: r.e });
      const tl0 = edgeT(frame, l.e, s0);
      const tr0 = edgeT(frame, r.e, s0);
      const tl1 = edgeT(frame, l.e, s1);
      const tr1 = edgeT(frame, r.e, s1);
      corners[s]?.push(tl0, tr0);
      corners[s + 1]?.push(tl1, tr1);
      intervals[s]?.push([tl0, tr0]);
      intervals[s + 1]?.push([tl1, tr1]);
    }
  }
  return { trapezoids, corners, intervals };
}

/**
 * Every vertex of the solid: the posts at each line's break points, and those
 * along the slanted sides between lines. Facets and walls both take them from
 * here, which is what keeps the surface closed.
 */
class PostLattice {
  private readonly lines: readonly number[];
  private readonly lineOf = new Map<number, number>();
  /** Break points per line, and their posts. */
  private readonly breaks: number[][] = [];
  private readonly rows: Post[][] = [];
  private readonly sides = new Map<number, Post[]>();

  constructor(
    private readonly frame: Frame,
    slabs: Slabs,
    private readonly pitch: number,
    private readonly heightAt: (x: number, y: number) => number,
  ) {
    this.lines = frame.lines;
    this.lines.forEach((s, L) => {
      this.lineOf.set(s, L);
      const cs = uniqueSorted(slabs.corners[L] ?? [], SNAP_MM);
      const ts = [...cs];
      const gap = frame.coarse.has(s) ? COARSE_FACTOR * pitch : pitch;
      for (const [tl, tr] of slabs.intervals[L] ?? []) {
        for (let k = Math.ceil(tl / gap); k * gap <= tr; k++) {
          const t = k * gap;
          const near = cs[nearestIndex(cs, t)] ?? Infinity;
          if (Math.abs(near - t) > 0.25 * gap) ts.push(t);
        }
      }
      const row = uniqueSorted(ts, SNAP_MM);
      this.breaks.push(row);
      this.rows.push(
        row.map((t) => {
          const p = this.locate(L, t);
          return makePost(p, frame.height(s, t, p));
        }),
      );
    });
  }

  /** Index of the line an edge's end lies on. */
  lineAt(s: number): number {
    return this.lineOf.get(s) ?? 0;
  }

  private locate(L: number, t: number): Vec2 {
    return this.frame.exact.get(L)?.get(t) ?? this.frame.pointAt(this.lines[L] ?? 0, t);
  }

  private at(L: number, i: number): Post {
    return this.rows[L]?.[i] ?? makePost({ x: 0, y: 0 }, 0);
  }

  /** The posts of line `L` from `t0` to `t1`, both included. */
  between(L: number, t0: number, t1: number): Post[] {
    const ts = this.breaks[L] ?? [];
    const last = nearestIndex(ts, t1);
    const out: Post[] = [];
    for (let i = nearestIndex(ts, t0); i <= last; i++) out.push(this.at(L, i));
    return out;
  }

  /** The posts of line `L` from edge `left` to edge `right`. */
  across(L: number, left: Edge, right: Edge): Post[] {
    const s = this.lines[L] ?? 0;
    return this.between(L, edgeT(this.frame, left, s), edgeT(this.frame, right, s));
  }

  /** The post where edge `e` meets line `L`. */
  on(e: Edge, L: number): Post {
    return this.at(L, nearestIndex(this.breaks[L] ?? [], edgeT(this.frame, e, this.lines[L] ?? 0)));
  }

  /**
   * Posts strictly inside edge `e`'s span of slab `s`, bottom to top, ≤ pitch
   * apart. Shared by the trapezoid beside the edge and the wall on it.
   */
  along(e: Edge, s: number): Post[] {
    const key = e.i * this.lines.length + s;
    const hit = this.sides.get(key);
    if (hit) return hit;
    const p0 = this.locate(s, edgeT(this.frame, e, this.lines[s] ?? 0));
    const p1 = this.locate(s + 1, edgeT(this.frame, e, this.lines[s + 1] ?? 0));
    const m = Math.ceil(Math.hypot(p1.x - p0.x, p1.y - p0.y) / this.pitch - 1e-9);
    const out: Post[] = [];
    for (let k = 1; k < m; k++) {
      const x = p0.x + ((p1.x - p0.x) * k) / m;
      const y = p0.y + ((p1.y - p0.y) * k) / m;
      out.push(makePost({ x, y }, this.heightAt(x, y)));
    }
    this.sides.set(key, out);
    return out;
  }
}

function makePost(p: Vec2, z: number): Post {
  return { top: { x: p.x, y: p.y, z }, base: { x: p.x, y: p.y, z: 0 } };
}

/** The top: each trapezoid as a convex polygon, counter-clockwise, in triangles. */
function topFacets(trapezoids: readonly Trapezoid[], lattice: PostLattice): [Post, Post, Post][] {
  const out: [Post, Post, Post][] = [];
  for (const { line, left, right } of trapezoids) {
    const poly: Post[] = [
      ...lattice.across(line, left, right),
      ...lattice.along(right, line),
      ...lattice.across(line + 1, left, right).reverse(),
      ...[...lattice.along(left, line)].reverse(),
    ];
    const dedup = poly.filter((p, k) => p !== poly[(k + 1) % poly.length]);
    triangulateConvex(dedup, (a, b, c) => out.push([a, b, c]));
  }
  return out;
}

/** The walls: one quad per pair of consecutive boundary posts along each edge. */
function wallQuads(edges: readonly Edge[], lattice: PostLattice): [Post, Post][] {
  const out: [Post, Post][] = [];
  for (const e of edges) {
    let chain: Post[] = [];
    const La = lattice.lineAt(e.sa);
    if (e.sa === e.sb) {
      chain = lattice.between(La, Math.min(e.ta, e.tb), Math.max(e.ta, e.tb));
      if (e.ta > e.tb) chain.reverse();
    } else {
      const Lb = lattice.lineAt(e.sb);
      const step = Lb > La ? 1 : -1;
      for (let L = La; L !== Lb + step; L += step) {
        chain.push(lattice.on(e, L));
        if (L === Lb) break;
        const side = lattice.along(e, Math.min(L, L + step));
        chain.push(...(step > 0 ? side : [...side].reverse()));
      }
    }
    for (let k = 0; k + 1 < chain.length; k++) {
      const u = chain[k];
      const v = chain[k + 1];
      if (u && v && u !== v) out.push([u, v]);
    }
  }
  return out;
}

/** Top, walls, and the base as the top's mirror image at z = 0. */
function closeSolid(
  top: readonly [Post, Post, Post][],
  walls: readonly [Post, Post][],
): TriangleMesh {
  const builder = new MeshBuilder();
  for (const [a, b, c] of top) {
    // Top faces +z (counter-clockwise from above); the base mirrors it facing −z.
    builder.addTriangle(a.top, b.top, c.top);
    builder.addTriangle(a.base, c.base, b.base);
  }
  for (const [u, v] of walls) {
    builder.addTriangle(u.base, v.base, v.top);
    builder.addTriangle(u.base, v.top, u.top);
  }
  return builder.build();
}

/**
 * Barycentric points of a facet checked against the ceiling: the centroid and
 * a quarter-lattice (edge midpoints included). A step of the cone crosses a
 * facet along a straight bin ray, so a lattice this fine catches the facet
 * part on the low side of it.
 */
const CEILING_PROBES: readonly (readonly [number, number, number])[] = (() => {
  const out: [number, number, number][] = [[1 / 3, 1 / 3, 1 / 3]];
  for (let i = 0; i <= 4; i++) {
    for (let j = 0; i + j <= 4; j++) {
      if (i === 4 || j === 4 || i + j === 0) continue;
      out.push([i / 4, j / 4, (4 - i - j) / 4]);
    }
  }
  return out;
})();

/**
 * Lower top vertices until no facet probe is above `ceilingAt`. For a probe
 * with excess e, only the corners standing above the probe's ceiling c move,
 * each by the same fraction of its height over c — enough to remove e, never
 * below c — so a facet bridging a step is chamfered on its high side instead
 * of dragging the low side down. Lowering never raises a neighbour.
 */
function lowerUnderCeiling(
  tris: readonly [Post, Post, Post][],
  ceilingAt: (x: number, y: number) => number,
): void {
  const MARGIN = 1e-5;
  const ceil = new Float64Array(tris.length * CEILING_PROBES.length);
  tris.forEach(([a, b, c], t) => {
    CEILING_PROBES.forEach(([wa, wb, wc], k) => {
      ceil[t * CEILING_PROBES.length + k] = ceilingAt(
        wa * a.top.x + wb * b.top.x + wc * c.top.x,
        wa * a.top.y + wb * b.top.y + wc * c.top.y,
      );
    });
  });
  for (let pass = 0; pass < 100; pass++) {
    let moved = false;
    for (let t = 0; t < tris.length; t++) {
      const tri = tris[t];
      if (!tri) continue;
      for (let k = 0; k < CEILING_PROBES.length; k++) {
        const w = CEILING_PROBES[k] ?? [0, 0, 0];
        const c = ceil[t * CEILING_PROBES.length + k] ?? Infinity;
        let z = 0;
        let above = 0;
        for (let v = 0; v < 3; v++) {
          const zv = tri[v]?.top.z ?? 0;
          const wv = w[v] ?? 0;
          z += wv * zv;
          if (zv > c) above += wv * (zv - c);
        }
        const excess = z - c;
        if (excess <= 0 || above <= 0) continue;
        const lambda = Math.min(1, (excess + MARGIN) / above);
        for (const p of tri) if (p.top.z > c) p.top.z -= lambda * (p.top.z - c);
        moved = true;
      }
    }
    if (!moved) return;
  }
}

/** Flat-topped prism: a heightfield prism with a constant top. */
export function prismMesh(ring: Ring, height: number, options: PrismOptions = {}): TriangleMesh {
  // A flat top needs no interior samples; a pitch beyond the ring skips them.
  return heightfieldPrism(ring, () => height, { pitchMm: options.pitchMm ?? 1e6 });
}

/**
 * A flat plate from `z0` up to `z1` with any outline: the outer boundaries
 * counter-clockwise, its holes clockwise, none touching another.
 */
export function regionMesh(rings: readonly Ring[], z0: number, z1: number): TriangleMesh {
  const height = (): number => 1;
  const snapped = rings.map((ring) => {
    const pts = cleanRing(ring);
    return signedArea(ring) < 0 ? pts.reverse() : pts;
  });
  const cut = planSlabs(snapped, 1e6, height);
  const slabs = cutSlabs(cut.frame, cut.edges);
  const lattice = new PostLattice(cut.frame, slabs, 1e6, height);
  const flat = closeSolid(topFacets(slabs.trapezoids, lattice), wallQuads(cut.edges, lattice));
  const positions = Float32Array.from(flat.positions);
  for (let i = 2; i < positions.length; i += 3) positions[i] = positions[i] === 0 ? z0 : z1;
  return { positions, normals: flat.normals };
}

/**
 * The printable solid of a piece in world coordinates: its footprint extruded
 * up to `max(h_min, min(cone, plane, glassClear))`.
 */
export function pieceMesh(
  scene: Scene,
  profile: PolarProfile,
  piece: Piece,
  options: PrismOptions = {},
): TriangleMesh {
  const top = (x: number, y: number): number => pieceTopHeight(scene, profile, piece, x, y);
  const { x: lx, y: ly } = scene.lamp;
  // The top steps at every angular bin. A facet ramps across a step and
  // stands above its low side: harmless for the few-hundredths steps of a
  // smooth outline (chasing them would erode every vertex), not for a cliff
  // of several mm, which would cast a spike. The glass keep-out is hard.
  const ceilingAt = (x: number, y: number): number =>
    Math.min(top(x, y) + STEP_SLACK_MM, glassClearHeight(scene, Math.hypot(x - lx, y - ly)));
  return heightfieldPrism(piece.footprint, top, {
    ...options,
    ceilingAt,
    radial: { center: profile.center, bins: profile.bins },
  });
}
