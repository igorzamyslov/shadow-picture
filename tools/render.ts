/**
 * Diagnostic renderer: solve a few targets and write PNGs showing what the
 * result would actually look like on a wall.
 *
 * Run with `npm run render`. Output lands in `tools/out/`.
 */
import { mkdirSync } from 'node:fs';
import { PanelStrip } from './png';
import { type Mask, type RasterImage, binarize, createMask, gridForWall, mmPerPixel, pixelToWorld, rasterizeRing, worldToPixel } from '../src/core/raster';
import { defaultScene, magnificationBand, penumbraWidth } from '../src/core/scene';
import { renderSampledShadow } from '../src/core/shadow';
import { solve } from '../src/core/solve';
import { type SceneConfig, type Tile } from '../src/core/types';

/* ------------------------------- targets ------------------------------- */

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
  // Two swept wings.
  for (const dir of [-1, 1]) {
    const wx = dir * x;
    if (wx < 0.04 || wx > 0.44) continue;
    const t = (wx - 0.04) / 0.4;
    const centre = -0.06 - 0.26 * Math.sin(t * 1.35);
    const halfThickness = 0.085 * (1 - 0.75 * t);
    if (Math.abs(y - centre) < halfThickness) return true;
  }
  return false;
};

const cat = (u: number, v: number): boolean => {
  const x = (u - 0.5) * 2;
  const y = (0.55 - v) * 2;
  // head
  if ((x / 0.55) ** 2 + (y / 0.5) ** 2 <= 1) return true;
  // ears
  for (const dir of [-1, 1]) {
    const ex = dir * x - 0.18;
    if (ex > 0 && ex < 0.34 && y > 0.3 && y < 0.3 + (0.34 - ex) * 1.9) return true;
  }
  return false;
};

/* ------------------------------ rendering ------------------------------ */

const OUT_SIZE = 320;

function tileFootprintHeights(
  scene: SceneConfig,
  tiles: readonly Tile[],
  size: number,
): { height: Float32Array; decorative: Uint8Array } {
  const spec = gridForWall(scene.wall, size);
  const height = new Float32Array(spec.width * spec.height);
  const decorative = new Uint8Array(spec.width * spec.height);
  for (const tile of tiles) {
    const mask = createMask(spec.width, spec.height);
    rasterizeRing(spec, tile.outline, mask);
    for (let i = 0; i < mask.data.length; i++) {
      if (mask.data[i] !== 1) continue;
      if (tile.z > (height[i] ?? 0)) height[i] = tile.z;
      decorative[i] = tile.decorative ? 1 : 0;
    }
  }
  return { height, decorative };
}

