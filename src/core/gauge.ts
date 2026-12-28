/**
 * The lamp gauge: what it measures by, and what its readings mean.
 *
 * A wall with three small holes stands on a flat scale, facing the lamp. Each
 * hole throws a spot of light into the wall's shadow. A hole at height h under
 * a light at height L is thrown sideways by `M = L/(L − h)`, whatever the
 * distance and the direction of the lamp: the two outer holes are a known
 * width apart, so the width between their spots gives M, and M gives L.
 * Nothing has to stand at a known distance, and nobody has to know where the
 * middle of the lamp is: turning the gauge or pushing it aside moves both
 * spots alike. That also finds the middle: with the lamp off the gauge's
 * middle line by y, one spot reads `2·(M − 1)·y` more than the other.
 *
 * The middle hole is a pinhole camera: its spot is the glow, drawn `M − 1`
 * times as wide, plus the hole's own width. It stands a little higher, where
 * that is larger, and in the middle, where the glow's height does not widen it.
 *
 * Frame: `u` runs away from the lamp from the wall's lamp side, `v` across to
 * the right of somebody who looks at the lamp, z up. Heights in the sums here
 * are above the face of the scale. The solid is made in
 * `src/export/gaugePart.ts`; everything both go by is here.
 */

import { socketRadius } from './scene';
import { type Scene } from './types';

/** Height of the outer holes over the scale, mm, by size: size 1 is the first. */
const HOLE_HEIGHTS_MM = [15, 19, 23, 29, 37, 46, 57, 71, 89] as const;
/** From the middle hole to each outer one, mm. */
export const HOLE_OFFSET_MM = 28;
/** The outer holes: narrow and low, as their height smears the spot outward. */
export const OUTER_HOLE = { widthMm: 3, heightMm: 2 } as const;
/** The middle hole; only its width counts. */
export const MIDDLE_HOLE = { widthMm: 2.4, heightMm: 3 } as const;
/** How much higher than the outer holes the middle one is. */
const MIDDLE_LIFT = 1.1;
/** Wall left above the middle hole, so that its spot lies in shadow all round. */
const OVER_HOLE_MM = 9.5;

/** The flat base, and how far the marks rise from it. A spot is read about halfway up them. */
export const GAUGE_BASE_MM = 0.8;
export const GAUGE_MARK_MM = 0.4;
/** The scale's face over the surface the gauge lies on, mm. */
export const SCALE_LIFT_MM = GAUGE_BASE_MM + GAUGE_MARK_MM / 2;

/** What the scales read, mm: the outer ones from the gauge's middle line outward, the middle one across. */
export const OUTER_SCALE = { min: 35, max: 81 } as const;
export const MIDDLE_SCALE = { min: 0, max: 40 } as const;
/** Half the gauge's width, mm. */
export const GAUGE_HALF_WIDTH_MM = 84;
/** The scale starts no nearer than this behind the wall's lamp side; the numbers take this much at its end. */
export const SCALE_START_MM = 13;
export const NUMBERS_MM = 10;
const LEAST_DEPTH_MM = 54;
/** The steepest light the holes let through, mm down per mm along. */
export const STEEPEST = 2.5;

/**
 * Light heights a size reads within 3 %, over the height of its outer holes:
 * lower, the spots leave the scale; higher, they hardly move with the light.
 */
const BEST_FROM = 1.75;
const BEST_TO = 2.3;
/** Up to here it still tells, less exactly: for when the better size is too big to print. */
const USABLE_TO = 2.7;

export interface GaugeSize {
  /** The number on the gauge, 1 the lowest. */
  readonly number: number;
  /** Height of the outer holes and of the middle one over the scale, mm. */
  readonly outerMm: number;
  readonly middleMm: number;
  /** Top of the wall over the surface, mm: what the printer must reach. */
  readonly tallMm: number;
  /** Lights this size is for, mm from the surface. */
  readonly fromMm: number;
  readonly toMm: number;
}

export const GAUGE_SIZES: readonly GaugeSize[] = HOLE_HEIGHTS_MM.map((outerMm, i) => {
  const middleMm = Math.round(outerMm * MIDDLE_LIFT * 10) / 10;
  return {
    number: i + 1,
    outerMm,
    middleMm,
    tallMm: GAUGE_BASE_MM + middleMm + OVER_HOLE_MM,
    fromMm: Math.ceil(BEST_FROM * outerMm + SCALE_LIFT_MM),
    toMm: Math.floor(BEST_TO * outerMm + SCALE_LIFT_MM),
  };
});

/** The highest light the largest gauge reads well, mm: a tape does as well above it. */
export const GAUGE_REACH_MM = GAUGE_SIZES[GAUGE_SIZES.length - 1]?.toMm ?? 0;

export function gaugeSize(number: number): GaugeSize | undefined {
  return GAUGE_SIZES[number - 1];
}

