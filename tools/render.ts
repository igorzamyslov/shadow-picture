/**
 * Diagnostic renderer: solve a few targets and write PNGs showing what the
 * result would actually look like on a wall.
 *
 * Run with `npm run render`. Output lands in `tools/out/`.
 */
import { mkdirSync } from 'node:fs';
import { PanelStrip } from './png';
import {
  type Mask,
  type RasterImage,
  binarize,
  createMask,
  gridForWall,
  mmPerPixel,
  pixelToWorld,
  rasterizeRing,
  worldToPixel,
} from '../src/core/raster';
import { defaultScene, magnificationBand } from '../src/core/scene';
import { renderSampledShadow } from '../src/core/shadow';
import { solve } from '../src/core/solve';
import { type SceneConfig } from '../src/core/types';

function raster(size: number, inside: (u: number, v: number) => boolean): RasterImage {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const value = inside(i / size, j / size) ? 0 : 255;
      const k = (j * size + i) * 4;
      data[k] = value;
      data[k + 1] = value;
      data[k + 2] = value;
      data[k + 3] = 255;
    }
  }
  return { width: size, height: size, data };
}

const heart = (u: number, v: number): boolean => {
  const x = (u - 0.5) * 2.5;
  const y = (0.62 - v) * 2.5;
  const t = x * x + y * y - 1;
  return t * t * t - x * x * y * y * y <= 0;
};
const bird = (u: number, v: number): boolean => {
  const x = u - 0.5;
  const y = v - 0.52;
  if ((x / 0.13) ** 2 + (y / 0.075) ** 2 <= 1) return true;
  for (const dir of [-1, 1]) {
    const wx = dir * x;
    if (wx < 0.04 || wx > 0.44) continue;
    const t = (wx - 0.04) / 0.4;
    const centre = -0.06 - 0.26 * Math.sin(t * 1.35);
    if (Math.abs(y - centre) < 0.085 * (1 - 0.75 * t)) return true;
  }
  return false;
};
const cat = (u: number, v: number): boolean => {
  const x = (u - 0.5) * 2;
  const y = (0.55 - v) * 2;
  if ((x / 0.55) ** 2 + (y / 0.5) ** 2 <= 1) return true;
  for (const dir of [-1, 1]) {
    const ex = dir * x - 0.18;
    if (ex > 0 && ex < 0.34 && y > 0.3 && y < 0.3 + (0.34 - ex) * 1.9) return true;
  }
  return false;
};

const OUT = 320;

interface Variant {
  readonly name: string;
  readonly fn: (u: number, v: number) => boolean;
  readonly bulbDiameter?: number;
  readonly detail?: number;
  readonly abstraction?: number;
}

function resample(grid: { width: number; height: number }, source: Mask): Mask {
  const out = createMask(grid.width, grid.height);
  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      const sx = Math.min(source.width - 1, Math.floor(((x + 0.5) / grid.width) * source.width));
      const sy = Math.min(source.height - 1, Math.floor(((y + 0.5) / grid.height) * source.height));
      out.data[y * grid.width + x] = source.data[sy * source.width + sx] ?? 0;
    }
  }
  return out;
}

