/**
 * The lamp gauge as one printed part (`src/core/gauge.ts` says how it reads):
 * two plates at a right angle, each with windows and, on its inner face, the
 * scales for the light that comes through the other. It prints as it stands
 * the low way, without supports: the windows of the flat plate lie open, and
 * those of the upright one have level tops over a few millimetres.
 *
 * On the bed x runs along the wall and the base reaches from it toward −y, so
 * the numbers read upright for somebody at the far end who looks at the lamp.
 * On the wall they read upright from there too, once the gauge is turned.
 */

import {
  BASE_DEPTH_MM,
  BASE_MM,
  FLARE,
  GAUGE_MARK_MM,
  GAUGE_WIDTH_MM,
  type GaugeWay,
  LOW,
  MIDDLE_SCALE,
  MIDDLE_WINDOW_MM,
  MIDDLE_ZERO_MM,
  OUTER_SCALE,
  OUTER_WINDOW_MM,
  TALL,
  WALL_HEIGHT_MM,
  WALL_MM,
} from '../core/gauge';
import { TAB } from '../core/centreRing';
import { type TriangleMesh, mergeMeshes } from '../core/mesh';
import { type Ring, type Vec2, type Vec3 } from '../core/types';
import { SINK_MM, cellSolid, prism, raisedNumber, rect } from './raised';

/** Takes the tab on a side of the centre ring, as deep into either plate: it fits both ways. */
const NOTCH = { halfMm: TAB.widthMm / 2 + 0.2, deepMm: TAB.lengthMm + 0.4, skinMm: 1.2 } as const;
/** Ribs in the corner between the plates: under every path of the light, and clear of the marks. */
const RIB = { thickMm: 1.2, lengthMm: 10, atMm: [37.5, GAUGE_WIDTH_MM / 2 - 0.7] } as const;
/** Every tenth mark stands twice as high. */
const TENS_MM = 2 * GAUGE_MARK_MM;
/** A lip along the far edge keeps the thin base flat. */
const LIP = { wideMm: 1.2, highMm: 2.4 } as const;
export const NUMBER_HEIGHT_MM = 6.5;
export const LINE_MM = 1;
/** Four gaps of a millimetre between two marks: a spot's middle is told to one of them by eye. */
export const MARK_STEP_MM = 5;
/** Kept free of lines round a window that opens into a scale. */
const ROUND_WINDOW_MM = 0.7;

/** What a window takes of the plate it is in: on the lamp's side, and on the inner face. */
interface Opening {
  readonly near: { readonly from: Vec2; readonly to: Vec2 };
  readonly inner: { readonly from: Vec2; readonly to: Vec2 };
}

/** The openings of one way's windows; y is their height over the surface the gauge lies on. */
export function openings(way: GaugeWay): Opening[] {
  return way.lines.flatMap((l) =>
    [
      { x: -l.leftMm, half: OUTER_WINDOW_MM / 2 },
      { x: l.asideMm, half: MIDDLE_WINDOW_MM / 2 },
      { x: l.rightMm, half: OUTER_WINDOW_MM / 2 },
    ].map(({ x, half }) => {
      const z = l.highMm + way.liftMm;
      const [sill, top] = [z - l.windowMm / 2, z + l.windowMm / 2];
      const wide = half + FLARE * way.thickMm;
      return {
        near: { from: { x: x - half, y: sill }, to: { x: x + half, y: top } },
        inner: {
          from: { x: x - wide, y: sill - l.steepest * way.thickMm },
          to: { x: x + wide, y: top },
        },
      };
    }),
  );
}

/**
 * A plate from y = 0 up to `high` with windows that are wider on its inner face, and the
 * notch at the middle of its lower edge. `near` and `inner` place a point on either face.
 */
