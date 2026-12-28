/**
 * The centre ring's size, and the two printed parts that measure a lamp
 * together. What the ring is for and its solid are in `src/export/ringPart.ts`.
 */

import { type GaugeChoice, type GaugePlan, chooseGauge, nearestToLamp } from './gauge';
import { type Scene } from './types';

/** How far off the fitting's middle the ring can be pushed to find the light, mm. */
export const RING_PLAY_MM = 4;
const RIM_MM = 2.4;
/** From the rim out to the middle of each side: room for the slot. */
const EDGE_MM = 4.6;
export interface CentreRing {
  /** Half a side of the square, mm. */
  readonly halfMm: number;
  /** Outside of the rim: distances "from the ring" start here. */
  readonly rimMm: number;
  readonly innerMm: number;
}

/** The ring for this fitting and lamp, or null when the bed is too small for it. */
export function centreRing(
  scene: Scene,
  fittingMm: number,
  gauge: GaugePlan | null,
  bed: { readonly width: number; readonly depth: number },
): CentreRing | null {
  const least = fittingMm / 2 + RING_PLAY_MM + RIM_MM + EDGE_MM;
  // The gauge stands against it, and has to clear the bulb there.
  // In steps of 5 mm: a ring on the ceiling must still fit the kit after a small change of height.
  const needed = Math.max(least, gauge ? nearestToLamp(scene, gauge.size) : 0);
  const halfMm = Math.min(
    Math.ceil(needed / 5) * 5,
    Math.floor(Math.min(bed.width, bed.depth) / 2),
  );
  if (halfMm < needed) return null;
  const rimMm = halfMm - EDGE_MM;
  return { halfMm, rimMm, innerMm: rimMm - RIM_MM };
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

export interface MeasuringParts {
  readonly gauge: GaugeChoice;
  /** Null on a board, which has a middle to put a pin in, and for a fitting too wide for the bed. */
  readonly ring: CentreRing | null;
}

export function measuringParts(
  scene: Scene,
  mounting: 'board' | 'surface',
  fittingMm: number,
  bed: MeasuringBed,
): MeasuringParts {
  const room = {
    width: bed.width - 2 * BED_EDGE_MM,
    depth: bed.depth - 2 * BED_EDGE_MM,
    height: bed.height,
  };
  const near = chooseGauge(scene, room);
  if (mounting === 'board') return { gauge: near, ring: null };
  const ring = centreRing(scene, fittingMm, near.ok ? near.plan : null, room);
  return { gauge: chooseGauge(scene, room, ring?.halfMm ?? fittingMm / 2), ring };
}
