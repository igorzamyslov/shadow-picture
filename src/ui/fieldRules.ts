/**
 * The rules and words of the rail's fields, kept apart from the components so they can be tested
 * alone: what a typed number means, the sliders' values in words, and why the lamp measure cannot
 * be used yet.
 */

import { GAUGE_RADIUS_MM } from '../core/gauge';
import { SOCKET_KEEP_OUT_MM } from '../core/scene';
import { gapRange } from '../core/sizes';
import { type Settings, lampHeightFromGnomon } from './settings';
import { BOARD_MAX_MM, BOARD_MIN_MM } from './limits';
import { lengthWords } from './words';

/** The lamp heights the solver takes. */
export const LAMP_MIN_MM = 12;
export const LAMP_MAX_MM = 2000;

export interface Range {
  readonly min: number;
  readonly max: number;
}

/** What a picture's threshold can be: greys below it are dark. */
export const THRESHOLD: Range = { min: 1, max: 255 };

/** The id of a picture's threshold slider, so that a note can lead to it. */
export const thresholdId = (kind: 'picture' | 'silhouette'): string => `${kind}-threshold`;

/** The fields a note about the printer leads to. */
export const PRINTER_FIELD_IDS = { bed: 'bed-width', height: 'print-height' } as const;

/** What each field allows, and so what a stored setting must be inside to be taken back. */
export const RANGES = {
  pieces: { min: 0, max: 1 },
  // A place between the most compact and the most spread that works at this size (`clusterAt`).
  clusterPosition: { min: 0, max: 1 },
  boardLongMm: { min: BOARD_MIN_MM, max: BOARD_MAX_MM },
  // At any size; the field allows what works at the size there is (`gapRange`).
  gapMm: gapRange(BOARD_MAX_MM),
  lampHeightMm: { min: LAMP_MIN_MM, max: LAMP_MAX_MM },
  glassDiameterMm: { min: 10, max: 300 },
  emitterLateralMm: { min: 0, max: 40 },
  emitterAxialMm: { min: 0, max: 40 },
  bedWidthMm: { min: 100, max: 2000 },
  bedDepthMm: { min: 100, max: 2000 },
  bedHeightMm: { min: 50, max: 2000 },
  // Never narrower than the room the solver keeps for a bare lamp holder.
  fittingMm: { min: 2 * SOCKET_KEEP_OUT_MM, max: 400 },
} as const satisfies Partial<Record<keyof Settings, Range>>;

/**
 * How far from the centre the lamp can stand along one side of the board, in whole millimetres,
 * which is what a click on the board and the fields give.
 */
export function lampReach(boardSideMm: number): Range {
  const half = Math.floor(boardSideMm / 2);
  return { min: -half, max: half };
}

export function clampTo(value: number, { min, max }: Range): number {
  return Math.max(min, Math.min(max, value));
}

/** A number as a field shows it: at most two decimals, no trailing zeros. */
export function formatNumber(v: number): string {
  return String(Math.round(v * 100) / 100);
}

export type NumberCheck =
  { readonly ok: true; readonly value: number } | { readonly ok: false; readonly message: string };

/**
 * What a typed number means under the field's rules. A comma is a decimal point. The message names
 * the allowed range in the field's unit.
 */
export function checkNumber(text: string, min?: number, max?: number, unit?: string): NumberCheck {
  const trimmed = text.trim().replace(',', '.');
  const u = unit ? ` ${unit}` : '';
  if (trimmed === '') return { ok: false, message: 'Enter a number.' };
  const v = Number(trimmed);
  if (!Number.isFinite(v))
    return { ok: false, message: 'Not a number. Use digits, with one decimal point.' };
  const tooSmall = min !== undefined && v < min;
  const tooBig = max !== undefined && v > max;
  if (tooSmall || tooBig) {
    if (min !== undefined && max !== undefined) {
      return {
        ok: false,
        message: `Must be between ${formatNumber(min)} and ${formatNumber(max)}${u}.`,
      };
    }
    if (min !== undefined)
      return { ok: false, message: `Must be at least ${formatNumber(min)}${u}.` };
    if (max !== undefined)
      return { ok: false, message: `Must be at most ${formatNumber(max)}${u}.` };
  }
  return { ok: true, value: v };
}

const UNIT_MM: Readonly<Record<string, number>> = { mm: 1, cm: 10, m: 1000 };
const LENGTH = /^([+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+))\s*(mm|cm|m)?$/i;

const NUMBER = String.raw`(\d+(?:[.,]\d*)?|[.,]\d+)`;
const FOOT = String.raw`\s*(?:ft|feet|foot|['′’])`;
const INCH = String.raw`\s*(?:inch|inches|in|["″”]|'')`;
/** `4 ft`, `6' 6"`, `6'6`, `40 in`, `40"`. */
const FEET = new RegExp(`^${NUMBER}${FOOT}(?:\\s*${NUMBER}(?:${INCH})?)?$`, 'i');
const INCHES = new RegExp(`^${NUMBER}${INCH}$`, 'i');
const INCH_MM = 25.4;

