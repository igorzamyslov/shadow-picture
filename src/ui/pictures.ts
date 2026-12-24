/**
 * Turning pictures into board-sized masks, plus the built-in examples.
 *
 * The board takes its aspect from the picture, so the picture maps onto the
 * board edge to edge. A silhouette is a second picture on the same board: it
 * is fitted inside (aspect kept, centred) rather than stretched, because
 * stretching a heart into a 3:2 board would make it a different heart.
 */

import { fixtureMask } from '../core/fixtures';
import {
  type GridSpec,
  type Mask,
  type RasterImage,
  createMask,
  gridForBoard,
  rasterizeRing,
  resampleMask,
} from '../core/raster';
import { type BoardExtents, type Vec2 } from '../core/types';

/** Mask → black-on-white RGBA, so examples flow through the same path as files. */
export function maskToRaster(mask: Mask): RasterImage {
  const data = new Uint8ClampedArray(mask.width * mask.height * 4);
  for (let i = 0; i < mask.data.length; i++) {
    const v = mask.data[i] === 1 ? 0 : 255;
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  return { width: mask.width, height: mask.height, data };
}

/** `mask` scaled to fit inside a `width × height` raster, centred, aspect kept. */
export function fitMask(mask: Mask, width: number, height: number): Mask {
  const out = createMask(width, height);
  const s = Math.min(width / mask.width, height / mask.height);
  const w = mask.width * s;
  const h = mask.height * s;
  const ox = (width - w) / 2;
  const oy = (height - h) / 2;
  for (let y = 0; y < height; y++) {
    const sy = Math.floor((y + 0.5 - oy) / s);
    if (sy < 0 || sy >= mask.height) continue;
    for (let x = 0; x < width; x++) {
      const sx = Math.floor((x + 0.5 - ox) / s);
      if (sx < 0 || sx >= mask.width) continue;
      out.data[y * width + x] = mask.data[sy * mask.width + sx] ?? 0;
    }
  }
  return out;
}

/** The picture's mask on `grid`: the board already has the picture's aspect. */
export function boardMask(mask: Mask, grid: GridSpec): Mask {
  return resampleMask(mask, grid.width, grid.height);
}

const EXAMPLE_PX = 512;
const EXAMPLE_BOARD: BoardExtents = { width: 400, height: 400 };

/** The head in profile — the reference target the core was tuned on. */
export function headExample(): RasterImage {
  return maskToRaster(fixtureMask('head', gridForBoard(EXAMPLE_BOARD, EXAMPLE_PX)));
}

/**
 * A heart for mosaic mode (photos 3–4), about a third of the board across and
 * centred, which is where the head example's lamp lands.
 */
export function heartExample(): RasterImage {
  const grid = gridForBoard(EXAMPLE_BOARD, EXAMPLE_PX);
  const ring: Vec2[] = [];
  const k = 200;
  const scale = 4.4;
  // The classic heart curve; sampled clockwise in t, so reverse for CCW.
  for (let i = k - 1; i >= 0; i--) {
    const t = (i * 2 * Math.PI) / k;
    ring.push({
      x: scale * 16 * Math.sin(t) ** 3,
      y:
        scale * (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) +
        10,
    });
  }
  const mask = createMask(grid.width, grid.height);
  rasterizeRing(grid, ring, mask);
  return maskToRaster(mask);
}

/**
 * Board outline segments of a mask: one segment per pixel edge between inside
 * and outside, in world mm (x0, y0, x1, y1 per segment). Staircased at the
 * mask's pitch, which at ~1 mm is finer than the line drawn.
 */
export function maskOutline(mask: Mask, board: BoardExtents): Float32Array {
  const px = board.width / mask.width;
  const py = board.height / mask.height;
  const left = -board.width / 2;
  const top = board.height / 2;
  const at = (x: number, y: number): boolean =>
    x >= 0 && y >= 0 && x < mask.width && y < mask.height && mask.data[y * mask.width + x] === 1;
  const out: number[] = [];
  for (let y = 0; y <= mask.height; y++) {
    for (let x = 0; x <= mask.width; x++) {
      const here = at(x, y);
      // Edge above pixel (x, y), horizontal.
      if (x < mask.width && here !== at(x, y - 1)) {
        out.push(left + x * px, top - y * py, left + (x + 1) * px, top - y * py);
      }
      // Edge left of pixel (x, y), vertical.
      if (y < mask.height && here !== at(x - 1, y)) {
        out.push(left + x * px, top - y * py, left + x * px, top - (y + 1) * py);
      }
    }
  }
  return new Float32Array(out);
}
