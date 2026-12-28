/**
 * The lamp gauge: what it measures by, and what its readings mean.
 *
 * A wall with small windows stands on a flat scale, facing the lamp. Each window throws a
 * spot of light into the wall's shadow. A window at height h under a light at height L is
 * thrown sideways by `M = L/(L − h)`, whatever the distance and the direction of the lamp:
 * the outer two of a line are a known width apart, so the width between their spots gives M,
 * and M gives L. Nothing has to stand at a known distance, and nobody has to know where the
 * middle of the lamp is: with the lamp off the gauge's middle line by y, one spot reads
 * `2·(M − 1)·y` more than the other, so equal readings find the middle too.
 *
 * One window height tells lights of about 1.8 to 2.5 times itself well: lower, its spots
 * leave the scale, higher, they hardly move with the light. So there are eight, in two
 * walls: the part is an angle of two plates, and either plate can lie on the surface while
 * the other faces the lamp. The low way has windows up to 43 mm, the tall way up to 75.
 *
 * All windows of a line land in one line across, the higher the farther back. M alone does
 * not say which line that was. The middle window does: it stands aside of the middle line by
 * another amount in every line (`asideMm`), and the outer two say how far aside the lamp is,
 * so what is left of the middle spot's place names its line. The two ways have scales that
 * share no number.
 *
 * A middle window is also a pinhole camera: its spot is the glow, drawn `M − 1` times as
 * wide, plus M times the window. Any line will do once L is known; the farthest is best.
 *
 * Frame: `u` runs away from the lamp from the wall's lamp side, `v` across to the right of
 * somebody who looks at the lamp, z up. Heights in the sums here are above the face of the
 * scale. The solid is made in `src/export/gaugePart.ts`; everything both go by is here.
 */

import { socketRadius } from './scene';
import { type Scene } from './types';

/** The two plates, and how far the marks rise from them. A spot is read about halfway up them. */
export const BASE_MM = 1;
export const WALL_MM = 1.2;
export const GAUGE_MARK_MM = 0.4;
/** What each plate measures from the edge they share, mm, outside. */
export const BASE_DEPTH_MM = 89;
export const WALL_HEIGHT_MM = 50;
export const GAUGE_WIDTH_MM = 169;

export const OUTER_WINDOW_MM = 3;
export const MIDDLE_WINDOW_MM = 2.4;
/** How far sideways a window opens behind the wall, mm per mm of its thickness. */
export const FLARE = 1.6;

/** One line of windows across: two outer ones and one near the middle. */
export interface GaugeLine {
  /** Over the scale, mm. */
  readonly highMm: number;
  /** Of the middle window, to the right of the middle line: the line's own mark. */
  readonly asideMm: number;
  /** How tall the windows are, mm. */
  readonly windowMm: number;
  /** The steepest light they let through, mm down per mm along. */
  readonly steepest: number;
}

export interface GaugeWay {
  readonly name: 'low' | 'tall';
  readonly lines: readonly GaugeLine[];
  /** From the middle line to each outer window, mm. */
  readonly outerMm: number;
  /** The scale's face over the surface, mm. */
  readonly liftMm: number;
  /** The plate that faces the lamp. */
  readonly thickMm: number;
  /** The scales start and end here behind the wall's lamp side, mm. */
  readonly scaleFrom: number;
  readonly scaleTo: number;
  /** Added to every number on its scales. */
  readonly plus: 0 | 100;
}

const line = (highMm: number, asideMm: number): GaugeLine => ({
  highMm,
  asideMm,
  // The lowest lines are close together, and their light comes in flat.
  windowMm: highMm < 20 ? 1.6 : 2,
  steepest: highMm < 20 ? 1.6 : 2.6,
});

/**
 * Each line reaches a third farther than the one before it. The middle windows' places are
 * the ones, of all whole millimetres, that best tell a spot taken from the next line.
 */
