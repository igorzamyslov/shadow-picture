/**
 * What was read off the lamp gauge, checked together and put into words. The readings check each
 * other, so an impossible set says which of them is likely misread.
 */

import {
  type GaugeProblem,
  type GaugeSize,
  type LampMeasure,
  GAUGE_SIZES,
  MIDDLE_SCALE,
  OUTER_SCALE,
  gaugeSize,
  measureLamp,
  readsWell,
} from '../core/gauge';
import { checkNumber, formatNumber } from './fieldRules';
import { type Design } from './settings';

/** What is typed, in the order it is read. */
export interface TypedReadings {
  readonly size: string;
  readonly left: string;
  readonly right: string;
  readonly from: string;
  readonly to: string;
}
export const NOTHING_READ = { left: '', right: '', from: '', to: '' } as const;

export type Checked =
  /** Something is still to be typed: nothing to complain about yet. */
  | { readonly kind: 'incomplete'; readonly text: string }
  | { readonly kind: 'wrong'; readonly text: string }
  | { readonly kind: 'read'; readonly size: GaugeSize; readonly measure: LampMeasure };

const NAMES = {
  size: 'Size on the gauge',
  left: 'Left spot',
  right: 'Right spot',
  from: 'Middle spot from',
  to: 'Middle spot to',
} as const;

const RANGE = {
  size: { min: 1, max: GAUGE_SIZES.length },
  left: OUTER_SCALE,
  right: OUTER_SCALE,
  from: MIDDLE_SCALE,
  to: MIDDLE_SCALE,
} as const;

const ORDER = ['size', 'left', 'right', 'from', 'to'] as const;

function problemWords(problem: GaugeProblem, size: GaugeSize): string {
  const n = String(size.number);
  switch (problem) {
    case 'too-close':
      return `The left and the right spot are too close together for size ${n}. Check the size and both spots. If they are right, your light is much higher than this gauge is for: type a rough height, then print the gauge again.`;
    case 'too-far':
      return `The left and the right spot are too far apart for size ${n}. Check the size and both spots. If they are right, your light is much lower than this gauge is for: type a rough height, then print the gauge again.`;
    case 'midway':
      return 'The middle spot is not where the left and the right one say it should be. Read all three again without moving the gauge, the middle one on its own scale.';
    case 'narrow':
      return 'The middle spot ends too soon after it starts. Read both of its ends again, out to where the light fades.';
    case 'wide':
      return 'The middle spot covers its whole scale. The glow is too wide for a clear shadow: take a clear bulb with a small glowing part.';
  }
}

export function checkReadings(typed: TypedReadings): Checked {
  const values = { size: 0, left: 0, right: 0, from: 0, to: 0 };
  const missing = ORDER.filter((k) => typed[k].trim() === '');
  for (const k of ORDER) {
    if (missing.includes(k)) continue;
    const { min, max } = RANGE[k];
    const check = checkNumber(typed[k], min, max);
    if (!check.ok)
      return {
        kind: 'wrong',
        text: `${NAMES[k]}: the gauge reads from ${String(min)} to ${String(max)}.`,
      };
    values[k] = check.value;
  }
  const [first] = missing;
  if (first) return { kind: 'incomplete', text: `Type "${NAMES[first]}" first.` };
  const size = gaugeSize(values.size);
  if (!size) return { kind: 'wrong', text: 'The size is a whole number, raised behind the wall.' };
  const result = measureLamp(size, values);
  return result.ok
    ? { kind: 'read', size, measure: result.measure }
    : { kind: 'wrong', text: problemWords(result.problem, size) };
}

const half = (v: number): number => Math.round(v * 2) / 2;

/** The measured lamp as settings: the person's own from then on, and one step to undo. */
export function measuredDesign({ heightMm, glowMm }: LampMeasure): Partial<Design> {
  return {
    lampHeightMm: half(heightMm),
    autoHeight: false,
    ...(glowMm === null ? {} : { emitterLateralMm: Math.min(40, half(glowMm)) }),
  };
}

/** "Light 62 mm above the surface; glow about 9 mm wide." and what is not so sure about it. */
export function measureWords(size: GaugeSize, measure: LampMeasure, glowNow: number): string {
  const { heightMm, glowMm, leastGlowMm } = measure;
  const light = `Light ${formatNumber(half(heightMm))} mm above the surface`;
  const glow =
    glowMm === null
      ? `. The glow is too small to measure here (under about ${String(Math.ceil(leastGlowMm))} mm), so its width stays at ${formatNumber(glowNow)} mm.`
      : `; glow about ${String(Math.round(glowMm))} mm wide.`;
  const better = readsWell(size, heightMm)
    ? ''
    : ` This size is made for ${String(size.fromMm)} to ${String(size.toMm)} mm, so take this as a first guess: use it, then print the gauge again and read once more.`;
  return light + glow + better;
}