function render(
  name: string,
  targetFn: (u: number, v: number) => boolean,
  options: { bulbDiameter: number; wall: number; tiles: number; silhouetteFn?: (u: number, v: number) => boolean },
): void {
  const targetImage = raster(256, targetFn);
  const target256 = binarize(targetImage, 128);
  const scene = defaultScene(1, options.wall, options.bulbDiameter);
  const grid = gridForWall(scene.wall, 260);

  // Resample the target onto the solver grid.
  const target: Mask = createMask(grid.width, grid.height);
  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      const sx = Math.min(255, Math.floor(((x + 0.5) / grid.width) * 256));
      const sy = Math.min(255, Math.floor(((y + 0.5) / grid.height) * 256));
      target.data[y * grid.width + x] = target256.data[sy * 256 + sx] ?? 0;
    }
  }

  let silhouette: Mask | undefined;
  if (options.silhouetteFn) {
    silhouette = binarize(raster(192, options.silhouetteFn), 128);
  }

  const started = Date.now();
  const result = solve({
    scene,
    grid,
    target,
    ...(silhouette ? { silhouette } : {}),
    tileCount: options.tiles,
    gapMm: 4,
    seed: 12,
  });
  const solveMs = Date.now() - started;
  const { assembly } = result;

  // Ground-truth soft shadow at display resolution.
  const outSpec = gridForWall(scene.wall, OUT_SIZE);
  const shadow = renderSampledShadow(outSpec, scene, assembly.tiles, assembly.standoffs, 96);
  const { height, decorative } = tileFootprintHeights(scene, assembly.tiles, OUT_SIZE);

  let maxZ = 1;
  for (const z of height) if (z > maxZ) maxZ = z;

  const strip = new PanelStrip(outSpec.width, outSpec.height, 3);
  for (let y = 0; y < outSpec.height; y++) {
    for (let x = 0; x < outSpec.width; x++) {
      const i = y * outSpec.width + x;

      // 0: the target.
      const world = pixelToWorld(outSpec, x, y);
      const u = (world.x + scene.wall.width / 2) / scene.wall.width;
      const v = (scene.wall.height / 2 - world.y) / scene.wall.height;
      const inTarget = targetFn(u, v);
      strip.set(0, x, y, inTarget ? 26 : 240, inTarget ? 26 : 240, inTarget ? 26 : 238);

      // 1: what the wall actually looks like, warm bulb, ambient bounce.
      const lit = 1 - Math.min(1, Math.max(0, shadow.data[i] ?? 0));
      const k = 0.1 + 0.9 * lit;
      strip.set(1, x, y, 250 * k, 240 * k, 222 * k);

      // 2: the piece seen face-on, brighter = further from the board.
      const z = height[i] ?? 0;
      if (z > 0) {
        const f = z / maxZ;
        if (decorative[i] === 1) strip.set(2, x, y, 90 + 60 * f, 130 + 90 * f, 200 + 40 * f);
        else strip.set(2, x, y, 120 + 135 * f, 88 + 105 * f, 52 + 70 * f);
      } else {
        strip.set(2, x, y, 246, 246, 244);
      }
    }
  }

  // Mark the bulb on the last two panels.
  const bulbPx = worldToPixel(outSpec, { x: scene.bulb.center.x, y: scene.bulb.center.y });
  const bulbR = scene.bulb.radius / mmPerPixel(outSpec);
  for (let dy = -Math.ceil(bulbR); dy <= Math.ceil(bulbR); dy++) {
    for (let dx = -Math.ceil(bulbR); dx <= Math.ceil(bulbR); dx++) {
      if (Math.hypot(dx, dy) > bulbR) continue;
      strip.set(1, Math.round(bulbPx.x + dx), Math.round(bulbPx.y + dy), 255, 248, 210);
      strip.set(2, Math.round(bulbPx.x + dx), Math.round(bulbPx.y + dy), 255, 210, 90);
    }
  }

  strip.write(`tools/out/${name}.png`);

  const band = magnificationBand(scene, 30);
  const m = assembly.tiles.map((t) => t.magnification);
  const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;
  // eslint-disable-next-line no-console
  console.log(
    [
      name.padEnd(22),
      `tiles=${String(assembly.metrics.tileCount).padStart(3)}`,
      `(${String(assembly.metrics.decorativeCount)} decorative)`,
      `IoU=${pct(assembly.metrics.softIou)}`,
      `contrast=${pct(assembly.metrics.contrast)}`,
      `cov=${pct(assembly.metrics.coverage)}`,
      `vol=${(assembly.metrics.volumeMm3 / 1000).toFixed(1)}cm3`,
      `m=${Math.min(...m).toFixed(2)}..${Math.max(...m).toFixed(2)} (band ${band.min.toFixed(2)}..${band.max.toFixed(2)})`,
      `blur≤${assembly.metrics.maxBlur.toFixed(0)}mm`,
      `hole=${assembly.metrics.unshadeableRadius.toFixed(0)}mm`,
      `fill=${pct(assembly.metrics.silhouetteFill)}`,
      `${String(solveMs)}ms`,
    ].join('  '),
  );
  if (result.unreachablePatches > 0 || result.collisionsResolved > 0 || result.occludedDropped > 0) {
    // eslint-disable-next-line no-console
    console.log(
      `${' '.repeat(22)}  unreachable=${String(result.unreachablePatches)}  collisions=${String(result.collisionsResolved)}  occluded=${String(result.occludedDropped)}`,
    );
  }
  void penumbraWidth;
}

mkdirSync('tools/out', { recursive: true });
render('heart-25mm-bulb', heart, { bulbDiameter: 25, wall: 400, tiles: 55 });
render('bird-25mm-bulb', bird, { bulbDiameter: 25, wall: 400, tiles: 55 });
render('cat-25mm-bulb', cat, { bulbDiameter: 25, wall: 400, tiles: 55 });
render('heart-60mm-globe', heart, { bulbDiameter: 60, wall: 400, tiles: 55 });
render('heart-5mm-led', heart, { bulbDiameter: 5, wall: 400, tiles: 55 });
render('bird-few-tiles', bird, { bulbDiameter: 25, wall: 400, tiles: 22 });
render('bird-many-tiles', bird, { bulbDiameter: 25, wall: 400, tiles: 110 });
render('bird-fills-heart', bird, { bulbDiameter: 25, wall: 400, tiles: 55, silhouetteFn: heart });