export const LOW: GaugeWay = {
  name: 'low',
  lines: [line(13.2, 0), line(17.8, 8), line(23.9, -15), line(32, 15), line(43, -8)],
  outerMm: 38,
  liftMm: BASE_MM + GAUGE_MARK_MM / 2,
  thickMm: WALL_MM,
  scaleFrom: 7,
  scaleTo: 79.5,
  plus: 0,
};
export const TALL: GaugeWay = {
  name: 'tall',
  lines: [line(45, 15), line(58, -15), line(75, 8)],
  outerMm: 41,
  liftMm: WALL_MM + GAUGE_MARK_MM / 2,
  thickMm: BASE_MM,
  scaleFrom: 12.5,
  scaleTo: WALL_HEIGHT_MM,
  plus: 100,
};
export const GAUGE_WAYS = [LOW, TALL] as const;

/** What the scales read, mm: the outer two from the middle line outward, the middle one across. */
export const OUTER_SCALE = { min: 46, max: 84 } as const;
export const MIDDLE_SCALE = { min: 0, max: 80 } as const;
export const MIDDLE_ZERO_MM = (MIDDLE_SCALE.min + MIDDLE_SCALE.max) / 2;

/**
 * Lights the gauge is for, mm from the surface. Under the first the outer spots leave the
 * scales unless the gauge lies quite straight; over the second a tape does as well.
 */
export const GAUGE_FROM_MM = 29;
export const GAUGE_REACH_MM = 250;
/** Above this the tall way has the better line. */
export const TALL_FROM_MM = 110;

/** The light over a line's windows, by how many times their height: what a reading can mean. */
const LOWEST = 1.6;
const HIGHEST = 4.2;

const magnification = (light: number, hole: number): number => light / (light - hole);

/** A printer, as far as the gauge asks: the room on its bed and its height, mm. */
export interface GaugePrinter {
  readonly width: number;
  readonly depth: number;
  readonly height: number;
}

/** Why the gauge cannot be printed, or null. */
export function gaugeTooBig({ width, depth, height }: GaugePrinter): 'bed' | 'print-height' | null {
  if (Math.max(width, depth) < GAUGE_WIDTH_MM || Math.min(width, depth) < BASE_DEPTH_MM)
    return 'bed';
  return height < WALL_HEIGHT_MM ? 'print-height' : null;
}

/** Where the light will fall: which way the gauge stands, its line to read, and the wall's distance. */
export interface GaugePlan {
  readonly way: GaugeWay;
  readonly line: GaugeLine;
  readonly distanceMm: number;
}

/** The best line for this light from this far, with the bulb's own glow; null when none lies on the scale. */
function bestLine(scene: Scene, distance: number): GaugePlan | null {
  let best: { plan: GaugePlan; off: number } | null = null;
  const glow = scene.lamp.emitterLateralMm;
  for (const way of GAUGE_WAYS) {
    const light = scene.lamp.heightMm - way.liftMm;
    const wall = way.name === 'low' ? WALL_HEIGHT_MM : BASE_DEPTH_MM;
    const glass = scene.lamp.glassDiameterMm / 2 + 2;
    const below = Math.max(0, scene.lamp.heightMm - wall);
    if (below < glass && distance < Math.sqrt(glass * glass - below * below)) continue;
    for (const l of way.lines) {
      const h = l.highMm;
      if (light <= LOWEST * h || light >= HIGHEST * h) continue;
      if ((light - h) / distance > l.steepest) continue;
      const m = magnification(light, h);
      const at = (m - 1) * distance;
      const half = 1 + (l.windowMm / 2 + USUAL_GLOW_HEIGHT_MM / 2) * (m / (light - h)) * distance;
      if (at + half > way.scaleTo || at - half < way.scaleFrom) continue;
      const side = way.outerMm * m + (m * OUTER_WINDOW_MM + (m - 1) * glow) / 2;
      if (side > OUTER_SCALE.max) continue;
      const off = heightOff(way, l, light);
      if (!best || off < best.off) best = { plan: { way, line: l, distanceMm: distance }, off };
    }
  }
  return best?.plan ?? null;
}

export type GaugeChoice =
  | { readonly ok: true; readonly plan: GaugePlan }
  /** The light is out of the gauge's reach, or too far from where it can stand, or the printer is too small. */
  | {
      readonly ok: false;
      readonly why: 'too-low' | 'too-high' | 'too-far' | 'bed' | 'print-height';
    };

