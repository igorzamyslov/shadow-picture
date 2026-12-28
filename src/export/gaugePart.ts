/**
 * The lamp gauge as one printed part (`src/core/gauge.ts` says how it reads):
 * a flat base with three raised scales, and a wall across its front with the
 * three holes. It prints as it stands, without supports: the holes open
 * downward and sideways behind the wall, so that slanting light gets through,
 * and their tops are level over a few millimetres.
 *
 * On the bed x runs along the wall and the base reaches from it toward −y, so
 * the numbers read upright for somebody at the far end who looks at the lamp.
 */

import {
  GAUGE_BASE_MM,
  GAUGE_HALF_WIDTH_MM,
  GAUGE_MARK_MM,
  type GaugePlan,
  HOLE_OFFSET_MM,
  MIDDLE_HOLE,
  MIDDLE_SCALE,
  NUMBERS_MM,
  OUTER_HOLE,
  OUTER_SCALE,
  SCALE_LIFT_MM,
  STEEPEST,
} from '../core/gauge';
import { type TriangleMesh, mergeMeshes } from '../core/mesh';
import { type Ring } from '../core/types';
import { SINK_MM, cellSolid, prism, raisedNumber, rect } from './raised';

/** Half the wall's width: the outer holes and shadow enough beside them. */
export const WALL_HALF_MM = 38;
/** The front of the base, whole behind the wall. */
const FRONT_MM = 22;
/** Between the scales the base is open, for tape to reach the surface. */
const OPEN = { from: 22, to: 30 } as const;
/** The tab at the front, which points at the lamp and fits the ring's slots. */
export const TAB = { widthMm: 6, lengthMm: 3 } as const;
const RIB = { atMm: 14, thickMm: 1.6, lengthMm: 12 } as const;
/** How far sideways the holes open behind the wall, mm per mm of its thickness. */
const FLARE = 1.6;
/** Every fifth mark, with a number, stands twice as high. */
const TENS_MM = 2 * GAUGE_MARK_MM;
export const NUMBER_HEIGHT_MM = 6;
export const LINE_MM = 1;

const wallThickness = ({ size }: GaugePlan): number => (size.tallMm > 60 ? 2.2 : 1.6);

export function baseCells({ depthMm, scaleFromMm }: GaugePlan): Ring[] {
  const W = GAUGE_HALF_WIDTH_MM;
  // The base is a frame where no spot can fall: on a gauge that stands far from its lamp.
  const start = scaleFromMm - 3 > FRONT_MM + 8 ? scaleFromMm - 3 : FRONT_MM;
  const end = depthMm - NUMBERS_MM;
  const columns = [-W, -WALL_HALF_MM, -OPEN.to, -OPEN.from, OPEN.from, OPEN.to, WALL_HALF_MM, W];
  const rows = [...new Set([0, FRONT_MM, start, end, depthMm])];
  const cells: Ring[] = [];
  for (let r = 0; r + 1 < rows.length; r++) {
    const near = rows[r] ?? 0;
    const far = rows[r + 1] ?? 0;
    for (let c = 0; c + 1 < columns.length; c++) {
      const x0 = columns[c] ?? 0;
      const x1 = columns[c + 1] ?? 0;
      const mid = Math.abs((x0 + x1) / 2);
      const wing = mid > WALL_HALF_MM;
      if (near === 0 && wing) {
        // The front corners, where light never lands, are cut off.
        if (start !== FRONT_MM) continue;
        cells.push(
          x0 < 0
            ? [
                { x: x0, y: -far },
                { x: x1, y: -far },
                { x: x1, y: 0 },
              ]
            : [
                { x: x0, y: -far },
                { x: x1, y: -far },
                { x: x0, y: 0 },
              ],
        );
        continue;
      }
      if (near >= FRONT_MM && far <= end) {
        const rail = mid > OPEN.to && mid < WALL_HALF_MM;
        if (mid > OPEN.from && mid < OPEN.to) continue;
        if (far <= start && !rail) continue;
      }
      cells.push(rect(x0, -far, x1, -near));
    }
  }
  return cells;
}

/** A stretch of the wall with one hole through it. */
function wallBlock(
  x0: number,
  x1: number,
  top: number,
  thick: number,
  hole: { x: number; z: number; widthMm: number; heightMm: number },
): TriangleMesh {
  const xs = [x0, hole.x - hole.widthMm / 2, hole.x + hole.widthMm / 2, x1];
  const zs = [0, hole.z - hole.heightMm / 2, hole.z + hole.heightMm / 2, top];
  const flare = FLARE * thick;
  const farXs = [x0, (xs[1] ?? 0) - flare, (xs[2] ?? 0) + flare, x1];
  const farZs = [0, Math.max(GAUGE_BASE_MM + 1, (zs[1] ?? 0) - STEEPEST * thick), zs[2] ?? 0, top];
  const cells: Ring[] = [];
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) if (i !== 1 || j !== 1) cells.push(rect(i, j, i + 1, j + 1));
  // Cells lie in the wall's face as seen from behind it, the way −y looks.
  return cellSolid(
    cells,
    (p) => ({ x: xs[p.x] ?? 0, y: 0, z: zs[p.y] ?? 0 }),
    (p) => ({ x: farXs[p.x] ?? 0, y: -thick, z: farZs[p.y] ?? 0 }),
  );
}

