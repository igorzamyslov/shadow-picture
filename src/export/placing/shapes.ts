/** What the base and the stencil have in common: strips, arrows, numbers, and the outline of a section. */

import { type Bounds, bounds, isConvex, toCounterClockwise } from '../../core/polygon';
import { type Ring, type Vec2 } from '../../core/types';
import { numberCells, numberWidth, rect } from '../raised';
import { type Field, anyOf, convexField } from './field';
import {
  BED_EDGE_MM,
  COLLAR_MM,
  HUB_REACH_MM,
  type MarkLine,
  type PlacingPlan,
  STANDS_OUT_MM,
} from './plan';
import { type Link } from './sections';

export const add = (p: Vec2, d: Vec2, k = 1): Vec2 => ({ x: p.x + d.x * k, y: p.y + d.y * k });
export const middle = (a: Vec2, b: Vec2): Vec2 => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
export function unit(a: Vec2, b: Vec2): Vec2 {
  const l = Math.hypot(b.x - a.x, b.y - a.y);
  return l < 1e-9 ? { x: 1, y: 0 } : { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
}

/**
 * The middle and the size of a section as it lies on the bed: its blocks and what
 * stands out past them, the strips it is printed with, the blocks a stencil goes
 * round, and `more`. `planPlacing` sees to it that this is no larger than the bed.
 */
export function sectionExtent(
  plan: PlacingPlan,
  section: number,
  more: readonly Vec2[] = [],
): Bounds {
  const { blocks } = plan.input;
  const own = plan.sections[section];
  const out = STANDS_OUT_MM[plan.way];
  const ringsOf = (ids: readonly number[]): Vec2[] => ids.flatMap((i) => blocks[i]?.ring ?? []);
  const grown = (points: readonly Vec2[], by: number): Vec2[] => {
    if (points.length === 0) return [];
    const b = bounds(points);
    return [
      { x: b.minX - by, y: b.minY - by },
      { x: b.maxX + by, y: b.maxY + by },
    ];
  };
  const strips = plan.strips.filter((l) => stripOwner(plan, l) === section);
  return bounds([
    ...grown(ringsOf(own?.blocks ?? []), out),
    ...grown(ringsOf(own?.holds ?? []), COLLAR_MM),
    ...strips.flatMap((l) => [l.from, l.to]),
    ...more,
  ]);
}

/** The part of the board that lies over the bed, less its margin, with this extent in its middle. */
export function bedBox({ input: { bed } }: PlacingPlan, extent: Bounds): Bounds {
  const [x, y] = [(extent.minX + extent.maxX) / 2, (extent.minY + extent.maxY) / 2];
  const [w, d] = [bed.width / 2 - BED_EDGE_MM, bed.depth / 2 - BED_EDGE_MM];
  return { minX: x - w, maxX: x + w, minY: y - d, maxY: y + d };
}

/** Where to look for the outline of a section: what `bedBox` leaves of `extent` and a little round it. */
export function searchBox(extent: Bounds, bed: Bounds): Bounds {
  const by = HUB_REACH_MM + 2;
  return {
    minX: Math.max(bed.minX, extent.minX - by) - 1,
    maxX: Math.min(bed.maxX, extent.maxX + by) + 1,
    minY: Math.max(bed.minY, extent.minY - by) - 1,
    maxY: Math.min(bed.maxY, extent.maxY + by) + 1,
  };
}

export const boxField =
  (b: Bounds): Field =>
  (p) =>
    Math.max(b.minX - p.x, p.x - b.maxX, b.minY - p.y, p.y - b.maxY);

export interface Arrow {
  /** Its point, on the line. */
  readonly tip: Vec2;
  /** The way it points, away from the section it stands on. */
  readonly dir: Vec2;
  /** Which of the plan's lines it points along. */
  readonly line: number;
}

/** Where `shape` ends on each line with at least `clearMm` of the line to be seen past it. */
export function arrowsOn(
  shape: Field,
  lines: readonly MarkLine[],
  reachMm: number,
  standMm: number,
  clearMm: number,
): Arrow[] {
  const step = 0.25;
  return lines.flatMap(({ at, dir }, line) => {
    const n = Math.ceil(reachMm / step);
    const on = Array.from(
      { length: 2 * n + 1 },
      (_, i) => shape(add(at, dir, (i - n) * step)) <= 0,
    );
    const clear = Math.ceil(clearMm / step);
    return on.flatMap((here, i) =>
      here
        ? [1, -1].flatMap((way) => {
            for (let k = 1; k <= clear; k++) if (on[i + way * k]) return [];
            const out = { x: dir.x * way, y: dir.y * way };
            return [{ tip: add(add(at, dir, (i - n) * step), out, standMm), dir: out, line }];
          })
        : [],
    );
  });
}

/** Something on a section that is set by eye over its counterpart: a line, or the opening. */
export interface Mark {
  readonly at: Vec2;
  /** Which line; null for the opening round the lamp, which fixes both ways. */
  readonly line: number | null;
}

/** A triangle whose point is the arrow's tip. */
export function arrowRing({ tip, dir }: Arrow, longMm: number, wideMm: number): Ring {
  const back = add(tip, dir, -longMm);
  const side = { x: -dir.y, y: dir.x };
  return toCounterClockwise([tip, add(back, side, wideMm / 2), add(back, side, -wideMm / 2)]);
}

export const isCross = (plan: PlacingPlan, l: Link): boolean =>
  plan.sectionOf[l.a] !== plan.sectionOf[l.b];

/**
 * The section a strip is printed with. A base's goes with the one put down first,
 * and its end lies under a block of the next; a stencil's with the later one, and
 * its end goes round a block that stands already.
 */
export function stripOwner(plan: PlacingPlan, l: Link): number {
  const [a, b] = [plan.sectionOf[l.a] ?? 0, plan.sectionOf[l.b] ?? 0];
  return plan.way === 'base' ? Math.min(a, b) : Math.max(a, b);
}

/** Numbers that read as another number upside down need a line under them. */
const turnsIntoAnother = (text: string): boolean => {
  if (!/^[0689]+$/.test(text)) return false;
  const turned = text
    .split('')
    .reverse()
    .map((d) => ({ '6': '9', '9': '6' })[d] ?? d)
    .join('');
  return turned !== text;
};

export interface Label {
  readonly text: string;
  readonly at: Vec2;
  readonly heightMm: number;
  /** Counter-clockwise, radians. */
  readonly turn: number;
}

export const strokeFor = (heightMm: number): number =>
  Math.max(0.8, Math.min(1.2, 0.17 * heightMm));

/** The box a number takes, before it is turned: half its width and half its height. */
export const labelHalf = (text: string, heightMm: number): Vec2 => ({
  x: numberWidth(text, heightMm) / 2,
  y: heightMm / 2 + (turnsIntoAnother(text) ? 1 : 0),
});

/**
 * The outlines of a number's strokes, each a set of cells that meet along whole edges.
 * `mirrored` is for a face that is looked at from below.
 */
export function labelStrokes({ text, at, heightMm, turn }: Label, mirrored: boolean): Ring[][] {
  const stroke = strokeFor(heightMm);
  const strokes = numberCells(text, { x: 0, y: 0 }, heightMm, stroke);
  if (turnsIntoAnother(text)) {
    const w = numberWidth(text, heightMm) / 2;
    const y = -heightMm / 2 - 1.2;
    strokes.push([rect(-w, y - 0.4, w, y + 0.4)]);
  }
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  return strokes.map((cells) =>
    cells.map((cell) =>
      toCounterClockwise(
        cell.map((p) => {
          const x = mirrored ? -p.x : p.x;
          return { x: at.x + x * c - p.y * s, y: at.y + x * s + p.y * c };
        }),
      ),
    ),
  );
}

export const cellsField = (cells: readonly Ring[]): Field =>
  anyOf(cells.filter((c) => c.length >= 3 && isConvex(c)).map(convexField));

/** Points round and in a label's box, to see whether it has room. */
export function labelProbes({ text, at, heightMm, turn }: Label): Vec2[] {
  const h = labelHalf(text, heightMm);
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  const steps = [-1, -0.5, 0, 0.5, 1];
  return steps.flatMap((i) =>
    steps.map((j) => {
      const [x, y] = [i * h.x, j * h.y];
      return { x: at.x + x * c - y * s, y: at.y + x * s + y * c };
    }),
  );
}

/** The spot with the most room for a number, nearest to `toward` among those with enough. */
export function placeLabel(
  text: string,
  heights: readonly number[],
  /** Positive where a number may not be; how far, in mm, where it may. */
  blocked: Field,
  box: Bounds,
  options: {
    readonly turns?: readonly number[];
    readonly toward: Vec2;
    readonly stepMm: number;
    readonly marginMm: number;
  },
): Label | null {
  const { turns = [0], toward, stepMm, marginMm } = options;
  for (const heightMm of heights) {
    let best: { label: Label; away: number } | null = null;
    for (let x = box.minX; x <= box.maxX; x += stepMm)
      for (let y = box.minY; y <= box.maxY; y += stepMm) {
        const at = { x, y };
        const away = Math.hypot(x - toward.x, y - toward.y);
        if (best && away >= best.away) continue;
        if (blocked(at) > -marginMm) continue;
        const turn = turns.find((t) =>
          labelProbes({ text, at, heightMm, turn: t }).every((p) => blocked(p) <= -marginMm),
        );
        if (turn !== undefined) best = { label: { text, at, heightMm, turn }, away };
      }
    if (best) return best.label;
  }
  return null;
}

/** The opening as a mark of a section that has a block this near to it. */
export function openingMark(plan: PlacingPlan, section: number, reachMm: number): Mark[] {
  const { blocks, lamp, openingMm } = plan.input;
  const near = (plan.sections[section]?.blocks ?? []).some((i) =>
    (blocks[i]?.ring ?? []).some(
      (q) => Math.hypot(q.x - lamp.x, q.y - lamp.y) < openingMm + reachMm - 1,
    ),
  );
  return near ? [{ at: lamp, line: null }] : [];
}