function plate(
  high: number,
  windows: readonly Opening[],
  near: (p: Vec2) => Vec3,
  inner: (p: Vec2) => Vec3,
): TriangleMesh {
  const W = GAUGE_WIDTH_MM / 2;
  // Each window has a frame round it, and the rest of the plate is cells between the frames.
  const frames = windows.map((o) => ({
    x0: o.inner.from.x - 0.2,
    x1: o.inner.to.x + 0.2,
    y0: o.inner.from.y - 0.2,
    y1: o.inner.to.y + 0.2,
  }));
  const cuts = (values: readonly number[]): number[] =>
    [...new Set(values.map((v) => Math.round(v * 1e4) / 1e4))].sort((a, b) => a - b);
  const xs = cuts([-W, -NOTCH.halfMm, NOTCH.halfMm, W, ...frames.flatMap((f) => [f.x0, f.x1])]);
  const ys = cuts([0, NOTCH.deepMm, high, ...frames.flatMap((f) => [f.y0, f.y1])]);
  const cells: Ring[] = [];
  for (let i = 0; i + 1 < xs.length; i++)
    for (let j = 0; j + 1 < ys.length; j++) {
      const [x0, x1, y0, y1] = [xs[i] ?? 0, xs[i + 1] ?? 0, ys[j] ?? 0, ys[j + 1] ?? 0];
      const x = (x0 + x1) / 2;
      const y = (y0 + y1) / 2;
      if (Math.abs(x) < NOTCH.halfMm && y < NOTCH.deepMm) continue;
      if (frames.some((f) => x > f.x0 && x < f.x1 && y > f.y0 && y < f.y1)) continue;
      cells.push(rect(x0, y0, x1, y1));
    }
  /** The window's corners on the lamp side stand for those on the inner face too. */
  const moved = new Map<Vec2, Vec2>();
  windows.forEach((o, k) => {
    const f = frames[k];
    if (!f) return;
    const between = (v: readonly number[], lo: number, hi: number): number[] =>
      v.filter((q) => q > lo - 1e-3 && q < hi + 1e-3);
    const across = between(xs, f.x0, f.x1);
    const up = between(ys, f.y0, f.y1);
    const [a, b, c, d] = rect(o.near.from.x, o.near.from.y, o.near.to.x, o.near.to.y);
    const wide = rect(o.inner.from.x, o.inner.from.y, o.inner.to.x, o.inner.to.y);
    if (!a || !b || !c || !d) return;
    [a, b, c, d].forEach((corner, i) => moved.set(corner, wide[i] ?? corner));
    const [bottom, top] = [up[0] ?? 0, up.at(-1) ?? 0];
    const [left, right] = [across[0] ?? 0, across.at(-1) ?? 0];
    const back = <T>(v: readonly T[]): T[] => [...v].reverse();
    cells.push(
      [a, ...across.map((x) => ({ x, y: bottom })), b],
      [b, ...up.map((y) => ({ x: right, y })), c],
      [c, ...back(across).map((x) => ({ x, y: top })), d],
      [d, ...back(up).map((y) => ({ x: left, y })), a],
    );
  });
  return cellSolid(cells, near, (p) => inner(moved.get(p) ?? p));
}

/** The same solid with its faces turned out, for one that was laid down inside out. */
function outward(mesh: TriangleMesh): TriangleMesh {
  const positions = Float32Array.from(mesh.positions);
  const normals = Float32Array.from(mesh.normals, (v) => -v);
  for (let t = 0; t < positions.length; t += 9)
    for (let k = 0; k < 3; k++) {
      const b = positions[t + 3 + k] ?? 0;
      positions[t + 3 + k] = positions[t + 6 + k] ?? 0;
      positions[t + 6 + k] = b;
    }
  return { positions, normals };
}

/** Made lying the tall way on the bed, then turned to where it is on the wall. */
function onWall(mesh: TriangleMesh): TriangleMesh {
  const turn = (from: Float32Array): Float32Array => {
    const to = new Float32Array(from.length);
    for (let i = 0; i < from.length; i += 3) {
      to[i] = -(from[i] ?? 0);
      to[i + 1] = -(from[i + 2] ?? 0);
      to[i + 2] = -(from[i + 1] ?? 0);
    }
    return to;
  };
  return { positions: turn(mesh.positions), normals: turn(mesh.normals) };
}

export interface ScaleMark {
  /** Where the mark's line is along the wall, mm from the middle. */
  readonly x: number;
  /** What it reads. */
  readonly value: number;
  readonly ten: boolean;
  /** Its stretches, as starts and ends behind the wall's lamp side. */
  readonly runs: readonly (readonly [number, number])[];
}

/** Every line of the three scales, {@link MARK_STEP_MM} apart, broken where a window opens. */
export function scaleMarks(way: GaugeWay): ScaleMark[] {
  const other = openings(way === LOW ? TALL : LOW).map(({ inner: { from, to } }) => ({
    // Turned the other way, the gauge has its right on the left.
    from: { x: -to.x, y: from.y },
    to: { x: -from.x, y: to.y },
  }));
  const mark = (x: number, value: number): ScaleMark => {
    let runs: (readonly [number, number])[] = [
      [way.scaleFrom, way.scaleTo - (way === TALL ? 0.6 : 0)],
    ];
    for (const { from: low, to: high } of other) {
      if (x + LINE_MM / 2 < low.x - ROUND_WINDOW_MM) continue;
      if (x - LINE_MM / 2 > high.x + ROUND_WINDOW_MM) continue;
      const [a, b] = [low.y - ROUND_WINDOW_MM, high.y + ROUND_WINDOW_MM];
      runs = runs.flatMap(([from, to]): (readonly [number, number])[] => [
        [from, Math.min(to, a)],
        [Math.max(from, b), to],
      ]);
    }
    return {
      x,
      value: value + way.plus,
      ten: value % 10 === 0,
      runs: runs.filter(([from, to]) => to - from > 1.5),
    };
  };
  const out: ScaleMark[] = [];
  for (let v = MARK_STEP_MM; v <= OUTER_SCALE.max; v += MARK_STEP_MM)
    if (v >= OUTER_SCALE.min) out.push(mark(-v, v), mark(v, v));
  for (let v = MIDDLE_SCALE.min + MARK_STEP_MM; v < MIDDLE_SCALE.max; v += MARK_STEP_MM)
    out.push(mark(v - MIDDLE_ZERO_MM, v));
  return out;
}