function render(v: Variant): void {
  const scene: SceneConfig = defaultScene(1, 400, v.bulbDiameter ?? 25);
  const grid = gridForWall(scene.wall, 260);
  const target = resample(grid, binarize(raster(256, v.fn), 128));

  const started = Date.now();
  const result = solve({
    scene,
    grid,
    target,
    ...(v.detail === undefined ? {} : { detail: v.detail }),
    ...(v.abstraction === undefined ? {} : { abstraction: v.abstraction }),
    seed: 12,
  });
  const ms = Date.now() - started;
  const { assembly } = result;
  const m = assembly.metrics;

  const outGrid = gridForWall(scene.wall, OUT);
  const shadow = renderSampledShadow(outGrid, scene, assembly.pieces, 64);

  const heights = new Float32Array(outGrid.width * outGrid.height);
  let maxTop = 1;
  for (const piece of assembly.pieces) {
    const mask = createMask(outGrid.width, outGrid.height);
    rasterizeRing(outGrid, piece.base, mask);
    for (let i = 0; i < mask.data.length; i++) {
      if (mask.data[i] === 1 && piece.top > (heights[i] ?? 0)) heights[i] = piece.top;
    }
    maxTop = Math.max(maxTop, piece.top);
  }

  const strip = new PanelStrip(outGrid.width, outGrid.height, 3);
  for (let y = 0; y < outGrid.height; y++) {
    for (let x = 0; x < outGrid.width; x++) {
      const i = y * outGrid.width + x;
      const world = pixelToWorld(outGrid, x, y);
      const inTarget = v.fn(
        (world.x + scene.wall.width / 2) / scene.wall.width,
        (scene.wall.height / 2 - world.y) / scene.wall.height,
      );
      strip.set(0, x, y, inTarget ? 26 : 240, inTarget ? 26 : 240, inTarget ? 26 : 238);
      const lit = 1 - Math.min(1, Math.max(0, shadow.data[i] ?? 0));
      const k = 0.1 + 0.9 * lit;
      strip.set(1, x, y, 250 * k, 240 * k, 222 * k);
      const top = heights[i] ?? 0;
      if (top > 0) {
        const f = top / maxTop;
        strip.set(2, x, y, 120 + 135 * f, 88 + 105 * f, 52 + 70 * f);
      } else strip.set(2, x, y, 246, 246, 244);
    }
  }
  const bulbPx = worldToPixel(outGrid, { x: scene.bulb.center.x, y: scene.bulb.center.y });
  const bulbR = scene.bulb.radius / mmPerPixel(outGrid);
  for (let dy = -Math.ceil(bulbR); dy <= Math.ceil(bulbR); dy++) {
    for (let dx = -Math.ceil(bulbR); dx <= Math.ceil(bulbR); dx++) {
      if (Math.hypot(dx, dy) > bulbR) continue;
      strip.set(1, Math.round(bulbPx.x + dx), Math.round(bulbPx.y + dy), 255, 248, 210);
      strip.set(2, Math.round(bulbPx.x + dx), Math.round(bulbPx.y + dy), 255, 210, 90);
    }
  }
  strip.write(`tools/out/${v.name}.png`);

  const band = magnificationBand(scene, 30);
  const pct = (x: number): string => `${(x * 100).toFixed(0)}%`;
  const tops = assembly.pieces.map((p) => p.top);
  // eslint-disable-next-line no-console
  console.log(
    [
      v.name.padEnd(22),
      `n=${String(m.pieceCount).padStart(3)}`,
      `IoU=${pct(m.softIou).padStart(4)}`,
      `contrast=${pct(m.contrast).padStart(4)}`,
      `cov=${pct(m.coverage).padStart(4)}`,
      `prec=${pct(m.precision).padStart(4)}`,
      `tell=${pct(m.tellTale).padStart(4)}`,
      `filament=${(m.filamentMm3 / 1000).toFixed(0)}cm3`,
      `(solid ${(m.volumeMm3 / 1000).toFixed(0)})`,
      `h=${Math.min(...tops).toFixed(0)}..${Math.max(...tops).toFixed(0)}mm`,
      `band=${band.min.toFixed(2)}..${band.max.toFixed(2)}`,
      `${String(ms)}ms`,
    ].join('  '),
  );
}

mkdirSync('tools/out', { recursive: true });
render({ name: 'heart', fn: heart });
render({ name: 'bird', fn: bird });
render({ name: 'cat', fn: cat });
render({ name: 'cat-faithful', fn: cat, abstraction: 0.05 });
render({ name: 'cat-abstract', fn: cat, abstraction: 1 });
render({ name: 'cat-few', fn: cat, detail: 0.1 });
render({ name: 'cat-many', fn: cat, detail: 1 });
render({ name: 'heart-60mm', fn: heart, bulbDiameter: 60 });
