/**
 * What was read off the lamp gauge, checked together and put into words. The readings check each
 * other, so an impossible set says which of them is likely misread.
 */

import {
  type GaugeProblem,
  type GaugeResult,
  type LampMeasure,
  MIDDLE_SCALE,
  OUTER_SCALE,
  TALL,
  measureLamp,
} from '../core/gauge';
import { checkNumber, formatNumber } from './fieldRules';
import { type Design } from './settings';

/** What is typed, in the order it is read. */
export interface TypedReadings {
  readonly left: string;
  readonly middle: string;
  readonly right: string;
  /** Both, or neither: they are for the glow alone. */
  readonly glowFrom: string;
  readonly glowTo: string;
}
export const NOTHING_READ: TypedReadings = {
  left: '',
  middle: '',
  right: '',
  glowFrom: '',
  glowTo: '',
};

export type Checked =
  /** Something is still to be typed: nothing to complain about yet. */
  | { readonly kind: 'incomplete'; readonly text: string }
  | { readonly kind: 'wrong'; readonly text: string }
  | { readonly kind: 'read'; readonly measure: LampMeasure };

/** The names on the sheet, which are the labels of the fields. */
export const READING_NAMES = {
  left: 'Left spot',
  middle: 'Middle spot',
  right: 'Right spot',
  glowFrom: 'Glow from',
  glowTo: 'Glow to',
} as const satisfies Record<keyof TypedReadings, string>;

const RANGE = {
  left: OUTER_SCALE,
  middle: MIDDLE_SCALE,
  right: OUTER_SCALE,
  glowFrom: MIDDLE_SCALE,
  glowTo: MIDDLE_SCALE,
} as const;

const ORDER = ['left', 'middle', 'right', 'glowFrom', 'glowTo'] as const;

const PROBLEMS: Readonly<Record<GaugeProblem, string>> = {
  'two-scales':
    'Some numbers are over 100 and some are not. Read them all from the plate that lies flat.',
  aside:
    'The lamp is too far to one side of the gauge. Point its middle straight at the lamp and read again.',
  'too-close':
    'The spots are too close together to tell the height: the gauge stands too far from the lamp. Move it closer, or read a line farther from the wall.',
  'not-one-line':
    'These three spots do not go together. Read them again, all from one line across, without moving the gauge.',
  'glow-place':
    'The spot you read for the glow is not where one can be. Read "Glow from" and "Glow to" again on the middle scale, or leave both empty.',
  narrow:
    '"Glow to" comes too soon after "Glow from". Read both ends of the spot again, out to where the light fades.',
  wide: 'The spot you read for the glow is too wide for a clear shadow. Read it again, or take a clear bulb with a small glowing part.',
};

/** What to look at again: the one spot that seems to be from another line, or the way the gauge points. */
function problemWords(r: Extract<GaugeResult, { ok: false }>): string {
  if (r.stray) {
    const line = r.stray.from === 'nearer' ? 'nearer the wall' : 'farther from the wall';
    return `The ${r.stray.spot} spot looks like it came from the next line, ${line}. Read all three again from one line across.`;
  }
  if (r.lampAsideMm !== undefined)
    return `The lamp seems to be ${asideWords(r.lampAsideMm)}. Point the gauge straight at it and read again, all three spots from one line across.`;
  return PROBLEMS[r.problem];
}

const asideWords = (mm: number): string =>
  `about ${String(Math.round(Math.abs(mm)))} mm to the ${mm > 0 ? 'right' : 'left'} of the gauge’s middle`;

export function checkReadings(typed: TypedReadings): Checked {
  const values = { left: 0, middle: 0, right: 0, glowFrom: 0, glowTo: 0 };
  const missing = ORDER.filter((k) => typed[k].trim() === '');
  for (const k of ORDER) {
    if (missing.includes(k)) continue;
    const { min, max } = RANGE[k];
    const [low, tall] = [0, TALL.plus].map((plus) => checkNumber(typed[k], min + plus, max + plus));
    const check = low?.ok ? low : tall;
    if (!check?.ok)
      return {
        kind: 'wrong',
        text: `${READING_NAMES[k]}: the scales read ${String(min)} to ${String(max)}, or ${String(min + TALL.plus)} to ${String(max + TALL.plus)}.`,
      };
    values[k] = check.value;
  }
  const isGlow = (k: keyof TypedReadings): boolean => k === 'glowFrom' || k === 'glowTo';
  const glowMissing = missing.filter(isGlow);
  const first = missing.find((k) => !isGlow(k));
  if (first) return { kind: 'incomplete', text: `Type "${READING_NAMES[first]}" first.` };
  const [empty] = glowMissing;
  if (empty && glowMissing.length === 1)
    return {
      kind: 'incomplete',
      text: `Type "${READING_NAMES[empty]}" too, or leave both glow fields empty.`,
    };
  const { left, middle, right, glowFrom: from, glowTo: to } = values;
  const result = measureLamp({ left, middle, right, glow: empty ? null : { from, to } });
  return result.ok
    ? { kind: 'read', measure: result.measure }
    : { kind: 'wrong', text: problemWords(result) };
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

/** Where the lamp is, for whoever sets the ring by it or looks for its middle. */
export const lampPlace = ({ lampAsideMm }: LampMeasure): string =>
  Math.abs(lampAsideMm) < 1
    ? 'The lamp is within 1 mm of the gauge’s middle.'
    : `The lamp is ${asideWords(lampAsideMm)}, as you look at it. That does no harm to the height.`;

/** Past this share of the height, a mark misread matters: say how to do better. */
const ROUGH = 0.03;

/** "Light 62 mm above the surface, give or take 2 mm; glow about 9 mm wide." and what is not so sure about it. */
export function measureWords(measure: LampMeasure, glowNow: number): string {
  const { heightMm, heightOffMm, glowMm, leastGlowMm } = measure;
  const light = `Light ${formatNumber(half(heightMm))} mm above the surface, give or take ${String(Math.max(1, Math.round(heightOffMm)))} mm`;
  const keeps = `so its width stays at ${formatNumber(glowNow)} mm.`;
  const glow =
    glowMm !== null
      ? `; glow about ${String(Math.round(glowMm))} mm wide.`
      : leastGlowMm === null
        ? `. You did not read the glow, ${keeps}`
        : `. The glow is too small to measure here (under about ${String(Math.ceil(leastGlowMm))} mm), ${keeps}`;
  const better =
    heightOffMm > ROUGH * heightMm
      ? ' Move the gauge closer to the lamp, if you can, or read a line farther from the wall: that tells the height better.'
      : '';
  return light + glow + better;
}