function wall(plan: GaugePlan): TriangleMesh[] {
  const { outerMm, middleMm, tallMm } = plan.size;
  const thick = wallThickness(plan);
  const outerZ = outerMm + SCALE_LIFT_MM;
  const joint = RIB.atMm;
  // The stretches overlap inside the ribs behind them, and differ by a hair in height.
  const side = (s: 1 | -1): TriangleMesh =>
    wallBlock(
      s > 0 ? joint - 0.4 : -WALL_HALF_MM,
      s > 0 ? WALL_HALF_MM : -joint + 0.4,
      tallMm,
      thick,
      { x: s * HOLE_OFFSET_MM, z: outerZ, ...OUTER_HOLE },
    );
  const ribTop = Math.min(0.55 * outerMm, 45);
  const rib = (s: 1 | -1): TriangleMesh =>
    // A right-angled triangle on edge: up the wall, and down to the base behind it.
    cellSolid(
      [
        [
          { x: 0, y: 0 },
          { x: 1, y: 0 },
          { x: 0, y: 1 },
        ],
      ],
      (p) => ({
        x: s * joint - RIB.thickMm / 2,
        y: -thick + SINK_MM - p.x * RIB.lengthMm,
        z: GAUGE_BASE_MM - SINK_MM + p.y * ribTop,
      }),
      (p) => ({
        x: s * joint + RIB.thickMm / 2,
        y: -thick + SINK_MM - p.x * RIB.lengthMm,
        z: GAUGE_BASE_MM - SINK_MM + p.y * ribTop,
      }),
    );
  return [
    side(-1),
    wallBlock(-joint, joint, tallMm, thick, {
      x: 0,
      z: middleMm + SCALE_LIFT_MM,
      ...MIDDLE_HOLE,
    }),
    side(1),
    ...[rib(-1), rib(1)].map(outward),
  ];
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

export interface ScaleMark {
  /** Where the mark's line is along the wall, mm from the middle. */
  readonly x: number;
  /** What it reads. */
  readonly value: number;
  readonly numbered: boolean;
  /** Its start and end behind the wall's lamp side. */
  readonly from: number;
  readonly to: number;
}

/** Every line of the three scales: one for each even millimetre, a number at each ten. */
export function scaleMarks({ depthMm, scaleFromMm }: GaugePlan): ScaleMark[] {
  const out: ScaleMark[] = [];
  const end = depthMm - NUMBERS_MM;
  const framed = scaleFromMm - 3 > FRONT_MM + 8;
  const add = (x: number, value: number, from: number): void => {
    const numbered = value % 10 === 0;
    out.push({ x, value, numbered, from, to: end + (numbered ? 1 : 0) });
  };
  const slope = FRONT_MM / (GAUGE_HALF_WIDTH_MM - WALL_HALF_MM);
  for (let v = Math.ceil(OUTER_SCALE.min / 2) * 2; v <= OUTER_SCALE.max; v += 2) {
    const edge = framed ? 0 : (v + 1 - WALL_HALF_MM) * slope + 1;
    const from = Math.max(scaleFromMm, edge);
    add(-v, v, from);
    add(v, v, from);
  }
  const half = (MIDDLE_SCALE.max - MIDDLE_SCALE.min) / 2;
  for (let v: number = MIDDLE_SCALE.min; v <= MIDDLE_SCALE.max; v += 2)
    add(v - half, v, scaleFromMm);
  return out;
}

/** The gauge in its own frame: the wall's lamp side on y = 0, its middle on x = 0, base on z = 0. */
export function gaugeMesh(plan: GaugePlan): TriangleMesh {
  const top = GAUGE_BASE_MM;
  const parts: TriangleMesh[] = [
    cellSolid(
      baseCells(plan),
      (p) => ({ ...p, z: 0 }),
      (p) => ({ ...p, z: top }),
    ),
    ...wall(plan),
    prism(rect(-TAB.widthMm / 2, -1, TAB.widthMm / 2, TAB.lengthMm), 0, top - 0.01),
  ];
  for (const m of scaleMarks(plan)) {
    const rise = m.numbered ? TENS_MM : GAUGE_MARK_MM;
    parts.push(
      prism(rect(m.x - LINE_MM / 2, -m.to, m.x + LINE_MM / 2, -m.from), top - SINK_MM, top + rise),
    );
    if (m.numbered)
      parts.push(
        ...raisedNumber(
          String(m.value),
          { x: m.x, y: -(plan.depthMm - 1.2 - NUMBER_HEIGHT_MM / 2) },
          NUMBER_HEIGHT_MM,
          top,
          TENS_MM,
        ),
      );
  }
  // Behind the wall: an arrow at the lamp, and the number of the size.
  parts.push(
    prism(
      [
        { x: -9, y: -10 },
        { x: -2, y: -10 },
        { x: -5.5, y: -4 },
      ],
      top - SINK_MM,
      top + TENS_MM,
    ),
    ...raisedNumber(String(plan.size.number), { x: 5, y: -7.5 }, 8, top, TENS_MM),
  );
  return mergeMeshes(parts);
}
