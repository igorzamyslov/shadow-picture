/**
 * What the template shows, once, in board coordinates (mm, +y up): the board's
 * outline, the blocks with their numbers and marks, the lamp hole, the "up"
 * line and the gauge with its ruler. `template.svg`, `template.pdf` and the
 * overview in the guide all draw this same list, so they cannot disagree.
 */

import { area, bounds, centroid, pointInRing, ringDistance } from '../core/polygon';
import { type Assembly, type Ring, type Scene, type Vec2 } from '../core/types';
import { type GnomonSpec, gnomonFootprints, shadowTipRadius } from './gnomon';
import { type OrientationMark } from './parts';
import { referencePoints } from './placement';
import { type Mounting } from './template';

export interface Pen {
  readonly width: number;
  /** 0 black … 1 white. */
  readonly grey?: number;
  readonly dash?: readonly [number, number];
}

export type Shape =
  | { readonly kind: 'ring'; readonly ring: Ring; readonly pen: Pen }
  | {
      readonly kind: 'line';
      readonly a: Vec2;
      readonly b: Vec2;
      readonly pen: Pen;
      readonly cls?: string;
    }
  | {
      readonly kind: 'circle';
      readonly c: Vec2;
      readonly r: number;
      readonly pen: Pen;
      readonly filled?: boolean;
      readonly cls?: string;
    }
  | {
      readonly kind: 'text';
      /** Baseline, at the text's middle. */
      readonly at: Vec2;
      readonly size: number;
      readonly text: string;
      readonly grey?: number;
      readonly cls?: string;
    };

export interface Group {
  readonly id: string;
  readonly shapes: readonly Shape[];
}

const TICK_MM = 3;
/** The gauge label sits this far past the end of its ruler, clear of the cluster. */
const GAUGE_LABEL_GAP_MM = 6;
const GROOVE_DOT_MM = 0.6;
const FAR_CORNER_RING_MM = 1;
/** The least size of a number on the template: its digits stand 2.5 mm high. */
export const MIN_NUMBER_MM = 3.6;

/** Distance from the lamp along `angle` to the board edge. */
export function rayToBoardEdge(scene: Scene, angle: number): number {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const { width, height } = scene.board;
  const tx =
    c > 1e-9
      ? (width / 2 - scene.lamp.x) / c
      : c < -1e-9
        ? (-width / 2 - scene.lamp.x) / c
        : Infinity;
  const ty =
    s > 1e-9
      ? (height / 2 - scene.lamp.y) / s
      : s < -1e-9
        ? (-height / 2 - scene.lamp.y) / s
        : Infinity;
  return Math.min(tx, ty);
}

/** Length of the printed ruler: past the expected shadow tip with room to spare. */
function rulerLength(scene: Scene, spec: GnomonSpec): number {
  const tip = shadowTipRadius(spec, scene.lamp.heightMm);
  return Math.max(spec.radiusMm + 30, Math.min(2.5 * spec.radiusMm + tip, tip * 1.5));
}

/**
 * Direction for the gnomon and its ruler: on the board, clear of as many
 * footprints as possible so the marks stay legible.
 */
export function chooseGnomonAngle(assembly: Assembly, spec: GnomonSpec): number {
  const scene = assembly.scene;
  const length = rulerLength(scene, spec);
  let best = 0;
  let bestScore = Infinity;
  for (let k = 0; k < 24; k++) {
    const angle = (k * Math.PI) / 12;
    const room = rayToBoardEdge(scene, angle);
    const { foot } = gnomonFootprints(scene, spec, angle);
    let score = room >= length ? 0 : room >= spec.radiusMm + 10 ? 1000 : 1e6;
    // Straight up is taken by the "up" line, unless nothing else is as clear.
    if (k === 6) score += 0.5;
    for (const piece of assembly.pieces) {
      if (ringDistance(foot, piece.footprint) < 2) score += 10;
      for (let r = spec.radiusMm; r <= Math.min(room, length); r += 2) {
        const p = { x: scene.lamp.x + r * Math.cos(angle), y: scene.lamp.y + r * Math.sin(angle) };
        if (pointInRing(piece.footprint, p)) {
          score += 1;
          break;
        }
      }
    }
    if (score < bestScore) {
      bestScore = score;
      best = angle;
    }
  }
  return best;
}

