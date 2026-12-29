/**
 * A small ray model of the gauge under a real glow, to test its sums against:
 * how much of the glow each point of the scale sees through one window, and
 * what somebody would read there.
 */

import {
  FLARE,
  type GaugeLine,
  type GaugeReadings,
  type GaugeWay,
  MIDDLE_SCALE,
  MIDDLE_WINDOW_MM,
  MIDDLE_ZERO_MM,
  OUTER_SCALE,
  OUTER_WINDOW_MM,
} from './gauge';
import { defaultScene, emitterSamples } from './scene';
import { type Vec3 } from './types';

export interface GaugeSetup {
  readonly way: GaugeWay;
  /** The light over the surface, mm. */
  readonly heightMm: number;
  /** From the wall to the lamp's axis, and how far right of the middle line the lamp is, mm. */
  readonly distance: number;
  readonly aside: number;
  readonly glowWidth: number;
  readonly glowHeight: number;
}

/** Points of the glow, in the gauge's frame. */
function glowPoints(s: GaugeSetup, n: number): Vec3[] {
  const scene = defaultScene(1);
  return emitterSamples(
    {
      ...scene,
      lamp: {
        ...scene.lamp,
        x: -s.distance,
        y: s.aside,
        heightMm: s.heightMm - s.way.liftMm,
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
 * Where the spot of one window is seen to start and end, across the scale and
 * along it, for an eye that loses it at `edge` of its brightest. The light has
 * to pass the window on both sides of the wall, where it opens downward and sideways.
 */
export function seenSpot(
  s: GaugeSetup,
  line: GaugeLine,
  window: 'left' | 'middle' | 'right',
  edge: number,
  samples = 60,
): Spot {
  const { thickMm } = s.way;
  const widthMm = window === 'middle' ? MIDDLE_WINDOW_MM : OUTER_WINDOW_MM;
  const at = { left: -line.leftMm, middle: line.asideMm, right: line.rightMm }[window];
  const top = line.highMm + line.windowMm / 2;
  const sill = line.highMm - line.windowMm / 2;
  const farSill = sill - line.steepest * thickMm;
  // Every point of the glow lights its own image of the window: count them on a grid.
  const counts = new Map<number, number>();
  let brightest = 0;
  for (const e of glowPoints(s, samples)) {
    const d = -e.x;
    /** Where a ray comes down that crosses the wall's face `u` behind its lamp side at height z. */
    const lands = (u: number, z: number): number => ((d + u) * e.z) / (e.z - z) - d;
    const u0 = Math.ceil(Math.max(lands(0, sill), lands(thickMm, farSill)) / PITCH_MM);
    const u1 = Math.floor(Math.min(lands(0, top), lands(thickMm, top)) / PITCH_MM);
    for (let i = u0; i <= u1; i++) {
      const reach = i * PITCH_MM + d;
      const across = (v: number, u: number): number => e.y + ((v - e.y) * reach) / (d + u);
      const [near, far] = [widthMm / 2, widthMm / 2 + FLARE * thickMm];
      const v0 = Math.ceil(Math.max(across(at - near, 0), across(at - far, thickMm)) / PITCH_MM);
      const v1 = Math.floor(Math.min(across(at + near, 0), across(at + far, thickMm)) / PITCH_MM);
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

export interface Seen {
  readonly readings: GaugeReadings;
  readonly line: GaugeLine;
}

/** What one line shows: its three spots as numbers. */
export function lineReadings(
  s: GaugeSetup,
  line: GaugeLine,
  edge = 0.15,
): Omit<GaugeReadings, 'glow'> & { readonly from: number; readonly to: number } {
  const { plus } = s.way;
  const mid = (w: 'left' | 'middle' | 'right'): Spot => seenSpot(s, line, w, edge);
  const [l, m, r] = [mid('left'), mid('middle'), mid('right')];
  return {
    left: plus - (l.from + l.to) / 2,
    middle: plus + MIDDLE_ZERO_MM + (m.from + m.to) / 2,
    right: plus + (r.from + r.to) / 2,
    from: plus + MIDDLE_ZERO_MM + m.from,
    to: plus + MIDDLE_ZERO_MM + m.to,
  };
}

/**
 * What somebody reads who follows the sheet: the farthest line whose three spots lie wholly
 * on the scales and apart from the line before, and the farthest such spot of the middle
 * scale. Null when no line does.
 */
export function look(s: GaugeSetup, edge = 0.15): Seen | null {
  const { way } = s;
  const light = s.heightMm - way.liftMm;
  let seen: GaugeLine | null = null;
  let glowLine: GaugeLine | null = null;
  let before = { line: -Infinity, middle: -Infinity };
  for (const line of way.lines) {
    if (light - s.glowHeight / 2 <= 1.15 * line.highMm) break;
    const [l, m, r] = (['left', 'middle', 'right'] as const).map((w) => seenSpot(s, line, w, edge));
    if (!l || !m || !r) break;
    const inside = (p: Spot, from: number, to: number): boolean =>
      Number.isFinite(p.from) &&
      p.from >= from &&
      p.to <= to &&
      p.near >= way.scaleFrom &&
      p.far <= way.scaleTo;
    const middleOn = inside(m, -MIDDLE_ZERO_MM, MIDDLE_SCALE.max - MIDDLE_ZERO_MM);
    if (middleOn && m.near > before.middle + PITCH_MM) glowLine = line;
    const near = Math.min(l.near, m.near, r.near);
    if (
      middleOn &&
      inside(l, -OUTER_SCALE.max, -OUTER_SCALE.min + 3) &&
      inside(r, OUTER_SCALE.min - 3, OUTER_SCALE.max) &&
      near > before.line + PITCH_MM
    )
      seen = line;
    before = { line: Math.max(l.far, m.far, r.far), middle: m.far };
  }
  if (!seen || !glowLine) return null;
  const { left, middle, right } = lineReadings(s, seen, edge);
  const { from, to } = lineReadings(s, glowLine, edge);
  return { line: seen, readings: { left, middle, right, glow: { from, to } } };
}

/**
 * What somebody reads who takes one or two of the spots from the line next to the right one:
 * every mix of the two lines whose spots can be seen on the plate, without the glow.
 */
export function mixedUp(s: GaugeSetup, { line }: Seen, edge = 0.15): GaugeReadings[] {
  const { way } = s;
  const right = lineReadings(s, line, edge);
  const at = way.lines.indexOf(line);
  const light = s.heightMm - way.liftMm;
  return [way.lines[at - 1], way.lines[at + 1]].flatMap((other) => {
    if (!other || light - s.glowHeight / 2 <= 1.15 * other.highMm) return [];
    const wrong = lineReadings(s, other, edge);
    const seen = (w: 'left' | 'middle' | 'right'): boolean => {
      const p = seenSpot(s, other, w, edge);
      const end = w === 'middle' ? MIDDLE_ZERO_MM : OUTER_SCALE.max;
      return p.near >= 0 && p.far <= way.scaleTo && p.from >= -end && p.to <= end;
    };
    const names = ['left', 'middle', 'right'] as const;
    const on = names.map(seen);
    return [1, 2, 3, 4, 5, 6].flatMap((mix): GaugeReadings[] => {
      const taken = names.map((_, i) => ((mix >> i) & 1) === 1);
      if (taken.some((t, i) => t && !on[i])) return [];
      const [l, m, r] = taken;
      return [
        {
          left: (l ? wrong : right).left,
          middle: (m ? wrong : right).middle,
          right: (r ? wrong : right).right,
          glow: null,
        },
      ];
    });
  });
}

/** Read to whole marks, each off by so many. */
export function onMarks(r: GaugeReadings, off: readonly number[] = []): GaugeReadings {
  const at = (v: number, i: number): number => Math.round(v) + (off[i] ?? 0);
  return {
    left: at(r.left, 0),
    middle: at(r.middle, 1),
    right: at(r.right, 2),
    glow: r.glow && { from: at(r.glow.from, 3), to: at(r.glow.to, 4) },
  };
}
