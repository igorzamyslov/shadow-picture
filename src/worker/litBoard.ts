/**
 * The board as the lamp lights it: the simulated soft shadow multiplied into a
 * warm cos/d² falloff, as display RGBA.
 *
 * Baked on the CPU rather than in a shader because the shadow field is already
 * a CPU raster and the falloff needs only the lamp position — one texture
 * upload carries both. The board in the 3D view shows this unlit (no three.js
 * shadows on it), so the shadow is never drawn twice.
 */

import { type Field, type RasterImage } from '../core/raster';
import { type Scene } from '../core/types';

/** Warm tungsten tint for the lit board, display-referred. */
const WARM: readonly [number, number, number] = [1.0, 0.8, 0.56];
/**
 * Irradiance falls as cos/d² = Lz/d³ — far too steep to show linearly on a
 * screen (the corners would be black). A gentle power compresses it the way a
 * phone camera's exposure does in the reference photos.
 */
const FALLOFF_GAMMA = 0.3;
/** Display level at the reference radius (30 % of the board's long side). */
const LEVEL_AT_REF = 0.8;
/**
 * The umbra as a share of the lit level at the same spot. In the reference
 * photos (4, 6, 8) the shadow is nearly black-brown against a bright board:
 * the only light reaching it is the room's faint bounce, which falls off with
 * the lamp like everything else, so it scales with the lit level rather than
 * sitting on a fixed floor (a floor read as pale grey on screen).
 */
const UMBRA_RATIO = 0.08;
export function litBoardRgba(scene: Scene, field: Field): RasterImage {
  const { width, height } = field;
  const { board, lamp } = scene;
  const px = board.width / width;
  const lz = lamp.heightMm;
  const rRef = 0.3 * Math.max(board.width, board.height);
  const eRef = (lz / Math.hypot(rRef, lz)) ** 3;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const wy = board.height / 2 - (y + 0.5) * px;
    for (let x = 0; x < width; x++) {
      const wx = -board.width / 2 + (x + 0.5) * px;
      const i = y * width + x;
      const d = Math.hypot(wx - lamp.x, wy - lamp.y, lz);
      const e = (lz / d) ** 3 / eRef;
      const v = LEVEL_AT_REF * e ** FALLOFF_GAMMA;
      const lit = 1 - Math.min(1, Math.max(0, field.data[i] ?? 0));
      const umbra = UMBRA_RATIO * Math.min(1, v);
      const level = umbra + (v - umbra) * lit;
      // Above 1 the light burns toward white: that is the halo round the lamp.
      const over = Math.min(1, Math.max(0, level - 1));
      const k = i * 4;
      for (let c = 0; c < 3; c++) {
        const w = WARM[c] ?? 1;
        data[k + c] = 255 * (w * Math.min(1, level) + (1 - w) * over);
      }
      data[k + 3] = 255;
    }
  }
  return { width, height, data };
}
