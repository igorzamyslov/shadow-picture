/**
 * The centre ring's size, and the two printed parts that measure a lamp
 * together. What the ring is for and its solid are in `src/export/ringPart.ts`.
 */

import { type GaugeChoice, chooseGauge } from './gauge';
import { type Scene } from './types';

/** How far off the fitting's middle the ring can be pushed to find the light, mm. */
export const RING_PLAY_MM = 4;
const RIM_MM = 2.4;
/** From the rim out to the middle of each side: room for the lines and the numbers. */
const EDGE_MM = 4.6;
/** The tab in the middle of each side, which goes into the gauge's notch. */
export const TAB = { widthMm: 6, lengthMm: 3 } as const;

export interface CentreRing {
  /** Half a side of the square, mm. */
  readonly halfMm: number;
  /** Outside of the rim: distances "from the ring" start here. */
  readonly rimMm: number;
  readonly innerMm: number;
  /**
   * Where it comes apart, degrees from up, in order clockwise: two halves where the bed
   * takes them, four parts or eight where it does not.
   */
  readonly joints: readonly number[];
}

/** How the ring can come apart, fewest parts first. No joint meets a side's
 * tab, and the first part has the upper right corner. */
const SPLITS: readonly (readonly number[])[] = [
  [315, 135],
  // Each part has a corner and a tab, and is two thirds of the ring wide.
  [20, 110, 200, 290],
  // Four sides and four corners.
  [21, 69, 111, 159, 201, 249, 291, 339],
];

/** The box round one part of the ring, from joint `i` to the next, mm. */
export function ringPartSize(
  { halfMm, innerMm, joints }: CentreRing,
  i: number,
): { readonly width: number; readonly depth: number } {
  const from = joints[i] ?? 0;
  const next = joints[(i + 1) % joints.length] ?? 0;
  const span = (((next - from) % 360) + 360) % 360;
  let [minX, maxX, minY, maxY] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let d = 0; d <= span; d += 0.25) {
    const deg = from + d;
    const a = (deg * Math.PI) / 180;
    const offSide = Math.abs(((((deg + 45) % 90) + 90) % 90) - 45);
    const edge = halfMm / Math.cos((offSide * Math.PI) / 180);
    const tab = edge * Math.sin((offSide * Math.PI) / 180) <= TAB.widthMm / 2 ? TAB.lengthMm : 0;
    for (const r of [innerMm, edge + tab]) {
      minX = Math.min(minX, r * Math.sin(a));
      maxX = Math.max(maxX, r * Math.sin(a));
      minY = Math.min(minY, r * Math.cos(a));
      maxY = Math.max(maxY, r * Math.cos(a));
    }
  }
  return { width: maxX - minX, depth: maxY - minY };
}

/**
 * The ring for this fitting, or null when even an eighth of it is too big for the bed.
 * `standMm` is how near the lamp the gauge can stand against it.
 */
export function centreRing(
  fittingMm: number,
  standMm: number,
  bed: { readonly width: number; readonly depth: number },
): CentreRing | null {
  const least = fittingMm / 2 + RING_PLAY_MM + RIM_MM + EDGE_MM;
  // In steps of 5 mm: a ring on the ceiling must still fit the kit after a small change of height.
  const halfMm = Math.ceil(Math.max(least, standMm) / 5) * 5;
  const rimMm = halfMm - EDGE_MM;
  for (const joints of SPLITS) {
    const ring = { halfMm, rimMm, innerMm: rimMm - RIM_MM, joints };
    const fits = joints.every((_, i) => {
      const { width, depth } = ringPartSize(ring, i);
      return (
        (width <= bed.width && depth <= bed.depth) || (depth <= bed.width && width <= bed.depth)
      );
    });
    if (fits) return ring;
  }
  return null;
}

/** From the middle of the ring to its edge at this angle (degrees clockwise from up), mm. */
export function ringEdge(ring: CentreRing, angleDeg: number): number {
  const a = (angleDeg * Math.PI) / 180;
  return ring.halfMm / Math.max(Math.abs(Math.sin(a)), Math.abs(Math.cos(a)));
}

/** Kept free along each edge of the bed. */
const BED_EDGE_MM = 5;

export interface MeasuringBed {
  readonly width: number;
  readonly depth: number;
  readonly height: number;
}

/** A plain bulb socket. Lines drawn by hand still meet behind it; past a wider fitting they do not reach. */
export const PLAIN_FITTING_MM = 30;

export interface MeasuringParts {
  readonly gauge: GaugeChoice;
  /** Null beside a plain socket, whose middle the gauge finds, and for a bed too small for its parts. */
  readonly ring: CentreRing | null;
}

export function measuringParts(scene: Scene, fittingMm: number, bed: MeasuringBed): MeasuringParts {
  const room = {
    width: bed.width - 2 * BED_EDGE_MM,
    depth: bed.depth - 2 * BED_EDGE_MM,
    height: bed.height,
  };
  const near = chooseGauge(scene, room);
  if (fittingMm <= PLAIN_FITTING_MM) return { gauge: near, ring: null };
  const ring = centreRing(fittingMm, near.ok ? near.plan.distanceMm : 0, room);
  return { gauge: chooseGauge(scene, room, ring?.halfMm ?? fittingMm / 2), ring };
}
