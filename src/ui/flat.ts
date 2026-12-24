/**
 * The shadow straight on, compared with the picture: which parts are lit that should be dark, and
 * dark that should be lit. Drawn from the very field the score was taken from (`Assembly.shadow`),
 * so what is marked is what the figures count. Pure; `FlatView.tsx` puts it on a canvas.
 */

import { CLUSTER_ZONE_FACTOR } from '../core/metrics';
import { binOfDirection } from '../core/profile';
import { type Mask, type RasterImage, resampleMask } from '../core/raster';
import { type Assembly } from '../core/types';

export const FINE = 0;
/** Light inside the picture. */
export const LEAK = 1;
/** Shadow outside the picture. */
export const SPILL = 2;

export interface FlatMarks {
  readonly width: number;
  readonly height: number;
  /** `FINE`, `LEAK` or `SPILL` for each pixel, top row first. */
  readonly marks: Uint8Array;
  readonly leaks: number;
  readonly spills: number;
}

/** Half the glow hidden: where the metrics put the shadow's edge. */
const DARK = 0.5;

/**
 * Where the shadow is not the picture. A pixel right on the picture's outline is never marked (the
 * edge is soft there and always a little off), nor is light among the blocks round the lamp, which
 * is how the piece works and is not scored either.
 */
export function flatMarks(assembly: Assembly, picture: Mask): FlatMarks | null {
  const field = assembly.shadow?.field;
  if (!field || assembly.pieces.length === 0) return null;
  const { width, height, data } = field;
  const { board } = assembly.scene;
  const { center, bins, runs } = assembly.profile;
  const target = resampleMask(picture, width, height).data;
  const px = board.width / width;
  const marks = new Uint8Array(width * height);
  let leaks = 0;
  let spills = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const wanted = target[i] === 1;
      if ((data[i] ?? 0) >= DARK === wanted) continue;
      const onOutline =
        (x > 0 && target[i - 1] !== target[i]) ||
        (x < width - 1 && target[i + 1] !== target[i]) ||
        (y > 0 && target[i - width] !== target[i]) ||
        (y < height - 1 && target[i + width] !== target[i]);
      if (onOutline) continue;
      if (wanted) {
        const dx = -board.width / 2 + (x + 0.5) * px - center.x;
        const dy = board.height / 2 - (y + 0.5) * px - center.y;
        const outline = runs[binOfDirection(bins, dx, dy)]?.[0]?.b ?? 0;
        if (Math.hypot(dx, dy) <= assembly.clusterSize * outline * CLUSTER_ZONE_FACTOR) continue;
        marks[i] = LEAK;
        leaks++;
      } else {
        marks[i] = SPILL;
        spills++;
      }
    }
  }
  return { width, height, marks, leaks, spills };
}

export type Rgb = readonly [number, number, number];

/** "#rrggbb" → its three parts. */
export function rgb(hex: string): Rgb {
  const n = Number.parseInt(hex.replace('#', ''), 16);
  return Number.isNaN(n) ? [0, 0, 0] : [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export interface FlatColors {
  readonly lit: Rgb;
  readonly shadow: Rgb;
  readonly leak: Rgb;
  readonly spill: Rgb;
}

/** The stripes of shadow outside the picture, in pixels: half stripe, half what is under it. */
const STRIPE = 6;

/**
 * The board's pixels. The two marks differ in more than hue, for eyes that do not part colours: a
 * leak is one flat colour, a spill is striped.
 */
export function paintFlat(
  field: { readonly width: number; readonly height: number; readonly data: ArrayLike<number> },
  marks: FlatMarks | null,
  colors: FlatColors,
): RasterImage {
  const { width, height } = field;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const mark = marks?.marks[i] ?? FINE;
    const striped = ((i % width) + Math.floor(i / width)) % STRIPE < STRIPE / 2;
    const hidden = Math.min(1, Math.max(0, field.data[i] ?? 0));
    for (let c = 0; c < 3; c++) {
      const under = (colors.lit[c] ?? 0) * (1 - hidden) + (colors.shadow[c] ?? 0) * hidden;
      data[i * 4 + c] =
        mark === LEAK
          ? (colors.leak[c] ?? 0)
          : mark === SPILL && striped
            ? (colors.spill[c] ?? 0)
            : under;
    }
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}