const magnification = (light: number, hole: number): number => light / (light - hole);

/**
 * How close to the lamp's axis the wall can stand, mm: clear of the glass and
 * of the holder or fitting, and not so close that the light comes too steeply
 * for the holes.
 */
export function nearestToLamp(scene: Scene, size: GaugeSize): number {
  const { heightMm, glassDiameterMm } = scene.lamp;
  const glass = glassDiameterMm / 2 + 2;
  const below = Math.max(0, heightMm - size.tallMm);
  const besideGlass = below < glass ? Math.sqrt(glass * glass - below * below) : 0;
  const steep = (heightMm - SCALE_LIFT_MM - size.outerMm) / STEEPEST;
  return Math.max(socketRadius(scene), besideGlass, steep);
}

/** A printer, as far as the gauge asks: the room on its bed and its height, mm. */
export interface GaugePrinter {
  readonly width: number;
  readonly depth: number;
  readonly height: number;
}

/** A gauge to print: its size, and where along it the spots will fall. Only the first is needed to read it. */
export interface GaugePlan {
  readonly size: GaugeSize;
  /** The gauge from the wall's lamp side to its far end, mm. */
  readonly depthMm: number;
  /** Where its scales start, mm. */
  readonly scaleFromMm: number;
}

export type GaugeChoice =
  | { readonly ok: true; readonly plan: GaugePlan }
  /** The light is out of the gauge's reach, or the printer is too small for it. */
  | { readonly ok: false; readonly why: 'too-low' | 'too-high' | 'bed' | 'print-height' };

/**
 * The gauge to print for the light the scene has, with its wall `distanceMm`
 * from the lamp's axis or as near as it can stand. The scales leave room for a
 * light a tenth lower or higher than thought.
 */
export function chooseGauge(scene: Scene, printer: GaugePrinter, distanceMm = 0): GaugeChoice {
  const light = scene.lamp.heightMm - SCALE_LIFT_MM;
  const first = GAUGE_SIZES[0];
  if (!first || scene.lamp.heightMm < 0.9 * first.fromMm) return { ok: false, why: 'too-low' };
  if (scene.lamp.heightMm > 1.1 * GAUGE_REACH_MM) return { ok: false, why: 'too-high' };
  const long = Math.max(printer.width, printer.depth);
  const short = Math.min(printer.width, printer.depth);
  if (long < 2 * GAUGE_HALF_WIDTH_MM || short < LEAST_DEPTH_MM) return { ok: false, why: 'bed' };

  const best = Math.sqrt(BEST_FROM * BEST_TO);
  const off = (s: GaugeSize): number => Math.abs(Math.log(light / (best * s.outerMm)));
  const inOrder = GAUGE_SIZES.filter(
    (s) => light >= 0.9 * BEST_FROM * s.outerMm && light <= USABLE_TO * s.outerMm,
  ).sort((a, b) => off(a) - off(b));
  let why: 'bed' | 'print-height' = 'print-height';
  for (const size of inOrder) {
    if (size.tallMm > printer.height) continue;
    const distance = Math.max(distanceMm, nearestToLamp(scene, size));
    const lowest = Math.max(0.9 * light, 1.6 * size.outerMm);
    const far = (magnification(lowest, size.middleMm) - 1) * distance + 8;
    const near = (magnification(1.1 * light, size.outerMm) - 1) * distance - 8;
    const depthMm = Math.max(LEAST_DEPTH_MM, Math.ceil(far + NUMBERS_MM));
    if (depthMm > short) {
      why = 'bed';
      continue;
    }
    return {
      ok: true,
      plan: { size, depthMm, scaleFromMm: Math.max(SCALE_START_MM, Math.floor(near)) },
    };
  }
  return { ok: false, why };
}

/** What is read off the gauge, as printed on it. */
export interface GaugeReadings {
  /** The middle of each outer spot. */
  readonly left: number;
  readonly right: number;
  /** Where the middle spot starts and ends. */
  readonly from: number;
  readonly to: number;
}

export interface LampMeasure {
  /** From the surface to the middle of the glow, mm. */
  readonly heightMm: number;
  /** What misreading each outer spot by a mark does to it, mm. */
  readonly heightOffMm: number;
  /** How wide the glow is, mm, or null when it is too small for the gauge to tell. */
  readonly glowMm: number | null;
  /** The smallest glow whose width these readings tell, mm. */
  readonly leastGlowMm: number;
}

export type GaugeProblem =
  /** The outer spots are no farther apart than such a lamp throws them, or too far. */
  | 'too-close'
  | 'too-far'
  /** The middle spot does not lie midway between the outer two. */
  | 'midway'
  /** It ends before it starts, or is narrower than the hole throws it. */
  | 'narrow'
  /** It covers the scale: a frosted bulb, or a long glow. */
  | 'wide';

export type GaugeResult =
  | { readonly ok: true; readonly measure: LampMeasure }
  | { readonly ok: false; readonly problem: GaugeProblem };

