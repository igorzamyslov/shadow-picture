/**
 * Where every block goes, as angles and distances from the lamp.
 *
 * A picture several metres across cannot be marked through paper, but it can
 * be marked with a string from the middle of the lamp. Two points fix a block
 * completely, place and turn, so each gets two:
 *
 * - the *groove point*: where the groove meets the wall facing the lamp (a
 *   block without a groove uses its corner nearest the lamp);
 * - the *far corner*: the corner farthest from that point.
 *
 * Both are marked on the template and on the plate maps. Angles are degrees
 * clockwise from the "up" line, seen facing the surface, so a wall and a
 * ceiling read the same way as a board on a table.
 */

import { type Assembly, type Ring, type Scene, type Vec2 } from '../core/types';
import { type OrientationMark } from './parts';
import { type CentreRing, ringEdge } from '../core/centreRing';

export type ReferencePoint = 'groove' | 'nearest corner';

export interface PolarPosition {
  /** Degrees clockwise from the up line, in [0, 360). */
  readonly angleDeg: number;
  /** From the lamp centre, mm. */
  readonly distanceMm: number;
}

export interface BlockPlacement {
  readonly block: number;
  readonly point: ReferencePoint;
  readonly at: PolarPosition;
  readonly farCorner: PolarPosition;
}

/** Vertex of `ring` with the best (largest) score. */
function vertexBy(ring: Ring, score: (p: Vec2) => number): Vec2 {
  let best: Vec2 = { x: 0, y: 0 };
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const p of ring) {
    const s = score(p);
    if (s > bestScore) {
      bestScore = s;
      best = p;
    }
  }
  return best;
}

/** The two points a block is placed by, on the board. */
export function referencePoints(
  scene: Scene,
  footprint: Ring,
  mark: OrientationMark | null,
): { readonly point: ReferencePoint; readonly at: Vec2; readonly farCorner: Vec2 } {
  const { x, y } = scene.lamp;
  const at = mark?.point ?? vertexBy(footprint, (p) => -Math.hypot(p.x - x, p.y - y));
  return {
    point: mark ? 'groove' : 'nearest corner',
    at,
    farCorner: vertexBy(footprint, (p) => Math.hypot(p.x - at.x, p.y - at.y)),
  };
}

export function toPolar(scene: Scene, p: Vec2): PolarPosition {
  const dx = p.x - scene.lamp.x;
  const dy = p.y - scene.lamp.y;
  const deg = (Math.atan2(dx, dy) * 180) / Math.PI;
  return { angleDeg: (deg + 360) % 360, distanceMm: Math.hypot(dx, dy) };
}

export function fromPolar(scene: Scene, at: PolarPosition): Vec2 {
  const a = (at.angleDeg * Math.PI) / 180;
  return {
    x: scene.lamp.x + at.distanceMm * Math.sin(a),
    y: scene.lamp.y + at.distanceMm * Math.cos(a),
  };
}

export function placementTable(
  assembly: Assembly,
  marks: ReadonlyMap<number, OrientationMark | null>,
): BlockPlacement[] {
  const { scene } = assembly;
  return [...assembly.pieces]
    .sort((a, b) => a.id - b.id)
    .map((piece) => {
      const ref = referencePoints(scene, piece.footprint, marks.get(piece.id) ?? null);
      return {
        block: piece.id,
        point: ref.point,
        at: toPolar(scene, ref.at),
        farCorner: toPolar(scene, ref.farCorner),
      };
    });
}

/** An angle as text; rounding never prints 360, which is 0. */
export function angleText(deg: number, digits: number): string {
  const s = deg.toFixed(digits);
  return Number(s) >= 360 ? (0).toFixed(digits) : s;
}

/**
 * The table as CSV. Three decimals of a degree keep the position within
 * 0.1 mm even 5 m from the lamp.
 */
export function placementCsv(
  rows: readonly BlockPlacement[],
  /** To print and fix a large kit plate by plate. */
  more: (block: number) => { readonly plate: number; readonly grams: number },
  /** With a centre ring: how far its rim is from the middle. Points under it come out negative. */
  rimMm?: number,
): string {
  const fromRing = (p: PolarPosition): string[] =>
    rimMm === undefined ? [] : [(p.distanceMm - rimMm).toFixed(2)];
  const ringHeads =
    rimMm === undefined
      ? ''
      : ',distance from the ring (mm),far corner distance from the ring (mm)';
  const lines = [
    `block,point,angle clockwise from up (deg),distance from lamp centre (mm),far corner angle (deg),far corner distance (mm),plate,weight (g)${ringHeads}`,
  ];
  for (const r of rows) {
    const { plate, grams } = more(r.block);
    lines.push(
      [
        String(r.block),
        r.point,
        angleText(r.at.angleDeg, 3),
        r.at.distanceMm.toFixed(2),
        angleText(r.farCorner.angleDeg, 3),
        r.farCorner.distanceMm.toFixed(2),
        String(plate),
        grams.toFixed(0),
        ...fromRing(r.at),
        ...fromRing(r.farCorner),
      ].join(','),
    );
  }
  return lines.join('\r\n') + '\r\n';
}

/**
 * How a point is measured with the centre ring in place: out from the ring's
 * rim or, for a point the ring lies on, in from the marking circle once the
 * ring is off.
 */
export function measuredWithRing(
  at: PolarPosition,
  ring: CentreRing,
  circleMm: number,
): { readonly from: 'ring' | 'circle'; readonly mm: number } {
  return at.distanceMm > ringEdge(ring, at.angleDeg) + 1
    ? { from: 'ring', mm: at.distanceMm - ring.rimMm }
    : { from: 'circle', mm: circleMm - at.distanceMm };
}

export interface MarkingCircle {
  readonly radiusMm: number;
  /** Length along the circle that makes one degree, mm. */
  readonly mmPerDegree: number;
}

/**
 * The circle to read angles on. No protractor is big enough for a ceiling, but
 * on a circle of radius 573 mm one degree is exactly 10 mm along the line, so
 * a tape measure laid on it reads degrees. The largest such circle that fits
 * is the most exact; one much wider than the blocks gains nothing.
 */
export function markingCircle(roomMm: number, farthestMm: number, leastMm = 0): MarkingCircle {
  const steps = [20, 10, 5, 2, 1];
  const radius = (mmPerDegree: number): number => (mmPerDegree * 180) / Math.PI;
  const fits = steps.find((s, i) => {
    const next = steps[i + 1];
    const wasteful = next !== undefined && radius(next) >= farthestMm;
    return radius(s) <= roomMm && !wasteful;
  });
  // It has to pass outside `leastMm`, where the centre ring lies, even beyond the picture's edge.
  const mmPerDegree = Math.max(fits ?? 1, Math.ceil((leastMm * Math.PI) / 180));
  return { radiusMm: radius(mmPerDegree), mmPerDegree };
}