/** Past this the lines of the gauge say little. */
const FARTHEST_MM = 170;

/**
 * How the one gauge serves the light the scene has, its wall `distanceMm` from the lamp's
 * axis or as little farther as brings a line onto the scale.
 */
export function chooseGauge(scene: Scene, printer: GaugePrinter, distanceMm = 0): GaugeChoice {
  const big = gaugeTooBig(printer);
  if (big) return { ok: false, why: big };
  if (scene.lamp.heightMm < GAUGE_FROM_MM) return { ok: false, why: 'too-low' };
  if (scene.lamp.heightMm > GAUGE_REACH_MM) return { ok: false, why: 'too-high' };
  for (let d = Math.max(socketRadius(scene), distanceMm); d <= FARTHEST_MM; d++) {
    const plan = bestLine(scene, d);
    if (plan) return { ok: true, plan };
  }
  return { ok: false, why: 'too-far' };
}

/** What is read off the gauge, as printed on it. */
export interface GaugeReadings {
  /** The middle of each spot of one line across. */
  readonly left: number;
  readonly middle: number;
  readonly right: number;
  /** Where the farthest spot on the middle scale starts and ends; only for the glow. */
  readonly glow: { readonly from: number; readonly to: number } | null;
}

export interface LampMeasure {
  readonly way: GaugeWay;
  readonly line: GaugeLine;
  /** From the surface to the middle of the glow, mm. */
  readonly heightMm: number;
  /** What misreading each outer spot by a mark does to it, mm. */
  readonly heightOffMm: number;
  /** How wide the glow is, mm, or null when it was not read or is too small to tell. */
  readonly glowMm: number | null;
  /** The smallest glow whose width these readings tell, mm; null when it was not read. */
  readonly leastGlowMm: number | null;
}

export type GaugeProblem =
  /** Some numbers are from one scale, some from the other. */
  | 'two-scales'
  /** The left and the right spot differ too much to be one line, or to trust. */
  | 'uneven'
  /** The outer spots are hardly farther apart than the windows. */
  | 'too-close'
  /** The middle spot is not one that goes with the outer two. */
  | 'not-one-line'
  /** The glow's spot is none that this light throws. */
  | 'glow-place'
  /** It ends before it starts, or is narrower than the window throws it. */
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
/** Of the usual bulb: the glow's height moves the spots outward a little. */
const USUAL_GLOW_HEIGHT_MM = 4;
/** Left and right may differ by this much. Those of two different lines mostly differ by more. */
export const MOST_UNEVEN_MM = 5;
/** Farthest the middle spot may lie from its place, and the glow's from its, mm. */
const PLACE_MM = 2.4;
const GLOW_PLACE_MM = 4;
/** Two lines whose middle spots would lie this alike are not told apart by the glow's. */
const ALIKE_MM = 1.5;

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
 * Half the width the middle spot is seen to have: the window's image (half width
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

/** How many times as far out as its window the middle of a spot is seen. */
export function spotFactor({ highMm: h, windowMm }: GaugeLine, light: number): number {
  // The window's height and the glow's throw the spot's far side farther than its near side.
  const half = windowMm / 2 + (USUAL_GLOW_HEIGHT_MM / 2) * (h / light);
  return magnification(light, h) + (light / (light - h) ** 3) * half * half * 0.7;
}

const heightOff = (way: GaugeWay, { highMm: h }: GaugeLine, light: number): number =>
  (((light - h) ** 2 / h) * TWO_READINGS_MM) / (2 * way.outerMm);

/** Which way the gauge stood, by the numbers read, or null when they are of both. */
export function wayOf(numbers: readonly number[]): GaugeWay | null {
  const tall = numbers.filter((v) => v >= TALL.plus).length;
  if (tall === 0) return LOW;
  return tall === numbers.length ? TALL : null;
}