/** The eye takes a spot to end where it falls to about this share of its brightest. */
const SEEN_EDGE = 0.15;
/** A reading is good to one mark, 1 mm; two of them to this. */
const TWO_READINGS_MM = Math.SQRT2;
/** Beyond this share of it, a glow width is not told. */
const GLOW_TOLERANCE = 0.2;
/** Of the usual bulb: the glow's height moves the outer spots outward a little. */
const USUAL_GLOW_HEIGHT_MM = 4;
/** Farthest the middle spot may lie from midway between the others before a reading is wrong, mm. */
const MIDWAY_MM = 4;

/** Where `passed` turns true between `lo` and `hi`. */
function bisect(passed: (v: number) => boolean, lo: number, hi: number): number {
  let [a, b] = [lo, hi];
  for (let i = 0; i < 40; i++) {
    const m = (a + b) / 2;
    if (passed(m)) b = m;
    else a = m;
  }
  return (a + b) / 2;
}

/**
 * Half the width the middle spot is seen to have: the hole's image (half width
 * `a`) blurred by the glow's (half width `b`), whose brightness across is that
 * of an ellipsoid, a parabola.
 */
function seenHalfWidth(a: number, b: number): number {
  if (b < 1e-6) return a;
  const share = (t: number): number => {
    const c = Math.max(-1, Math.min(1, t));
    return (3 * c - c ** 3 + 2) / 4;
  };
  const light = (u: number): number => share((u + a) / b) - share((u - a) / b);
  const edge = SEEN_EDGE * light(0);
  return bisect((u) => light(u) < edge, 0, a + b);
}

/** How far out the middle of an outer spot is seen when both read the same, mm. */
export function outerSpot(size: GaugeSize, light: number): number {
  const h = size.outerMm;
  // The hole's height and the glow's throw the spot's far side farther than its near side.
  const half = OUTER_HOLE.heightMm / 2 + (USUAL_GLOW_HEIGHT_MM / 2) * (h / light);
  const stretch = (light / (light - h) ** 3) * half * half * 0.7;
  return HOLE_OFFSET_MM * (magnification(light, h) + stretch);
}

/** The lamp behind a set of readings, or which of them cannot be right. */
export function measureLamp(size: GaugeSize, readings: GaugeReadings): GaugeResult {
  const { left, right, from, to } = readings;
  const h = size.outerMm;
  const out = (left + right) / 2;
  const lowest = 1.45 * h;
  // Higher up a mark's misreading moves the light by a tenth and more: not worth telling.
  const highest = 3.4 * h;
  if (out < outerSpot(size, highest)) return { ok: false, problem: 'too-close' };
  if (out > outerSpot(size, lowest)) return { ok: false, problem: 'too-far' };
  const light = bisect((l) => outerSpot(size, l) < out, lowest, highest);

  const m = magnification(light, size.middleMm);
  const aside = Math.abs(right - left) / 2;
  const expected = (aside * (m - 1)) / (magnification(light, h) - 1);
  const middle = Math.abs((from + to) / 2 - (MIDDLE_SCALE.min + MIDDLE_SCALE.max) / 2);
  if (Math.abs(expected - middle) > MIDWAY_MM) return { ok: false, problem: 'midway' };

  const seen = (to - from) / 2;
  const a = (m * MIDDLE_HOLE.widthMm) / 2;
  if (to <= from || seen < a - 2) return { ok: false, problem: 'narrow' };
  if (to - from >= MIDDLE_SCALE.max - MIDDLE_SCALE.min - 2) return { ok: false, problem: 'wide' };
  const b = seen <= a ? 0 : bisect((v) => seenHalfWidth(a, v) > seen, 0, 60);
  const glowMm = (2 * b) / (m - 1);
  // With the lamp far off the middle line, the glow's and the hole's heights widen the middle spot too.
  const lampAside = aside / (magnification(light, h) - 1);
  const tall = light * MIDDLE_HOLE.heightMm + size.middleMm * USUAL_GLOW_HEIGHT_MM;
  const smear = (lampAside * tall) / (light - size.middleMm) ** 2;
  const leastGlowMm = Math.hypot(TWO_READINGS_MM, smear) / (m - 1) / GLOW_TOLERANCE;
  return {
    ok: true,
    measure: {
      heightMm: light + SCALE_LIFT_MM,
      heightOffMm: (((light - h) ** 2 / h) * TWO_READINGS_MM) / (2 * HOLE_OFFSET_MM),
      glowMm: glowMm >= leastGlowMm ? glowMm : null,
      leastGlowMm,
    },
  };
}

/** Whether a light this high is one this size tells within 3 %. */
export const readsWell = (size: GaugeSize, heightMm: number): boolean =>
  heightMm >= 0.95 * size.fromMm && heightMm <= 1.05 * size.toMm;
