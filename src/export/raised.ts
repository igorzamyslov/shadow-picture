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

/** The line a digit is drawn with, mm: two passes of a usual nozzle and more. */
export const DIGIT_STROKE_MM = 1.1;
/** Width of a digit over its height, and the space after it. */
const DIGIT_WIDTH = 0.56;
const DIGIT_SPACE_MM = 0.75;

/** Points of an ellipse from one angle to another, degrees counter-clockwise from the right. */
function arc(cx: number, cy: number, rx: number, ry: number, from: number, to: number): Vec2[] {
  const steps = Math.max(2, Math.ceil(Math.abs(to - from) / 20));
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = ((from + ((to - from) * i) / steps) * Math.PI) / 180;
    return { x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) };
  });
}

interface Stroke {
  readonly path: readonly Vec2[];
  readonly closed?: boolean;
}

/** The middle lines of each digit's strokes, in a box `w` wide and `h` high from the origin. */
function digitStrokes(digit: string, w: number, h: number): Stroke[] {
  const c = w / 2;
  const p = (x: number, y: number): Vec2 => ({ x, y });
  // Straight strokes run half their width past their corners, so that these come out square.
  const line = (a: readonly [number, number], b: readonly [number, number]): Stroke => ({
    path: [p(a[0] * w, a[1] * h), p(b[0] * w, b[1] * h)],
  });
  // Two bowls, the upper one a little smaller, that share the line where they meet.
  const [low, high] = [0.27 * h, 0.23 * h];
  const ring = (cx: number, cy: number, rx: number, ry: number): Stroke => ({
    path: arc(cx, cy, rx, ry, 0, 360).slice(0, -1),
    closed: true,
  });
  const six: Stroke[] = [
    ring(c, low, c, low),
    { path: [...arc(w, low, w, h - low, 180, 118), p(0.8 * w, h)] },
  ];
  switch (digit) {
    case '0':
      return [
        {
          path: [...arc(c, h - c, c, c, 0, 180), ...arc(c, c, c, c, 180, 360)],
          closed: true,
        },
      ];
    case '1':
      return [line([0.6, 1.1], [0.6, -0.1]), line([0.1, 0.74], [0.62, 0.98])];
    case '2':
      return [
        { path: [...arc(c, h - c, c, c, 165, -35), p(0.08 * w, 0.04 * h)] },
        line([-0.17, 0], [1.17, 0]),
      ];
    case '3':
      return [
        { path: arc(c, h - high, 0.92 * c, high, 150, -90) },
        { path: arc(c, low, c, low, 90, -150) },
      ];
    case '4':
      return [
        line([0.66, 1.08], [0.02, 0.27]),
        line([-0.12, 0.27], [1.2, 0.27]),
        line([0.76, 0.56], [0.76, -0.1]),
      ];
    case '5':
      return [
        line([-0.02, 1], [1.12, 1]),
        line([0.14, 1.02], [0.08, 0.46]),
        { path: arc(c, 0.32 * h, c, 0.32 * h, 140, -145) },
      ];
    case '6':
      return six;
    case '7':
      return [line([-0.17, 1], [1.17, 1]), line([0.98, 0.98], [0.32, -0.1])];
    case '8':
      return [ring(c, h - high, 0.88 * c, high), ring(c, low, c, low)];
    case '9':
      return six.map(({ path, ...more }) => ({
        path: path.map((q) => p(w - q.x, h - q.y)),
        ...more,
      }));
    default:
      return [];
  }
}

/** A line of even width along a path, as cells that meet along whole edges. */
function ribbon({ path, closed = false }: Stroke, width: number): Ring[] {
  const n = path.length;
  const sides = path.map((at, i): readonly [Vec2, Vec2] => {
    const before = path[closed ? (i + n - 1) % n : Math.max(0, i - 1)] ?? at;
    const after = path[closed ? (i + 1) % n : Math.min(n - 1, i + 1)] ?? at;
    const unit = (a: Vec2, b: Vec2): Vec2 | null => {
      const l = Math.hypot(b.x - a.x, b.y - a.y);
      return l < 1e-9 ? null : { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
    };
    const into = unit(before, at) ?? unit(at, after) ?? { x: 1, y: 0 };
    const out = unit(at, after) ?? into;
    const bend = 1 + into.x * out.x + into.y * out.y;
    // Mitred, but not to a spike where the path turns sharply.
    const k = width / 2 / Math.max(0.45, bend);
    const side = { x: -(into.y + out.y) * k, y: (into.x + out.x) * k };
    return [
      { x: at.x + side.x, y: at.y + side.y },
      { x: at.x - side.x, y: at.y - side.y },
    ];
  });
  const cells: Ring[] = [];
  for (let i = 0; i + 1 < n + (closed ? 1 : 0); i++) {
    const [a, b] = [sides[i], sides[(i + 1) % n]];
    if (a && b) cells.push([a[1], b[1], b[0], a[0]]);
  }
  return cells;
}

export const numberWidth = (text: string, heightMm: number): number =>
  text.length * heightMm * DIGIT_WIDTH + (text.length - 1) * DIGIT_SPACE_MM;

/** The outlines of a number, each stroke a set of cells; its middle at `at`, read with +y up. */
export function numberCells(
  text: string,
  at: Vec2,
  heightMm: number,
  strokeMm = DIGIT_STROKE_MM,
): Ring[][] {
  const w = heightMm * DIGIT_WIDTH;
  const x0 = at.x - numberWidth(text, heightMm) / 2 + strokeMm / 2;
  const y0 = at.y - heightMm / 2 + strokeMm / 2;
  return Array.from(text).flatMap((digit, i) =>
    digitStrokes(digit, w - strokeMm, heightMm - strokeMm).map((stroke) =>
      ribbon(stroke, strokeMm).map((cell) =>
        cell.map((q) => ({ x: q.x + x0 + i * (w + DIGIT_SPACE_MM), y: q.y + y0 })),
      ),
    ),
  );
}

/** A number standing up from `z`, its middle at `at`, read with +y up. */
export function raisedNumber(
  text: string,
  at: Vec2,
  heightMm: number,
  z: number,
  riseMm: number,
  strokeMm = DIGIT_STROKE_MM,
): TriangleMesh[] {
  return numberCells(text, at, heightMm, strokeMm).map((cells) =>
    cellSolid(
      cells,
      (p) => ({ ...p, z: z - SINK_MM }),
      (p) => ({ ...p, z: z + riseMm }),
    ),
  );
}