/** The glow behind the farthest middle spot, once the light's height is known. */
function glowOf(
  way: GaugeWay,
  light: number,
  /** The lamp's place to the right of the middle line, mm. */
  lampAside: number,
  from: number,
  to: number,
): { glowMm: number | null; leastGlowMm: number } | GaugeProblem {
  if (to <= from) return 'narrow';
  if (to - from >= MIDDLE_SCALE.max / 2 + 2) return 'wide';
  const middle = (from + to) / 2;
  const [first, second] = way.lines
    .filter((l) => light > 1.15 * l.highMm)
    .map((l) => {
      const at =
        l.asideMm * spotFactor(l, light) - lampAside * (magnification(light, l.highMm) - 1);
      return { line: l, off: Math.abs(middle - at) };
    })
    .sort((a, b) => a.off - b.off);
  if (!first || first.off > GLOW_PLACE_MM) return 'glow-place';
  const { highMm: h, windowMm, asideMm } = first.line;
  const m = magnification(light, h);
  const a = (m * MIDDLE_WINDOW_MM) / 2;
  const half = (to - from) / 2;
  if (half < a - 2) return 'narrow';
  // The glow's and the window's heights widen a spot too, the more the farther aside it is thrown.
  const aside = Math.abs(asideMm - lampAside);
  const smear =
    (0.4 * aside * Math.hypot(light * windowMm, h * USUAL_GLOW_HEIGHT_MM)) / (light - h) ** 2;
  const seen = Math.sqrt(Math.max(0, half * half - smear * smear));
  const b = seen <= a ? 0 : bisect((v) => seenHalfWidth(a, v) > seen, 0, 60);
  const glowMm = (2 * b) / (m - 1);
  const leastGlowMm = Math.hypot(TWO_READINGS_MM, 0.6 * smear) / (m - 1) / GLOW_TOLERANCE;
  const sure = glowMm >= leastGlowMm && (!second || second.off - first.off > ALIKE_MM);
  return { glowMm: sure ? glowMm : null, leastGlowMm };
}

/** The lamp behind a set of readings, or which of them cannot be right. */
export function measureLamp(readings: GaugeReadings): GaugeResult {
  const { glow } = readings;
  const all = [readings.left, readings.middle, readings.right];
  const way = wayOf(glow ? [...all, glow.from, glow.to] : all);
  if (!way) return { ok: false, problem: 'two-scales' };
  const left = readings.left - way.plus;
  const right = readings.right - way.plus;
  if (Math.abs(left - right) > MOST_UNEVEN_MM) return { ok: false, problem: 'uneven' };
  const out = (left + right) / 2;
  /** How far the middle spots are pushed to the right by a lamp aside. */
  const shift = (right - left) / 2;
  const middle = readings.middle - way.plus - MIDDLE_ZERO_MM - shift;

  let best: { line: GaugeLine; light: number; off: number } | null = null;
  for (const l of way.lines) {
    const [lowest, highest] = [LOWEST * l.highMm, HIGHEST * l.highMm];
    if (out < way.outerMm * spotFactor(l, highest)) continue;
    const light = bisect((v) => way.outerMm * spotFactor(l, v) < out, lowest, highest);
    const off = Math.abs(middle - l.asideMm * spotFactor(l, light));
    if (!best || off < best.off) best = { line: l, light, off };
  }
  if (!best) return { ok: false, problem: 'too-close' };
  if (best.off > PLACE_MM) return { ok: false, problem: 'not-one-line' };
  const { line: l, light } = best;
  let told: { glowMm: number | null; leastGlowMm: number | null } = {
    glowMm: null,
    leastGlowMm: null,
  };
  if (glow) {
    const lampAside = -shift / (magnification(light, l.highMm) - 1);
    const zero = way.plus + MIDDLE_ZERO_MM;
    const seen = glowOf(way, light, lampAside, glow.from - zero, glow.to - zero);
    if (typeof seen === 'string') return { ok: false, problem: seen };
    told = seen;
  }
  return {
    ok: true,
    measure: {
      way,
      line: l,
      heightMm: light + way.liftMm,
      heightOffMm: heightOff(way, l, light),
      ...told,
    },
  };
}
