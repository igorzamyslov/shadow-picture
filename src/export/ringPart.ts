/**
 * The centre ring: what a wall or a ceiling has in place of a middle to put a
 * pin in. The fitting covers it, and need not even be centred on the bulb.
 *
 * A flat square with a round rim lies round the fitting, in halves, or in more
 * parts where the bed is small, so that it goes on with the lamp in place. Each
 * side has a tab in its middle for the notch in the gauge, whichever way that
 * stands: with the gauge against a side, its outer spots read the
 * same only when the middle of the ring is on the line from the gauge to the
 * light. True on two sides that meet, the ring is round the light itself. From
 * then on its rim stands in for the middle: a loop of string round it pulls
 * straight out from there, a tape hooks on it, and it carries the degrees.
 *
 * Frame: the middle of the ring at the origin, +y is up in the picture.
 */

import { type CentreRing, TAB, ringEdge } from '../core/centreRing';
import { type TriangleMesh, mergeMeshes, prismMesh } from '../core/mesh';
import { type Ring, type Vec2 } from '../core/types';
import { SINK_MM, numberWidth, prism, raisedNumber } from './raised';

export const PLATE_MM = 1.6;
/** The rim's top over the surface: enough to hold a string and the end of a tape. */
const RIM_TOP_MM = 6;
/** Kept open between the parts, so that they close even if they print a little large. */
const JOINT_MM = 0.2;
const TICK_RISE_MM = 0.6;
const DEGREES_MM = 4.6;
const DEGREES_STROKE_MM = 0.9;

/** Clockwise from up. */
const towards = (deg: number, r: number): Vec2 => {
  const a = (deg * Math.PI) / 180;
  return { x: r * Math.sin(a), y: r * Math.cos(a) };
};

const mod360 = (deg: number): number => ((deg % 360) + 360) % 360;

/** The joint a part starts at and the angle it takes, degrees clockwise. */
function partSpan({ joints }: CentreRing, part: number): { from: number; span: number } {
  const from = joints[part] ?? 0;
  return { from, span: mod360((joints[(part + 1) % joints.length] ?? 0) - from) };
}

/** The ring's outline seen from above, with its tabs, clockwise from up. */
export function ringOutline({ halfMm: h }: CentreRing): Ring {
  const w = TAB.widthMm / 2;
  const d = h + TAB.lengthMm;
  return [0, 90, 180, 270].flatMap((deg) =>
    [
      { x: -w, y: h },
      { x: -w, y: d },
      { x: w, y: d },
      { x: w, y: h },
      { x: h, y: h },
    ].map(({ x, y }) => {
      const a = (deg * Math.PI) / 180;
      const [cos, sin] = [Math.round(Math.cos(a)), Math.round(Math.sin(a))];
      return { x: x * cos + y * sin, y: y * cos - x * sin };
    }),
  );
}

const degreesOf = (p: Vec2): number => mod360((Math.atan2(p.x, p.y) * 180) / Math.PI);

/** One part of the flat square, half a joint's gap off the next one at either end. */
function partPlate(ring: CentreRing, part: number): Ring {
  const { from, span } = partSpan(ring, part);
  const lean = (r: number): number => (Math.asin(JOINT_MM / 2 / r) * 180) / Math.PI;
  /** Where the joint's side meets the straight edge: at this angle, moved half a gap over. */
  const onEdge = (deg: number, turn: 1 | -1): Vec2 => {
    const at = deg + turn * lean(ringEdge(ring, deg));
    return towards(at, ringEdge(ring, at));
  };
  const corners = ringOutline(ring)
    .map((p) => ({ p, deg: mod360(degreesOf(p) - from) }))
    .filter(({ deg }) => deg > 0.5 && deg < span - 0.5)
    .sort((a, b) => a.deg - b.deg);
  const steps = 60;
  const l = lean(ring.innerMm);
  const arc = Array.from({ length: steps + 1 }, (_, i) =>
    towards(from + l + ((span - 2 * l) * i) / steps, ring.innerMm),
  );
  return [onEdge(from, 1), ...corners.map(({ p }) => p), onEdge(from + span, -1), ...arc.reverse()];
}

function partRim(ring: CentreRing, part: number): TriangleMesh {
  const { innerMm, rimMm } = ring;
  const { from, span } = partSpan(ring, part);
  const lean = (Math.asin(JOINT_MM / innerMm) * 180) / Math.PI;
  const steps = 60;
  const arc = (r: number): Vec2[] =>
    Array.from({ length: steps + 1 }, (_, i) =>
      towards(from + lean + ((span - 2 * lean) * i) / steps, r),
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

/** One part of the ring, from its joint on clockwise. The one with the upper right corner has the arrow. */
export function ringPartMesh(ring: CentreRing, part: number): TriangleMesh {
  const { from: start, span } = partSpan(ring, part);
  const mine = (deg: number): boolean => {
    const d = mod360(deg - start);
    return d > 1 && d < span - 1;
  };
  const top = PLATE_MM;
  const parts = [prismMesh(partPlate(ring, part), top), partRim(ring, part)];
  for (let deg = 0; deg < 360; deg += 5) {
    // The tabs mark up, right, down and left themselves.
    const tab = (Math.atan(TAB.widthMm / ring.rimMm) * 180) / Math.PI;
    const offTab = Math.min(deg % 90, 90 - (deg % 90));
    if (!mine(deg) || offTab < tab) continue;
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
    if (at)
      parts.push(
        ...raisedNumber(String(deg), at, DEGREES_MM, top, TICK_RISE_MM, DEGREES_STROKE_MM),
      );
  }
  if (mine(45)) {
    // Up: an arrow in the corner, pointing the way of the picture's top.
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
    const clear = ring.joints.every((joint) => {
      const out = towards(joint, 1);
      const across = Math.abs(at.x * out.y - at.y * out.x);
      const along = at.x * out.x + at.y * out.y;
      return along < 0 || across >= w * Math.abs(out.y) + h * Math.abs(out.x);
    });
    return onPlate && clear ? at : null;
  }
  return null;
}