/**
 * Feet and inches in mm, for people who measure a wall in them; null when it is neither. A size is
 * taken to the millimetre, as "1.219 m" is what the field then says; a small one stays exact.
 */
function imperial(text: string): number | null {
  const num = (s: string | undefined): number => Number((s ?? '0').replace(',', '.'));
  const inches = INCHES.exec(text);
  const feet = inches ? null : FEET.exec(text);
  if (!inches && !feet) return null;
  const mm = INCH_MM * (inches ? num(inches[1]) : 12 * num(feet?.[1]) + num(feet?.[2]));
  return mm >= 100 ? Math.round(mm) : Math.round(mm * 100) / 100;
}

/** From here up a field holds a size a person may think of in metres. */
const METRES_FROM_MM = 1000;

/**
 * What a typed length means, in mm: "1.5 m", "150cm", "2,4 m", "4 ft", and a number alone is millimetres. In
 * a field that reaches metres, a number alone that is out of range but right in metres or
 * centimetres is told how to say so, as the likelier slip; in millimetres too, for a phone's keypad
 * has no letters.
 */
export function checkLength(text: string, min?: number, max?: number): NumberCheck {
  const typed = text.trim();
  const large = max === undefined || max >= METRES_FROM_MM;
  const like = large ? '400 mm, 1.5 m or 4 ft' : '45 or 45 mm';
  if (typed === '') return { ok: false, message: `Enter a size, like ${like}.` };
  const match = LENGTH.exec(typed);
  const other = match ? null : imperial(typed);
  if (!match && other === null) return { ok: false, message: `Not a size. Type it like ${like}.` };
  const unit = other === null ? match?.[2]?.toLowerCase() : 'ft';
  const number = Number((match?.[1] ?? '').replace(',', '.'));
  // Micrometres mean nothing here, and 0.07 m is 70.00000000000001 mm.
  const value = other ?? Math.round(number * (UNIT_MM[unit ?? 'mm'] ?? 1) * 1000) / 1000;
  const inside = (v: number): boolean =>
    (min === undefined || v >= min) && (max === undefined || v <= max);
  if (inside(value)) return { ok: true, value };
  const range =
    min !== undefined && max !== undefined
      ? `Must be between ${lengthWords(min)} and ${lengthWords(max)}.`
      : min !== undefined
        ? `Must be at least ${lengthWords(min)}.`
        : `Must be at most ${lengthWords(max ?? 0)}.`;
  const meant =
    unit === undefined && large
      ? ['m', 'cm'].find((u) => inside(number * (UNIT_MM[u] ?? 1)))
      : undefined;
  if (meant === undefined) return { ok: false, message: range };
  const inMm = formatNumber(number * (UNIT_MM[meant] ?? 1));
  return {
    ok: false,
    message: `${range} For ${formatNumber(number)} ${meant}, type the ${meant} too, or ${inMm}.`,
  };
}

/** The blocks slider's value in words, for a screen reader. */
export function piecesWords(v: number): string {
  if (v <= 0.05) return 'Fewest blocks';
  if (v < 0.35) return 'Few blocks';
  if (v <= 0.65) return 'A middling number of blocks';
  if (v < 0.95) return 'Many blocks';
  return 'Most blocks';
}

/** The cluster slider's value in words, for a screen reader. */
export function clusterWords(share: number): string {
  if (share < 0.2) return 'Compact, close round the lamp';
  if (share < 0.45) return 'Fairly compact';
  if (share <= 0.55) return 'Middling';
  if (share < 0.8) return 'Fairly spread';
  return 'Spread, far from the lamp';
}

/** Why the gnomon's figure cannot be used yet, or null when it can. */
export function gnomonProblem(tip: string): string | null {
  if (tip.trim() === '')
    return `Enter where the tip of the shadow is, over ${String(GAUGE_RADIUS_MM)} mm from the lamp.`;
  const typed = checkNumber(tip);
  if (!typed.ok) return typed.message;
  const height = lampHeightFromGnomon(typed.value);
  if (height === null) {
    return `The tip is always more than ${String(GAUGE_RADIUS_MM)} mm from the lamp. Measure from the middle of the lamp.`;
  }
  if (height > LAMP_MAX_MM) {
    return `That puts the light ${height.toFixed(0)} mm up, and the most is ${lengthWords(LAMP_MAX_MM)}. Check that the post stands ${String(GAUGE_RADIUS_MM)} mm from the lamp, and measure again.`;
  }
  return null;
}
