/**
 * Small solids for the measuring parts: plates made of cells, boxes, and raised
 * digits. A part is several closed solids that reach a little into each other,
 * which a slicer prints as one; none shares an edge with another.
 */

import { type TriangleMesh, MeshBuilder } from '../core/mesh';
import { toCounterClockwise } from '../core/polygon';
import { type Ring, type Vec2, type Vec3 } from '../core/types';

/** A raised mark starts this far inside what it stands on. */
export const SINK_MM = 0.3;

/**
 * The closed solid between two faces of the same cells: `cells` are convex
 * outlines, counter-clockwise from above, that meet along whole edges, and
 * `lower` and `upper` say where a corner lies on each face.
 */
export function cellSolid(
  cells: readonly Ring[],
  lower: (p: Vec2) => Vec3,
  upper: (p: Vec2) => Vec3,
): TriangleMesh {
  const m = new MeshBuilder();
  const key = (a: Vec2, b: Vec2): string =>
    `${String(a.x)},${String(a.y)}>${String(b.x)},${String(b.y)}`;
  const edges = new Map<string, readonly [Vec2, Vec2]>();
  const edgesOf = (cell: Ring): (readonly [Vec2, Vec2])[] =>
    cell.map((a, i) => [a, cell[(i + 1) % cell.length] ?? a] as const);
  for (const cell of cells) for (const e of edgesOf(cell)) edges.set(key(e[0], e[1]), e);
  for (const cell of cells) {
    const [first, ...rest] = cell;
    if (!first) continue;
    for (let i = 0; i + 1 < rest.length; i++) {
      const b = rest[i] ?? first;
      const c = rest[i + 1] ?? first;
      m.addTriangle(upper(first), upper(b), upper(c));
      m.addTriangle(lower(first), lower(c), lower(b));
    }
    for (const [a, b] of edgesOf(cell))
      if (!edges.has(key(b, a))) m.addQuad(lower(a), lower(b), upper(b), upper(a));
  }
  return m.build();
}

/** A convex outline from `z0` up to `z1`. */
export function prism(ring: Ring, z0: number, z1: number): TriangleMesh {
  return cellSolid(
    [toCounterClockwise(ring)],
    (p) => ({ ...p, z: z0 }),
    (p) => ({ ...p, z: z1 }),
  );
}

export function rect(x0: number, y0: number, x1: number, y1: number): Ring {
  return [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
}

export const DIGIT_STROKE_MM = 0.9;
/** Width of a digit over its height, and the space after it. */
const DIGIT_WIDTH = 0.54;
const DIGIT_SPACE_MM = 0.9;

/**
 * The strokes of each digit on a frame one wide and two high, as from and to.
 * They stop short of each other's ends so that no two make one edge.
 */
const STROKES: Readonly<Record<string, string>> = {
  0: 'abcdef',
  1: 'bc',
  2: 'abged',
  3: 'abgcd',
  4: 'fgbc',
  5: 'afgcd',
  6: 'afgedc',
  7: 'abc',
  8: 'abcdefg',
  9: 'abcdfg',
};

export const numberWidth = (text: string, heightMm: number): number =>
  text.length * heightMm * DIGIT_WIDTH + (text.length - 1) * DIGIT_SPACE_MM;

/** A number standing up from `z`, its middle at `at`, read with +y up. */
export function raisedNumber(
  text: string,
  at: Vec2,
  heightMm: number,
  z: number,
  riseMm: number,
): TriangleMesh[] {
  const w = heightMm * DIGIT_WIDTH;
  const s = DIGIT_STROKE_MM;
  const out: TriangleMesh[] = [];
  Array.from(text).forEach((digit, i) => {
    const x0 = at.x - numberWidth(text, heightMm) / 2 + i * (w + DIGIT_SPACE_MM);
    const x1 = x0 + w;
    const y0 = at.y - heightMm / 2;
    const y1 = at.y + heightMm / 2;
    // A hair between the ends of the strokes and their sides keeps their edges apart.
    const e = 0.02;
    const bars: Record<string, Ring> = {
      a: rect(x0 + e, y1 - s, x1 - e, y1),
      g: rect(x0 + e, at.y - s / 2, x1 - e, at.y + s / 2),
      d: rect(x0 + e, y0, x1 - e, y0 + s),
      f: rect(x0, at.y - e, x0 + s, y1 - e),
      b: rect(x1 - s, at.y - e, x1, y1 - e),
      e: rect(x0, y0 + e, x0 + s, at.y + 2 * e),
      c: rect(x1 - s, y0 + e, x1, at.y + 2 * e),
    };
    for (const name of STROKES[digit] ?? '') {
      const bar = bars[name];
      if (bar) out.push(prism(bar, z - SINK_MM, z + riseMm));
    }
  });
  return out;
}
