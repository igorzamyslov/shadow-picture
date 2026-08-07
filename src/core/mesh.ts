/**
 * Triangle meshes for the printable parts.
 *
 * Tiles are extruded smooth polygons with a chamfered edge, so they read as
 * pebbles rather than slabs and carry no trace of a voxel grid. Rods are
 * cylinders. Everything here produces closed, outward-facing geometry suitable
 * for slicing.
 */

import { area, centroid, signedArea, toCounterClockwise } from './polygon';
import { type Ring, type Vec2, type Vec3 } from './types';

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
 * Ear-clipping triangulation of a simple polygon.
 *
 * Returns index triples into `ring`. Rings here come from smoothed contours, so
 * they are simple and modestly sized; the O(n²) cost is irrelevant.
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

/**
 * Offset a ring inward by `distance` along each vertex's angle bisector.
 *
 * Good enough for the small chamfers used here on smooth, pebble-like rings.
 * Returns `null` when the offset would collapse or invert the ring, which is
 * the caller's cue to skip the chamfer rather than emit broken geometry.
 */
export function insetRing(ring: Ring, distance: number): Ring | null {
  const n = ring.length;
  if (n < 3 || distance <= 0) return null;
  const ccw = toCounterClockwise(ring);
  const originalArea = area(ccw);
  const out: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const prev = ccw[(i - 1 + n) % n];
    const cur = ccw[i];
    const next = ccw[(i + 1) % n];
    if (!prev || !cur || !next) return null;
    // Inward normals of the two adjacent edges (CCW ⇒ inward is the left normal).
    const e1x = cur.x - prev.x;
    const e1y = cur.y - prev.y;
    const e2x = next.x - cur.x;
    const e2y = next.y - cur.y;
    const l1 = Math.hypot(e1x, e1y);
    const l2 = Math.hypot(e2x, e2y);
    if (l1 < 1e-9 || l2 < 1e-9) return null;
    const n1x = -e1y / l1;
    const n1y = e1x / l1;
    const n2x = -e2y / l2;
    const n2y = e2x / l2;
    let bx = n1x + n2x;
    let by = n1y + n2y;
    const bl = Math.hypot(bx, by);
    if (bl < 1e-6) return null; // 180° spike
    bx /= bl;
    by /= bl;
    // Scale along the bisector so the perpendicular offset is exactly `distance`.
    const cosHalf = bx * n1x + by * n1y;
    if (cosHalf < 0.2) return null; // very sharp corner; bisector would shoot out
    out.push({ x: cur.x + (bx * distance) / cosHalf, y: cur.y + (by * distance) / cosHalf });
  }
  const result = out;
  const newArea = area(result);
  if (signedArea(result) <= 0) return null;
  if (newArea >= originalArea || newArea < originalArea * 0.15) return null;
  return result;
}

export interface ExtrudeOptions {
  /** Bevel width on the top and bottom edges, in mm. `0` gives a plain slab. */
  readonly chamferMm?: number;
}

/**
 * Extrude a ring from `zBottom` to `zTop` with chamfered top and bottom edges.
 *
 * The chamfer is what stops a tile looking like a laser-cut chip: it catches
 * the light along every edge and reads as a rounded pebble.
 */
export function extrudeRing(
  ring: Ring,
  zBottom: number,
  zTop: number,
  options: ExtrudeOptions = {},
): TriangleMesh {
  const builder = new MeshBuilder();
  const outer = toCounterClockwise(ring);
  const thickness = zTop - zBottom;
  if (outer.length < 3 || thickness <= 0) return builder.build();

  const requested = options.chamferMm ?? 0;
  const chamfer = Math.min(requested, thickness / 3);
  const inset = chamfer > 0 ? insetRing(outer, chamfer) : null;

  // Loops from bottom to top. Without a usable inset we fall back to a slab.
  const loops: { ring: Ring; z: number }[] = inset
    ? [
        { ring: inset, z: zBottom },
        { ring: outer, z: zBottom + chamfer },
        { ring: outer, z: zTop - chamfer },
        { ring: inset, z: zTop },
      ]
    : [
        { ring: outer, z: zBottom },
        { ring: outer, z: zTop },
      ];

  for (let l = 0; l + 1 < loops.length; l++) {
    const lower = loops[l];
    const upper = loops[l + 1];
    if (!lower || !upper) continue;
    const n = lower.ring.length;
    for (let i = 0; i < n; i++) {
      const a = lower.ring[i];
      const b = lower.ring[(i + 1) % n];
      const c = upper.ring[(i + 1) % n];
      const d = upper.ring[i];
      if (!a || !b || !c || !d) continue;
      builder.addQuad(
        { x: a.x, y: a.y, z: lower.z },
        { x: b.x, y: b.y, z: lower.z },
        { x: c.x, y: c.y, z: upper.z },
        { x: d.x, y: d.y, z: upper.z },
      );
    }
  }

  const capRing = inset ?? outer;
  const triangles = triangulate(capRing);
  for (const [ia, ib, ic] of triangles) {
    const a = capRing[ia];
    const b = capRing[ib];
    const c = capRing[ic];
    if (!a || !b || !c) continue;
    // Top cap faces +z, bottom cap faces −z, so its winding is reversed.
    builder.addTriangle(
      { x: a.x, y: a.y, z: zTop },
      { x: b.x, y: b.y, z: zTop },
      { x: c.x, y: c.y, z: zTop },
    );
    builder.addTriangle(
      { x: a.x, y: a.y, z: zBottom },
      { x: c.x, y: c.y, z: zBottom },
      { x: b.x, y: b.y, z: zBottom },
    );
  }
  return builder.build();
}

/**
 * A capped cylinder along +z. Used for standoff pegs, which are perpendicular
 * to the board and therefore print without support.
 */
export function cylinder(
  center: Vec2,
  zBottom: number,
  zTop: number,
  radius: number,
  segments = 20,
): TriangleMesh {
  const builder = new MeshBuilder();
  if (zTop <= zBottom || radius <= 0) return builder.build();
  const ring: Vec2[] = [];
  for (let i = 0; i < segments; i++) {
    const t = (2 * Math.PI * i) / segments;
    ring.push({ x: center.x + radius * Math.cos(t), y: center.y + radius * Math.sin(t) });
  }
  for (let i = 0; i < segments; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % segments];
    if (!a || !b) continue;
    builder.addQuad(
      { x: a.x, y: a.y, z: zBottom },
      { x: b.x, y: b.y, z: zBottom },
      { x: b.x, y: b.y, z: zTop },
      { x: a.x, y: a.y, z: zTop },
    );
  }
  for (let i = 1; i + 1 < segments; i++) {
    const a = ring[0];
    const b = ring[i];
    const c = ring[i + 1];
    if (!a || !b || !c) continue;
    builder.addTriangle({ x: a.x, y: a.y, z: zTop }, { x: b.x, y: b.y, z: zTop }, { x: c.x, y: c.y, z: zTop });
    builder.addTriangle({ x: a.x, y: a.y, z: zBottom }, { x: c.x, y: c.y, z: zBottom }, { x: b.x, y: b.y, z: zBottom });
  }
  return builder.build();
}

/** Centroid of a ring, re-exported so mesh consumers need not reach into polygon. */
export function ringCentroid(ring: Ring): Vec2 {
  return centroid(ring);
}