export interface DrawingInput {
  readonly assembly: Assembly;
  /** Footprints as printed, with the groove. */
  readonly footprints: ReadonlyMap<number, Ring>;
  readonly marks: ReadonlyMap<number, OrientationMark | null>;
  readonly gnomon: { readonly spec: GnomonSpec; readonly angle: number };
  readonly holderDiameterMm: number;
  readonly mounting: Mounting;
  /** Say on the sheet which blocks have no groove; off when grooves are switched off. */
  readonly flagNoGroove: boolean;
}

function boardGroup({ scene }: Assembly): Group {
  const w = scene.board.width / 2;
  const h = scene.board.height / 2;
  const ring = [
    { x: -w, y: -h },
    { x: w, y: -h },
    { x: w, y: h },
    { x: -w, y: h },
  ];
  return { id: 'board', shapes: [{ kind: 'ring', ring, pen: { width: 0.4 } }] };
}

function blockGroups(input: DrawingInput): Group[] {
  const { scene, pieces } = input.assembly;
  return pieces.map((piece) => {
    const mark = input.marks.get(piece.id) ?? null;
    const c = centroid(piece.footprint);
    const bb = bounds(piece.footprint);
    const size = Math.max(
      MIN_NUMBER_MM,
      Math.min(5, Math.sqrt(area(piece.footprint)) / 4, (bb.maxX - bb.minX) / 3),
    );
    const shapes: Shape[] = [
      {
        kind: 'ring',
        ring: input.footprints.get(piece.id) ?? piece.footprint,
        pen: { width: 0.2 },
      },
    ];
    if (mark) {
      const { point, outward } = mark;
      shapes.push({
        kind: 'line',
        a: point,
        b: { x: point.x + outward.x * TICK_MM, y: point.y + outward.y * TICK_MM },
        pen: { width: 0.35 },
        cls: 'orientation',
      });
    }
    shapes.push({
      kind: 'text',
      at: { x: c.x, y: c.y - size * 0.35 },
      size,
      text: String(piece.id),
    });
    if (!mark && input.flagNoGroove) {
      // No lamp-side groove could be cut: say so on the sheet, where the builder looks.
      shapes.push({
        kind: 'text',
        at: { x: c.x, y: c.y - size * 1.4 },
        size: MIN_NUMBER_MM,
        text: 'no groove: match outline',
        cls: 'no-groove',
      });
    }
    // The two points of the placement table: a dot and a ring.
    const ref = referencePoints(scene, piece.footprint, mark);
    shapes.push(
      {
        kind: 'circle',
        c: ref.at,
        r: GROOVE_DOT_MM,
        pen: { width: 0.2 },
        filled: true,
        cls: 'reference',
      },
      {
        kind: 'circle',
        c: ref.farCorner,
        r: FAR_CORNER_RING_MM,
        pen: { width: 0.2 },
        cls: 'far-corner',
      },
    );
    return { id: `piece-${String(piece.id)}`, shapes };
  });
}

