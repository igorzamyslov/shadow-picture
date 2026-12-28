/**
 * The centre ring: what a wall or a ceiling has in place of a middle to put a
 * pin in. The fitting covers it, and need not even be centred on the bulb.
 *
 * A flat square with a round rim lies round the fitting, in two halves so that
 * it goes on with the lamp in place. Each side has a slot in its middle for
 * the gauge's tab: with the gauge against a side, its outer spots read the
 * same only when the middle of the ring is on the line from the gauge to the
 * light. True on two sides that meet, the ring is round the light itself. From
 * then on its rim stands in for the middle: a loop of string round it pulls
 * straight out from there, a tape hooks on it, and it carries the degrees.
 *
 * Frame: the middle of the ring at the origin, +y is up in the picture.
 */

import { type CentreRing, ringEdge } from '../core/centreRing';
import { type TriangleMesh, mergeMeshes, prismMesh } from '../core/mesh';
import { type Ring, type Vec2 } from '../core/types';
import { TAB } from './gaugePart';
import { SINK_MM, numberWidth, prism, raisedNumber } from './raised';

export const PLATE_MM = 1.6;
/** The rim's top over the surface: enough to hold a string and the end of a tape. */
const RIM_TOP_MM = 6;
/** The tab goes in with this much play in all. */
const SLOT_PLAY_MM = 0.4;
const SLOT_DEPTH_MM = TAB.lengthMm + 0.4;
/** Kept open between the halves, so that they close even if they print a little large. */
const JOINT_MM = 0.2;
const TICK_RISE_MM = 0.6;
const DEGREES_MM = 4.4;

/** Clockwise from up. */
const towards = (deg: number, r: number): Vec2 => {
  const a = (deg * Math.PI) / 180;
  return { x: r * Math.sin(a), y: r * Math.cos(a) };
};

/** The upper right half; the other is this one turned half round. */
function halfPlate({ halfMm: h, innerMm }: CentreRing, turned: boolean): Ring {
  const w = (TAB.widthMm + SLOT_PLAY_MM) / 2;
  const d = h - SLOT_DEPTH_MM;
  const g = JOINT_MM / Math.SQRT2;
  // The joint runs from the upper left corner to the lower right, half its gap off this half.
  const lean = (Math.asin(JOINT_MM / 2 / innerMm) * 180) / Math.PI;
  const arc: Vec2[] = [];
  const steps = 60;
  for (let i = 0; i <= steps; i++)
    arc.push(towards(-45 + lean + ((180 - 2 * lean) * i) / steps, innerMm));
  const outline = [
    { x: h, y: -h + g },
    { x: h, y: -w },
    { x: d, y: -w },
    { x: d, y: w },
    { x: h, y: w },
    { x: h, y: h },
    { x: w, y: h },
    { x: w, y: d },
    { x: -w, y: d },
    { x: -w, y: h },
    { x: -h + g, y: h },
    ...arc,
  ];
  return turned ? outline.map(({ x, y }) => ({ x: -x, y: -y })) : outline;
}

function halfRim({ innerMm, rimMm }: CentreRing, turned: boolean): TriangleMesh {
  const at = turned ? 135 : -45;
  const lean = (Math.asin(JOINT_MM / innerMm) * 180) / Math.PI;
  const steps = 60;
  const arc = (r: number): Vec2[] =>
    Array.from({ length: steps + 1 }, (_, i) =>
      towards(at + lean + ((180 - 2 * lean) * i) / steps, r),
    );
  // A hair off the plate's own edge, so that the two solids share none.
  return prismMesh([...arc(rimMm), ...arc(innerMm + 0.02).reverse()], RIM_TOP_MM);
}

/** The angles with a number on the ring: in each eighth of it the roundest one there is room for. */
export function numberedAngles(ring: CentreRing): number[] {
  return [0, 90, 180, 270].flatMap((quarter) =>
    [
      [30, 40, 20],
      [60, 50, 70],
    ].flatMap((choices) => {
      const deg = choices.map((c) => quarter + c).find((c) => numberSpot(ring, c) !== null);
      return deg === undefined ? [] : [deg];
    }),
  );
}

/** One half of the ring; half 1 has the arrow that goes up. */
export function ringHalfMesh(ring: CentreRing, half: 1 | 2): TriangleMesh {
  const turned = half === 2;
  const mine = (deg: number): boolean => {
    const from = turned ? 135 : -45;
    const d = (((deg - from) % 360) + 360) % 360;
    return d > 2 && d < 178;
  };
  const top = PLATE_MM;
  const parts = [prismMesh(halfPlate(ring, turned), top), halfRim(ring, turned)];
  for (let deg = 0; deg < 360; deg += 5) {
    // The slots mark up, right, down and left themselves.
    const slot = (Math.atan(TAB.widthMm / ring.rimMm) * 180) / Math.PI;
    const offSlot = Math.min(deg % 90, 90 - (deg % 90));
    if (!mine(deg) || offSlot < slot) continue;
    const from = ring.rimMm - SINK_MM;
    const to = Math.min(ring.rimMm + (deg % 10 === 0 ? 4 : 2.2), ringEdge(ring, deg) - 0.4);
    const a = towards(deg, from);
    const b = towards(deg, to);
    const side = towards(deg + 90, 0.4);
    parts.push(
      prism(
        [
          { x: a.x - side.x, y: a.y - side.y },
          { x: b.x - side.x, y: b.y - side.y },
          { x: b.x + side.x, y: b.y + side.y },
          { x: a.x + side.x, y: a.y + side.y },
        ],
        top - SINK_MM,
        top + TICK_RISE_MM,
      ),
    );
  }
  for (const deg of numberedAngles(ring)) {
    if (!mine(deg)) continue;
    const at = numberSpot(ring, deg);
    if (at) parts.push(...raisedNumber(String(deg), at, DEGREES_MM, top, TICK_RISE_MM));
  }
  if (!turned) {
    // Up: an arrow in the corner beside the slot, pointing the way of the picture's top.
    const x = ring.halfMm - 7;
    const y = ring.halfMm - 9;
    parts.push(
      prism(
        [
          { x: x - 4, y },
          { x: x + 4, y },
          { x, y: y + 7 },
        ],
        top - SINK_MM,
        top + TICK_RISE_MM,
      ),
    );
  }
  return mergeMeshes(parts);
}

/** Where an angle's number fits between its line and the edge, or null on a small ring. */
export function numberSpot(ring: CentreRing, deg: number): Vec2 | null {
  const w = numberWidth(String(deg), DEGREES_MM) / 2 + 0.6;
  const h = DEGREES_MM / 2 + 0.6;
  for (let r = ring.rimMm + 4; r < 2 * ring.halfMm; r += 0.5) {
    const at = towards(deg, r);
    const near = Math.hypot(Math.max(0, Math.abs(at.x) - w), Math.max(0, Math.abs(at.y) - h));
    if (near < ring.rimMm + 4.4) continue;
    const onPlate = Math.abs(at.x) + w <= ring.halfMm && Math.abs(at.y) + h <= ring.halfMm;
    // The halves meet along the line from the upper left corner to the lower right.
    return onPlate && Math.abs(at.x + at.y) >= w + h ? at : null;
  }
  return null;
}
