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
import { centroid, signedArea, toCounterClockwise } from './polygon';
import { type Piece, type PolarProfile, type Ring, type Scene, type Vec2, type Vec3 } from './types';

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

/**
 * Ear-clipping triangulation of a simple polygon.
 *
 * Returns index triples into `ring`. Kept for flat caps in the viewer; the
 * printable pieces use `heightfieldPrism`, which needs interior vertices.
 */
export function triangulate(ring: Ring): [number, number, number][] {
  const n = ring.length;
  if (n < 3) return [];
  const ccw = signedArea(ring) > 0;
  const indices: number[] = [];
  for (let i = 0; i < n; i++) indices.push(ccw ? i : n - 1 - i);

  const at = (i: number): Vec2 => ring[i] ?? { x: 0, y: 0 };
  const cross = (o: Vec2, a: Vec2, b: Vec2): number =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const inTriangle = (p: Vec2, a: Vec2, b: Vec2, c: Vec2): boolean => {
    const d1 = cross(a, b, p);
    const d2 = cross(b, c, p);
    const d3 = cross(c, a, p);
    const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
    const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
    return !(hasNeg && hasPos);
  };

  const out: [number, number, number][] = [];
  let guard = indices.length * indices.length;
  while (indices.length > 3 && guard-- > 0) {
    let clipped = false;
    for (let i = 0; i < indices.length; i++) {
      const ia = indices[(i - 1 + indices.length) % indices.length];
      const ib = indices[i];
      const ic = indices[(i + 1) % indices.length];
      if (ia === undefined || ib === undefined || ic === undefined) continue;
      const a = at(ia);
      const b = at(ib);
      const c = at(ic);
      if (cross(a, b, c) <= 0) continue; // reflex or collinear
      let contains = false;
      for (const other of indices) {
        if (other === ia || other === ib || other === ic) continue;
        if (inTriangle(at(other), a, b, c)) {
          contains = true;
          break;
        }
      }
      if (contains) continue;
      out.push([ia, ib, ic]);
      indices.splice(i, 1);
      clipped = true;
      break;
    }
    // Degenerate ring: stop rather than spin.
    if (!clipped) break;
  }
  const i0 = indices[0];
  const i1 = indices[1];
  const i2 = indices[2];
  if (indices.length === 3 && i0 !== undefined && i1 !== undefined && i2 !== undefined) {
    out.push([i0, i1, i2]);
  }
  return out;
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
/** Coarse pitch for on-screen previews: a tenth of the triangles. */
export const PREVIEW_PITCH_MM = 3;

export interface PrismOptions {
  /** Spacing of the sampling grid on the top, mm. */
  readonly pitchMm?: number;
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
}

/** x of a non-horizontal edge at height y; exact at its endpoints. */
function edgeX(e: Edge, y: number): number {
  if (y === e.a.y) return e.a.x;
  if (y === e.b.y) return e.b.x;
  return e.a.x + ((e.b.x - e.a.x) * (y - e.a.y)) / (e.b.y - e.a.y);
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
  if (out.length > 1 && first && last && Math.hypot(first.x - last.x, first.y - last.y) < 1e-9) out.pop();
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
 * Closed solid over a simple footprint: base on z = 0, vertical walls, top at
 * `heightAt(x, y)` (which must be > 0 on the footprint, boundary included).
 *
 * The footprint is cut into horizontal slabs at every vertex y and at a
 * regular y pitch; within a slab the polygon is a set of trapezoids (found by
 * even-odd crossings), so this works for non-convex rings. Each horizontal
 * line carries one shared, sorted set of break points — every trapezoid corner
 * on it plus a global x grid — and both slabs touching the line use exactly
 * those points, so there are no T-junctions. The walls are built from the same
 * boundary vertices and the base mirrors the top's triangulation at z = 0,
 * which makes the solid watertight by construction.
 */
export function heightfieldPrism(
  ring: Ring,
  heightAt: (x: number, y: number) => number,
  options: PrismOptions = {},
): TriangleMesh {
  const builder = new MeshBuilder();
  const pitch = Math.max(0.05, options.pitchMm ?? PRINT_PITCH_MM);
  const pts = cleanRing(ring);
  const n = pts.length;
  if (n < 3 || Math.abs(signedArea(pts)) < 1e-9) return builder.build();

  const edges: Edge[] = [];
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    if (a && b) edges.push({ a, b });
  }

  // Lines: every vertex y, plus grid lines not hugging a vertex y (slivers).
  const vertexYs = uniqueSorted(
    pts.map((p) => p.y),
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
  const lines = uniqueSorted(lineYs, 0);
  const lineOf = new Map<number, number>();
  lines.forEach((y, i) => lineOf.set(y, i));

  // Trapezoids per slab, and the corner x's each line must carry.
  const trapezoids: Trapezoid[] = [];
  const corners: number[][] = lines.map(() => []);
  const intervals: [number, number][][] = lines.map(() => []);
  for (let s = 0; s + 1 < lines.length; s++) {
    const y0 = lines[s] ?? 0;
    const y1 = lines[s + 1] ?? 0;
    const ym = (y0 + y1) / 2;
    const hits: { x: number; e: Edge }[] = [];
    for (const e of edges) {
      if (e.a.y < ym !== e.b.y < ym) hits.push({ x: edgeX(e, ym), e });
    }
    hits.sort((p, q) => p.x - q.x);
    for (let h = 0; h + 1 < hits.length; h += 2) {
      const l = hits[h];
      const r = hits[h + 1];
      if (!l || !r) continue;
      trapezoids.push({ line: s, left: l.e, right: r.e });
      const xl0 = edgeX(l.e, y0);
      const xr0 = edgeX(r.e, y0);
      const xl1 = edgeX(l.e, y1);
      const xr1 = edgeX(r.e, y1);
      corners[s]?.push(xl0, xr0);
      corners[s + 1]?.push(xl1, xr1);
      intervals[s]?.push([xl0, xr0]);
      intervals[s + 1]?.push([xl1, xr1]);
    }
  }

  // Break points per line and their top vertices.
  const breaks: number[][] = [];
  const tops: Vec3[][] = [];
  const bases: Vec3[][] = [];
  lines.forEach((y, L) => {
    const cs = uniqueSorted(corners[L] ?? [], SNAP_MM);
    const xs = [...cs];
    for (const [xl, xr] of intervals[L] ?? []) {
      for (let k = Math.ceil(xl / pitch); k * pitch <= xr; k++) {
        const x = k * pitch;
        const near = cs[nearestIndex(cs, x)] ?? Infinity;
        if (Math.abs(near - x) > 0.25 * pitch) xs.push(x);
      }
    }
    const row = uniqueSorted(xs, SNAP_MM);
    breaks.push(row);
    tops.push(row.map((x) => ({ x, y, z: heightAt(x, y) })));
    bases.push(row.map((x) => ({ x, y, z: 0 })));
  });

  const rowBetween = (L: number, x0: number, x1: number): number[] => {
    const xs = breaks[L] ?? [];
    const i0 = nearestIndex(xs, x0);
    const i1 = nearestIndex(xs, x1);
    const out: number[] = [];
    for (let i = i0; i <= i1; i++) out.push(i);
    return out;
  };

  const top = (L: number, i: number): Vec3 => tops[L]?.[i] ?? { x: 0, y: 0, z: 0 };
  const base = (L: number, i: number): Vec3 => bases[L]?.[i] ?? { x: 0, y: 0, z: 0 };
  const face = (La: number, ia: number, Lb: number, ib: number, Lc: number, ic: number): void => {
    // Top faces +z (counter-clockwise from above); the base mirrors it facing −z.
    builder.addTriangle(top(La, ia), top(Lb, ib), top(Lc, ic));
    builder.addTriangle(base(La, ia), base(Lc, ic), base(Lb, ib));
  };

  // Top and base: zip each trapezoid's bottom row to its top row.
  for (const t of trapezoids) {
    const L0 = t.line;
    const L1 = t.line + 1;
    const y0 = lines[L0] ?? 0;
    const y1 = lines[L1] ?? 0;
    const bottom = rowBetween(L0, edgeX(t.left, y0), edgeX(t.right, y0));
    const upper = rowBetween(L1, edgeX(t.left, y1), edgeX(t.right, y1));
    let i = 0;
    let j = 0;
    while (i < bottom.length - 1 || j < upper.length - 1) {
      const bi = bottom[i] ?? 0;
      const uj = upper[j] ?? 0;
      const nextB = bottom[i + 1];
      const nextU = upper[j + 1];
      const advanceBottom =
        nextU === undefined ||
        (nextB !== undefined && (breaks[L0]?.[nextB] ?? 0) <= (breaks[L1]?.[nextU] ?? 0));
      if (advanceBottom && nextB !== undefined) {
        face(L0, bi, L0, nextB, L1, uj);
        i++;
      } else if (nextU !== undefined) {
        face(L0, bi, L1, nextU, L1, uj);
        j++;
      }
    }
  }

  // Walls: one quad per pair of consecutive boundary vertices along each edge.
  for (const e of edges) {
    const chain: [number, number][] = [];
    if (e.a.y === e.b.y) {
      const L = lineOf.get(e.a.y) ?? 0;
      const idx = rowBetween(L, Math.min(e.a.x, e.b.x), Math.max(e.a.x, e.b.x));
      if (e.a.x > e.b.x) idx.reverse();
      for (const i of idx) chain.push([L, i]);
    } else {
      const La = lineOf.get(e.a.y) ?? 0;
      const Lb = lineOf.get(e.b.y) ?? 0;
      const step = Lb > La ? 1 : -1;
      for (let L = La; L !== Lb + step; L += step) {
        chain.push([L, nearestIndex(breaks[L] ?? [], edgeX(e, lines[L] ?? 0))]);
      }
    }
    for (let k = 0; k + 1 < chain.length; k++) {
      const u = chain[k];
      const v = chain[k + 1];
      if (!u || !v || (u[0] === v[0] && u[1] === v[1])) continue;
      const ub = base(u[0], u[1]);
      const vb = base(v[0], v[1]);
      builder.addTriangle(ub, vb, top(v[0], v[1]));
      builder.addTriangle(ub, top(v[0], v[1]), top(u[0], u[1]));
    }
  }
  return builder.build();
}

/** Flat-topped prism: a heightfield prism with a constant top. */
export function prismMesh(ring: Ring, height: number, options: PrismOptions = {}): TriangleMesh {
  // A flat top needs no interior samples; a pitch beyond the ring skips them.
  return heightfieldPrism(ring, () => height, { pitchMm: options.pitchMm ?? 1e6 });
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
  return heightfieldPrism(
    piece.footprint,
    (x, y) => pieceTopHeight(scene, profile, piece, x, y),
    options,
  );
}

/**
 * The same solid moved so its footprint centroid is at the origin, base on
 * z = 0 — ready to place on a print bed. Orientation is unchanged: +y on the
 * bed is +y on the board.
 */
export function pieceMeshForPrint(
  scene: Scene,
  profile: PolarProfile,
  piece: Piece,
  options: PrismOptions = {},
): TriangleMesh {
  const c = centroid(piece.footprint);
  return translateMesh(pieceMesh(scene, profile, piece, options), { x: -c.x, y: -c.y, z: 0 });
}