function lampGroup(input: DrawingInput): Group {
  const { lamp } = input.assembly.scene;
  const hr = input.holderDiameterMm / 2;
  const pen: Pen = { width: 0.15 };
  const size = Math.min(8, Math.max(MIN_NUMBER_MM, hr / 5));
  const label = (sx: number, sy: number, text: string): Shape => ({
    kind: 'text',
    at: { x: lamp.x + sx * hr * 0.42, y: lamp.y + sy * hr * 0.32 - size * 0.35 },
    size,
    text,
  });
  return {
    id: 'lamp-hole',
    shapes: [
      { kind: 'circle', c: { x: lamp.x, y: lamp.y }, r: hr, pen: { width: 0.3 } },
      {
        kind: 'line',
        a: { x: lamp.x - hr - 4, y: lamp.y },
        b: { x: lamp.x + hr + 4, y: lamp.y },
        pen,
      },
      {
        kind: 'line',
        a: { x: lamp.x, y: lamp.y - hr - 4 },
        b: { x: lamp.x, y: lamp.y + hr + 4 },
        pen,
      },
      // Inside the hole, between the arms of the cross: outside it there are blocks.
      label(-1, 1, 'lamp'),
      label(1, 1, input.mounting === 'board' ? 'hole' : 'fitting'),
      label(-1, -1, `Ø${String(input.holderDiameterMm)}`),
      label(1, -1, 'mm'),
    ],
  };
}

/** The line angles are counted from: straight up from the lamp, past the blocks. */
function upGroup(input: DrawingInput): Group {
  const { scene, pieces } = input.assembly;
  const { x, y } = scene.lamp;
  const from = y + input.holderDiameterMm / 2 + 4;
  const top = Math.max(from + 15, ...pieces.map((p) => bounds(p.footprint).maxY + 12));
  const end = Math.min(top, scene.board.height / 2 - 6);
  const pen: Pen = { width: 0.2, grey: 0.45 };
  return {
    id: 'up',
    shapes: [
      { kind: 'line', a: { x, y: from }, b: { x, y: end }, pen: { ...pen, dash: [4, 2] } },
      { kind: 'line', a: { x: x - 2, y: end - 4 }, b: { x, y: end }, pen },
      { kind: 'line', a: { x: x + 2, y: end - 4 }, b: { x, y: end }, pen },
      { kind: 'text', at: { x: x + 7, y: end - 3 }, size: 4, text: 'UP' },
    ],
  };
}

function gaugeGroups(input: DrawingInput): Group[] {
  const { scene } = input.assembly;
  const { lamp } = scene;
  const { spec, angle } = input.gnomon;
  const fp = gnomonFootprints(scene, spec, angle);
  const length = Math.min(rulerLength(scene, spec), rayToBoardEdge(scene, angle));
  const dir = { x: Math.cos(angle), y: Math.sin(angle) };
  const at = (r: number, v = 0): Vec2 => ({
    x: lamp.x + dir.x * r - dir.y * v,
    y: lamp.y + dir.y * r + dir.x * v,
  });
  const dashed: Pen = { width: 0.2, grey: 0.33, dash: [1.5, 1] };
  const pen: Pen = { width: 0.15, grey: 0.33 };
  const ruler: Shape[] = [{ kind: 'line', a: at(spec.radiusMm), b: at(length), pen }];
  for (let r = Math.ceil(spec.radiusMm / 5) * 5; r <= length; r += 5) {
    const major = r % 10 === 0;
    const half = major ? 2 : 1;
    ruler.push({ kind: 'line', a: at(r, -half), b: at(r, half), pen });
    if (major && r > spec.radiusMm + 5) {
      ruler.push({ kind: 'text', at: at(r, 6), size: MIN_NUMBER_MM, text: String(r), grey: 0.33 });
    }
  }
  ruler.push({
    kind: 'text',
    at: at(length + GAUGE_LABEL_GAP_MM),
    size: 2.5,
    text: 'lamp-height gauge; ruler in mm from the lamp',
    grey: 0.33,
  });
  return [
    {
      id: 'gnomon',
      shapes: [
        { kind: 'ring', ring: fp.foot, pen: dashed },
        { kind: 'ring', ring: fp.post, pen: dashed },
      ],
    },
    { id: 'gnomon-ruler', shapes: ruler },
  ];
}

export function templateDrawing(input: DrawingInput): Group[] {
  return [
    // A wall has no edges to line up with.
    ...(input.mounting === 'board' ? [boardGroup(input.assembly)] : []),
    ...blockGroups(input),
    lampGroup(input),
    upGroup(input),
    ...gaugeGroups(input),
  ];
}
