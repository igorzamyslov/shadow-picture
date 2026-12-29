/**
 * Flat shapes as fields: a function that is negative inside a shape, positive
 * outside, and near its edge says how far that is. Shapes with many parts, like
 * a base with its joints or a stencil with its holes, are put together with `min`
 * (either) and `max` (both), and the outline is traced at the end.
 */

import { type Bounds, bounds, distanceToSegment, signedArea, simplify } from '../../core/polygon';
import { type Ring, type Vec2 } from '../../core/types';

export interface Field {
  (p: Vec2): number;
  /** Where a small shape is: away from it the field is about as much as the distance to this box. */
  readonly box?: Bounds;
}

/** A convex, counter-clockwise outline; its corners stay sharp when it is grown. */
export function convexField(ring: Ring): Field {
  const sides = ring.flatMap((a, i) => {
    const b = ring[(i + 1) % ring.length] ?? a;
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    return l < 1e-9 ? [] : [{ x: a.x, y: a.y, nx: (b.y - a.y) / l, ny: (a.x - b.x) / l }];
  });
  const field = (p: Vec2): number => {
    let out = -Infinity;
    for (const s of sides) out = Math.max(out, (p.x - s.x) * s.nx + (p.y - s.y) * s.ny);
    return out;
  };
  return Object.assign(field, { box: bounds(ring) });
}

/** A line of this half width with round ends. */
export function lineField(a: Vec2, b: Vec2, halfMm: number): Field {
  const box = {
    minX: Math.min(a.x, b.x) - halfMm,
    minY: Math.min(a.y, b.y) - halfMm,
    maxX: Math.max(a.x, b.x) + halfMm,
    maxY: Math.max(a.y, b.y) + halfMm,
  };
  return Object.assign((p: Vec2): number => distanceToSegment(p, a, b) - halfMm, { box });
}

const outside = (b: Bounds, p: Vec2): number =>
  Math.max(b.minX - p.x, p.x - b.maxX, b.minY - p.y, p.y - b.maxY);

/** The nearest of them; those whose box is farther than the nearest so far are passed over. */
export function anyOf(fields: readonly Field[]): Field {
  const field = (p: Vec2): number => {
    let out = Infinity;
    for (const f of fields) {
      if (f.box && outside(f.box, p) >= Math.max(0, out)) continue;
      out = Math.min(out, f(p));
    }
    return out;
  };
  const boxes = fields.map((f) => f.box);
  if (boxes.length === 0 || boxes.some((b) => !b)) return field;
  return Object.assign(field, {
    box: {
      minX: Math.min(...boxes.map((b) => b?.minX ?? 0)),
      minY: Math.min(...boxes.map((b) => b?.minY ?? 0)),
      maxX: Math.max(...boxes.map((b) => b?.maxX ?? 0)),
      maxY: Math.max(...boxes.map((b) => b?.maxY ?? 0)),
    },
  });
}

/** Cells to a side of a block that is passed over when its middle is far from any edge. */
const STRIDE = 8;
/** Flecks and pinholes under this are left out, mm². */
const LEAST_AREA_MM2 = 1.5;
/** How far the outline may be off the field's, for fewer corners, mm. */
const SIMPLIFY_MM = 0.015;

/**
 * The outlines of the shape inside `box`: outer ones counter-clockwise, holes
 * clockwise. Points lie on the edge itself, found along the lines of a grid of
 * `pitchMm`; between them a line runs straight. `steepness` is the most the
 * field changes per mm.
 */