export interface ScaleNumber {
  readonly x: number;
  readonly value: number;
  /** Its middle behind the wall's lamp side. */
  readonly at: number;
}

/** The numbers on the scales: behind the far end of the low ones, before the start of the tall ones. */
export function scaleNumbers(way: GaugeWay): ScaleNumber[] {
  const low = way === LOW;
  const at = low
    ? (LOW.scaleTo + BASE_DEPTH_MM - LIP.wideMm) / 2 + 0.2
    : TALL.scaleFrom - 0.9 - NUMBER_HEIGHT_MM / 2;
  // Three figures take twenty millimetres; two fit every ten.
  const outer = low ? [50, 60, 70, 80] : [50, 70];
  const middle = low ? [10, 20, 30, 40, 50, 60, 70] : [20, 40, 60];
  return [
    ...outer.flatMap((v) => [
      { x: -v, value: v },
      { x: v, value: v },
    ]),
    ...middle.map((v) => ({ x: v - MIDDLE_ZERO_MM, value: v })),
  ].map(({ x, value }) => ({ x, value: value + way.plus, at }));
}

/** The closed back of the notch, so that no light comes through it. */
function notchHood(): TriangleMesh[] {
  const { halfMm: h, deepMm: d, skinMm: s } = NOTCH;
  const e = 0.02;
  return [
    prism(rect(-h - s, -d - s, h + s, -d), 0, d + s),
    prism(rect(-h - s + e, -d - e, h + s - e, -e), d, d + s - e),
    prism(rect(-h - s + e, -d - e, -h, -e), e, d + e),
    prism(rect(h, -d - e, h + s - e, -e), e, d + e),
  ];
}

/** The part as it prints: the wall's lamp side on y = 0, its middle on x = 0, the base on z = 0. */
export function gaugeMesh(): TriangleMesh {
  const W = GAUGE_WIDTH_MM / 2;
  // The base faces the lamp when the gauge stands the tall way: its windows are given from the corner.
  const base = plate(
    BASE_DEPTH_MM,
    openings(TALL),
    (p) => ({ x: -p.x, y: -p.y, z: 0 }),
    (p) => ({ x: -p.x, y: -p.y, z: BASE_MM }),
  );
  const wall = plate(
    WALL_HEIGHT_MM,
    openings(LOW),
    (p) => ({ x: p.x, y: 0, z: p.y }),
    (p) => ({ x: p.x, y: -WALL_MM, z: p.y }),
  );
  const ribs = RIB.atMm.flatMap((at) =>
    [-at, at].map((x) => {
      const side =
        (dx: number) =>
        (p: Vec2): Vec3 => ({
          x: x + dx,
          y: -WALL_MM + SINK_MM - p.x * RIB.lengthMm,
          z: BASE_MM - SINK_MM + p.y * RIB.lengthMm,
        });
      const corner = [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 0, y: 1 },
      ];
      return outward(cellSolid([corner], side(-RIB.thickMm / 2), side(RIB.thickMm / 2)));
    }),
  );
  const parts: TriangleMesh[] = [
    base,
    wall,
    ...ribs,
    ...notchHood(),
    prism(
      rect(-W + 0.1, -BASE_DEPTH_MM + 0.1, W - 0.1, -BASE_DEPTH_MM + 0.1 + LIP.wideMm),
      0.2,
      LIP.highMm,
    ),
  ];
  for (const m of scaleMarks(LOW))
    for (const [from, to] of m.runs)
      parts.push(
        prism(
          rect(m.x - LINE_MM / 2, -to, m.x + LINE_MM / 2, -from),
          BASE_MM - SINK_MM,
          BASE_MM + (m.ten ? TENS_MM : GAUGE_MARK_MM),
        ),
      );
  for (const n of scaleNumbers(LOW))
    parts.push(
      ...raisedNumber(String(n.value), { x: n.x, y: -n.at }, NUMBER_HEIGHT_MM, BASE_MM, TENS_MM),
    );
  for (const m of scaleMarks(TALL))
    for (const [from, to] of m.runs)
      parts.push(
        onWall(
          prism(
            rect(m.x - LINE_MM / 2, -to, m.x + LINE_MM / 2, -from),
            WALL_MM - SINK_MM,
            WALL_MM + (m.ten ? TENS_MM : GAUGE_MARK_MM),
          ),
        ),
      );
  for (const n of scaleNumbers(TALL))
    parts.push(
      ...raisedNumber(
        String(n.value),
        { x: n.x, y: -n.at },
        NUMBER_HEIGHT_MM,
        WALL_MM,
        TENS_MM,
      ).map(onWall),
    );
  return mergeMeshes(parts);
}
