/**
 * The lamp gauge: what it measures by, and what its readings mean.
 *
 * A wall with small windows stands on a flat scale, facing the lamp. Each window throws a
 * spot of light into the wall's shadow. A window at height h under a light at height L is
 * thrown sideways by `M = L/(L − h)`, whatever the distance and the direction of the lamp:
 * the windows of a line are known widths apart, so the widths between their spots give M,
 * and M gives L. Nothing has to stand at a known distance, and nobody has to know where the
 * middle of the lamp is: a lamp off the gauge's middle line by y pushes all three spots by
 * `(M − 1)·y` the other way, so the readings tell where that middle is too.
 *
 * One window height tells lights of about 1.8 to 2.5 times itself well: lower, its spots
 * leave the scale, higher, they hardly move with the light. So there are eight, in two
 * walls: the part is an angle of two plates, and either plate can lie on the surface while
 * the other faces the lamp. The low way has windows up to 43 mm, the tall way up to 75.
 *
 * All windows of a line land in one line across, the higher the farther back. M alone does
 * not say which line that was, nor whether all three spots are of one. The windows' places
 * do: every line has its own, wide to the left and narrow to the right or the other way round
 * in turn, with the middle one aside by another amount. Three spots give M and how far aside
 * the lamp is, and leave one number over, which is right for one line only. Spots of two
 * lines fit none, and are refused. The places were searched for with the ray model, for the
 * fewest such mixes taken at no loss in the height. The two ways share no number.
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

/** One line of windows across: two outer ones and one near the middle, all in the line's own places. */
export interface GaugeLine {
  /** Over the scale, mm. */
  readonly highMm: number;
  /** The outer windows, from the middle line to the left and to the right, mm. */
  readonly leftMm: number;
  readonly rightMm: number;
  /** Of the middle window, to the right of the middle line. */
  readonly asideMm: number;
  /** How tall the windows are, mm. */
  readonly windowMm: number;
  /** The steepest light they let through, mm down per mm along. */
  readonly steepest: number;
}

