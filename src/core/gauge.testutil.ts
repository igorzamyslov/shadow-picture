/**
 * A small ray model of the gauge under a real glow, to test its sums against:
 * how much of the glow each point of the scale sees through one hole, and
 * what somebody would read there.
 */

import { type GaugeSize, HOLE_OFFSET_MM, MIDDLE_HOLE, OUTER_HOLE } from './gauge';
import { defaultScene, emitterSamples } from './scene';
import { type Vec3 } from './types';

export interface GaugeSetup {
  readonly size: GaugeSize;
  /** The light over the scale, mm. */
  readonly light: number;
  /** From the wall to the lamp's axis, and how far aside of the middle line the lamp is, mm. */
  readonly distance: number;
  readonly aside: number;
  readonly glowWidth: number;
  readonly glowHeight: number;
}

/** Points of the glow, in the gauge's frame. */
export function glowPoints(s: Omit<GaugeSetup, 'size'>, n: number): Vec3[] {
  const scene = defaultScene(1);
  return emitterSamples(
    {
      ...scene,
      lamp: {
        ...scene.lamp,
        x: -s.distance,
        y: s.aside,
        heightMm: s.light,
        emitterLateralMm: s.glowWidth,
        emitterAxialMm: s.glowHeight,
      },
    },
    n,
  );
}

const PITCH_MM = 0.5;
const COLUMNS = 4096;

export interface Spot {
  readonly from: number;
  readonly to: number;
  readonly near: number;
  readonly far: number;
}

/**
 * Where the spot of one hole is seen to start and end, across the scale and
 * along it, for an eye that loses it at `edge` of its brightest.
 */
export function seenSpot(
  s: GaugeSetup,
  hole: 'left' | 'middle' | 'right',
  edge: number,
  samples = 100,
): Spot {
  const { widthMm, heightMm } = hole === 'middle' ? MIDDLE_HOLE : OUTER_HOLE;
  const holeV = hole === 'middle' ? 0 : hole === 'left' ? -HOLE_OFFSET_MM : HOLE_OFFSET_MM;
  const holeZ = hole === 'middle' ? s.size.middleMm : s.size.outerMm;
  // Every point of the glow lights its own image of the hole: count them on a grid.
  const counts = new Map<number, number>();
  let brightest = 0;
  for (const e of glowPoints(s, samples)) {
    const lands = (z: number): number => (-e.x * z) / (e.z - z);
    const u0 = Math.ceil(lands(holeZ - heightMm / 2) / PITCH_MM);
    const u1 = Math.floor(lands(holeZ + heightMm / 2) / PITCH_MM);
    for (let i = u0; i <= u1; i++) {
      const k = (i * PITCH_MM - e.x) / -e.x;
      const across = (v: number): number => e.y + (v - e.y) * k;
      const v0 = Math.ceil(across(holeV - widthMm / 2) / PITCH_MM);
      const v1 = Math.floor(across(holeV + widthMm / 2) / PITCH_MM);
      for (let j = v0; j <= v1; j++) {
        const key = i * COLUMNS + j + COLUMNS / 2;
        const c = (counts.get(key) ?? 0) + 1;
        counts.set(key, c);
        if (c > brightest) brightest = c;
      }
    }
  }
  const out = { from: Infinity, to: -Infinity, near: Infinity, far: -Infinity };
  for (const [key, c] of counts) {
    if (c < edge * brightest) continue;
    const i = Math.floor(key / COLUMNS);
    const j = key - i * COLUMNS - COLUMNS / 2;
    out.from = Math.min(out.from, (j - 0.5) * PITCH_MM);
    out.to = Math.max(out.to, (j + 0.5) * PITCH_MM);
    out.near = Math.min(out.near, i * PITCH_MM);
    out.far = Math.max(out.far, i * PITCH_MM);
  }
  return out;
}