export function traceField(field: Field, box: Bounds, pitchMm: number, steepness = 1): Ring[] {
  const nx = Math.ceil((box.maxX - box.minX) / pitchMm) + 2;
  const ny = Math.ceil((box.maxY - box.minY) / pitchMm) + 2;
  const x0 = box.minX - pitchMm / 2;
  const y0 = box.minY - pitchMm / 2;
  const w = nx + 1;
  const values = new Float64Array(w * (ny + 1)).fill(Number.NaN);
  const node = (i: number, j: number): Vec2 => ({ x: x0 + i * pitchMm, y: y0 + j * pitchMm });
  const at = (i: number, j: number): number => {
    // Nothing goes on past the box.
    if (i <= 0 || j <= 0 || i >= nx || j >= ny) return 1;
    const k = j * w + i;
    let v = values[k] ?? Number.NaN;
    if (Number.isNaN(v)) {
      v = field(node(i, j));
      values[k] = v;
    }
    return v;
  };

  /** Edges of the grid by number: to the right of a node, then above it. */
  const right = (i: number, j: number): number => 2 * (j * w + i);
  const above = (i: number, j: number): number => 2 * (j * w + i) + 1;
  const next = new Map<number, number>();
  const cell = (i: number, j: number): void => {
    const v = [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)];
    const inside = v.map((d) => d <= 0);
    const count = inside.filter(Boolean).length;
    if (count === 0 || count === 4) return;
    const edges = [right(i, j), above(i + 1, j), right(i, j + 1), above(i, j)];
    // Walking round the cell counter-clockwise, the shape is left where a side goes out of it.
    const leaves: number[] = [];
    const enters: number[] = [];
    for (let k = 0; k < 4; k++) {
      const [here, there] = [inside[k], inside[(k + 1) % 4]];
      if (here && !there) leaves.push(k);
      if (!here && there) enters.push(k);
    }
    // With the inside on the left the outline runs from where the walk leaves to where it enters.
    const mid = node(i + 0.5, j + 0.5);
    const joined = leaves.length === 2 && field(mid) <= 0;
    for (const k of leaves) {
      const to =
        leaves.length === 1 ? enters[0] : enters.find((e) => e === (k + (joined ? 1 : 3)) % 4);
      const a = edges[k];
      const b = to === undefined ? undefined : edges[to];
      if (a !== undefined && b !== undefined) next.set(a, b);
    }
  };
  const reach = steepness * STRIDE * pitchMm * Math.SQRT1_2 * 1.01;
  for (let bj = 0; bj < ny; bj += STRIDE)
    for (let bi = 0; bi < nx; bi += STRIDE) {
      const rim = bi === 0 || bj === 0 || bi + STRIDE >= nx || bj + STRIDE >= ny;
      if (!rim && Math.abs(field(node(bi + STRIDE / 2, bj + STRIDE / 2))) > reach) continue;
      for (let j = bj; j < Math.min(ny, bj + STRIDE); j++)
        for (let i = bi; i < Math.min(nx, bi + STRIDE); i++) cell(i, j);
    }

  const crossing = (edge: number): Vec2 => {
    const k = Math.floor(edge / 2);
    const i = k % w;
    const j = Math.floor(k / w);
    const up = edge % 2 === 1;
    let a = node(i, j);
    let b = node(up ? i : i + 1, up ? j + 1 : j);
    if (at(i, j) > 0) [a, b] = [b, a];
    // Halved until the point is a few thousandths of a millimetre from the edge of the shape.
    for (let n = 0; n < 9; n++) {
      const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      if (field(m) <= 0) a = m;
      else b = m;
    }
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };
  const rings: Ring[] = [];
  const done = new Set<number>();
  for (const start of next.keys()) {
    if (done.has(start)) continue;
    const loop: Vec2[] = [];
    for (let e: number | undefined = start; e !== undefined && !done.has(e); e = next.get(e)) {
      done.add(e);
      const p = crossing(e);
      const last = loop.at(-1);
      if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 4e-3) loop.push(p);
    }
    if (loop.length < 3) continue;
    const ring = simplify(loop, SIMPLIFY_MM);
    if (ring.length >= 3 && Math.abs(signedArea(ring)) >= LEAST_AREA_MM2) rings.push(ring);
  }
  return rings;
}

/** Area inside, holes taken off, mm². */
export const regionArea = (rings: readonly Ring[]): number =>
  rings.reduce((sum, ring) => sum + signedArea(ring), 0);

/** About as much, from the field at points `stepMm` apart: for a weight, without tracing anything. */
export function fieldArea(field: Field, box: Bounds, stepMm: number): number {
  let n = 0;
  for (let y = box.minY + stepMm / 2; y < box.maxY; y += stepMm)
    for (let x = box.minX + stepMm / 2; x < box.maxX; x += stepMm) if (field({ x, y }) <= 0) n++;
  return n * stepMm * stepMm;
}