export interface GaugeWay {
  readonly name: 'low' | 'tall';
  readonly lines: readonly GaugeLine[];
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

const line = (highMm: number, leftMm: number, asideMm: number, rightMm: number): GaugeLine => ({
  highMm,
  leftMm,
  rightMm,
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
  lines: [
    line(12.9, 39.8, -10.4, 35.2),
    line(17.7, 35.2, 13.7, 39.8),
    line(23.5, 39.8, 7.4, 35.2),
    line(32, 35.2, -2, 39.8),
    line(42.4, 39.8, -14, 35.2),
  ],
  liftMm: BASE_MM + GAUGE_MARK_MM / 2,
  thickMm: WALL_MM,
  scaleFrom: 7,
  scaleTo: 79.5,
  plus: 0,
};
export const TALL: GaugeWay = {
  name: 'tall',
  lines: [line(45.1, 41.9, -19.8, 38.1), line(58.9, 38.1, 3.7, 41.9), line(75.3, 41.9, -5.8, 38.1)],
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
const HIGHEST = 4.5;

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
      const side = Math.max(l.leftMm, l.rightMm) * m + (m * OUTER_WINDOW_MM + (m - 1) * glow) / 2;
      if (side > OUTER_SCALE.max) continue;
      const off = heightOff(l, light);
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
  /** How far to the right of the gauge's middle line the lamp is, mm. */
  readonly lampAsideMm: number;
  /** The smallest glow whose width these readings tell, mm; null when it was not read. */
  readonly leastGlowMm: number | null;
}

export type SpotName = 'left' | 'middle' | 'right';

export type GaugeProblem =
  /** Some numbers are from one scale, some from the other. */
  | 'two-scales'
  /** The three are one line's, but the lamp is far off the gauge's middle line. */
  | 'aside'
  /** The outer spots are hardly farther apart than the windows. */
  | 'too-close'
  /** No line throws these three spots. */
  | 'not-one-line'
  /** The glow's spot is none that this light throws. */
  | 'glow-place'
  /** It ends before it starts, or is narrower than the window throws it. */
  | 'narrow'
  /** It covers the scale: a frosted bulb, or a long glow. */
  | 'wide';

export type GaugeResult =
  | { readonly ok: true; readonly measure: LampMeasure }
  | {
      readonly ok: false;
      readonly problem: GaugeProblem;
      /** For `not-one-line`: the spot that would fit the other two if it came from the next line. */
      readonly stray?: { readonly spot: SpotName; readonly from: 'nearer' | 'farther' };
      /** For `aside`: how far to the right of the middle line the lamp is, mm. */
      readonly lampAsideMm?: number;
    };

/** The eye takes a spot to end where it falls to about this share of its brightest. */
const SEEN_EDGE = 0.15;
/** A reading is good to one mark, 1 mm; two of them to this. */
const TWO_READINGS_MM = Math.SQRT2;
/** Beyond this share of it, a glow width is not told. */
const GLOW_TOLERANCE = 0.2;
/** Of the usual bulb: the glow's height moves the spots outward a little. */
const USUAL_GLOW_HEIGHT_MM = 4;
/** How far off its middle line the gauge takes a lamp, mm, and what the readings blur of that. */
export const MOST_ASIDE_MM = 3;
/**
 * The three spots of one line miss their places by no more than this, as a sum of squares, mm²,
 * with every one read a mark off. Set by the ray model: lower refuses good readings, higher
 * takes spots of two lines for one.
 */
const MISFIT_MM2 = 4.6;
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

const windowsOf = (l: GaugeLine): readonly number[] => [-l.leftMm, l.asideMm, l.rightMm];

/** How much the windows of a line are spread: what one mark does to the spots' spread, it divides. */
function spread(l: GaugeLine): number {
  const x = windowsOf(l);
  const mean = x.reduce((a, b) => a + b, 0) / x.length;
  return Math.sqrt(x.reduce((a, b) => a + (b - mean) ** 2, 0));
}

const heightOff = (l: GaugeLine, light: number): number =>
  (light - l.highMm) ** 2 / l.highMm / spread(l);

/** One line's best account of three spots. */
interface Fit {
  readonly line: GaugeLine;
  readonly light: number;
  /** The lamp to the right of the middle line, mm. */
  readonly aside: number;
  /** Between the spots and where this light throws them, mm². */
  readonly misfit: number;
  /** The same, and for a lamp farther aside than anybody sets the gauge. */
  readonly doubt: number;
}

/** Every line's account of the three spots, best first: windows `x` land at `f·x − (M − 1)·aside`. */
function fits(way: GaugeWay, spots: readonly number[]): Fit[] {
  const mean = (v: readonly number[]): number => v.reduce((a, b) => a + b, 0) / v.length;
  return way.lines
    .flatMap((line): Fit[] => {
      const x = windowsOf(line);
      const [mx, mp] = [mean(x), mean(spots)];
      const f =
        x.reduce((sum, v, i) => sum + (v - mx) * ((spots[i] ?? 0) - mp), 0) / spread(line) ** 2;
      const [lowest, highest] = [LOWEST * line.highMm, HIGHEST * line.highMm];
      if (f < spotFactor(line, highest) || f > spotFactor(line, lowest)) return [];
      const light = bisect((v) => spotFactor(line, v) < f, lowest, highest);
      const pushed = mp - f * mx;
      const misfit = x.reduce((sum, v, i) => sum + ((spots[i] ?? 0) - f * v - pushed) ** 2, 0);
      const m1 = magnification(light, line.highMm) - 1;
      const beyond = Math.max(0, Math.abs(pushed) - MOST_ASIDE_MM * m1);
      return [{ line, light, aside: -pushed / m1, misfit, doubt: misfit + 1.5 * beyond ** 2 }];
    })
    .sort((a, b) => a.doubt - b.doubt);
}

/** Which one spot, taken from the next line, explains three that are no line's; null when none does. */
function strayOf(
  way: GaugeWay,
  spots: readonly number[],
): { spot: SpotName; from: 'nearer' | 'farther' } | null {
  let best: { spot: SpotName; from: 'nearer' | 'farther'; misfit: number } | null = null;
  way.lines.forEach((line, i) => {
    for (const step of [-1, 1] as const) {
      const other = way.lines[i + step];
      if (!other) continue;
      const least = LOWEST * Math.max(line.highMm, other.highMm);
      (['left', 'middle', 'right'] as const).forEach((spot, stray) => {
        for (let light = least; light < HIGHEST * line.highMm; light *= 1.015) {
          let [above, below] = [0, 0];
          const off = windowsOf(line).map((x, k) => {
            const from = k === stray ? other : line;
            const at = k === stray ? (windowsOf(other)[k] ?? 0) : x;
            const m1 = magnification(light, from.highMm) - 1;
            const d = (spots[k] ?? 0) - at * spotFactor(from, light);
            above -= d * m1;
            below += m1 * m1;
            return { d, m1 };
          });
          const aside = Math.max(-MOST_ASIDE_MM, Math.min(MOST_ASIDE_MM, above / below));
          const misfit = off.reduce((sum, { d, m1 }) => sum + (d + aside * m1) ** 2, 0);
          if (!best || misfit < best.misfit)
            best = { spot, from: step < 0 ? 'nearer' : 'farther', misfit };
        }
      });
    }
  });
  const found = best as { spot: SpotName; from: 'nearer' | 'farther'; misfit: number } | null;
  return found && found.misfit < MISFIT_MM2 ? { spot: found.spot, from: found.from } : null;
}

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
  const spots = [
    way.plus - readings.left,
    readings.middle - way.plus - MIDDLE_ZERO_MM,
    readings.right - way.plus,
  ];
  const [best] = fits(way, spots);
  if (!best) return { ok: false, problem: 'too-close' };
  if (best.doubt > MISFIT_MM2) {
    const stray = strayOf(way, spots);
    if (stray) return { ok: false, problem: 'not-one-line', stray };
    return best.misfit < MISFIT_MM2 / 2
      ? { ok: false, problem: 'aside', lampAsideMm: best.aside }
      : { ok: false, problem: 'not-one-line' };
  }
  const { line: l, light, aside } = best;
  let told: { glowMm: number | null; leastGlowMm: number | null } = {
    glowMm: null,
    leastGlowMm: null,
  };
  if (glow) {
    const zero = way.plus + MIDDLE_ZERO_MM;
    const seen = glowOf(way, light, aside, glow.from - zero, glow.to - zero);
    if (typeof seen === 'string') return { ok: false, problem: seen };
    told = seen;
  }
  return {
    ok: true,
    measure: {
      way,
      line: l,
      heightMm: light + way.liftMm,
      heightOffMm: heightOff(l, light),
      lampAsideMm: aside,
      ...told,
    },
  };
}
