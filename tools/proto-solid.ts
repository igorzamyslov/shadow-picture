/**
 * Prototype: solid standing objects instead of flat tiles on pegs.
 *
 * A prism standing on the board from `z = 0` to `z_top` casts the union of its
 * cross-section scaled from `m = 1` (at the board, where the shadow is the
 * footprint itself) up to `m_top`. Scaling about the bulb axis preserves
 * angles, so an object whose base is an arc sector `[r0, r0+t] x [θ1, θ2]`
 * sweeps exactly the annular sector `[r0, m_top·(r0+t)] x [θ1, θ2]`.
 *
 * That makes polar coordinates the natural decomposition: cut the target into
 * annular sectors, give each one object, and the radial direction comes out
 * exact rather than seamed.
 *
 * Throwaway measurement code — compares against the shipped flat-tile solver on
 * the same targets before committing to the change.
 */
import { mkdirSync } from 'node:fs';
import { PanelStrip } from './png';
import {
  type Mask,
  type RasterImage,
  binarize,
  countTrue,
  createMask,
  discBlur,
  gridForWall,
  maskToField,
  mmPerPixel,
  pixelToWorld,
  rasterizeRing,
  worldToPixel,
} from '../src/core/raster';
import { defaultScene, magnificationAt, penumbraRadius } from '../src/core/scene';
import { shadowMetrics } from '../src/core/shadow';
import { scaleAbout } from '../src/core/polygon';
import { solve } from '../src/core/solve';
import { type Ring, type SceneConfig, type Vec2 } from '../src/core/types';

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

/* ------------------------- the solid-object model ----------------------- */

interface Piece {
  /** Base cross-section on the board, in world mm. Extruded straight up. */
  readonly base: Ring;
  readonly zTop: number;
  /** Magnification at the top — how far its shadow reaches. */
  readonly mTop: number;
}

/** An annular sector as a closed ring, in world coordinates. */
function sectorRing(
  axis: Vec2,
  rInner: number,
  rOuter: number,
  thetaStart: number,
  thetaEnd: number,
  steps = 8,
): Ring {
  const out: Vec2[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = thetaStart + ((thetaEnd - thetaStart) * i) / steps;
    out.push({ x: axis.x + rOuter * Math.cos(t), y: axis.y + rOuter * Math.sin(t) });
  }
  for (let i = steps; i >= 0; i--) {
    const t = thetaStart + ((thetaEnd - thetaStart) * i) / steps;
    out.push({ x: axis.x + rInner * Math.cos(t), y: axis.y + rInner * Math.sin(t) });
  }
  return out;
}

interface PolarOptions {
  readonly angularBins: number;
  /** Radial thickness of an object's base, in mm. Thicker = more material, less blur. */
  readonly baseThicknessMm: number;
  readonly maxMagnification: number;
  readonly minRadiusMm: number;
}

/**
 * Cut the target into annular sectors and turn each into one standing prism.
 *
 * For every angular bin, walk outward and find the runs where the target is
 * dark. Each run becomes one object: base at the run's inner edge, height
 * chosen so the sweep reaches the run's outer edge. Runs too long for one
 * object (the magnification cap) are split into several stacked outward.
 */
function decomposePolar(
  scene: SceneConfig,
  grid: { width: number; height: number; wall: { width: number; height: number } },
  target: Mask,
  options: PolarOptions,
): Piece[] {
  const axis = { x: scene.bulb.center.x, y: scene.bulb.center.y };
  const bulbZ = scene.bulb.center.z;
  const maxR = Math.hypot(scene.wall.width, scene.wall.height) / 2;
  const stepMm = mmPerPixel(grid) * 0.8;
  const pieces: Piece[] = [];

  const sampleTarget = (p: Vec2): boolean => {
    const px = worldToPixel(grid, p);
    const x = Math.floor(px.x);
    const y = Math.floor(px.y);
    if (x < 0 || y < 0 || x >= grid.width || y >= grid.height) return false;
    return target.data[y * grid.width + x] === 1;
  };

  const binWidth = (2 * Math.PI) / options.angularBins;
  for (let bin = 0; bin < options.angularBins; bin++) {
    const thetaStart = bin * binWidth;
    const thetaEnd = thetaStart + binWidth;
    const thetaMid = (thetaStart + thetaEnd) / 2;

    // Walk outward along the bin's centre line, collecting dark runs.
    const runs: { r0: number; r1: number }[] = [];
    let runStart: number | null = null;
    for (let r = options.minRadiusMm; r <= maxR; r += stepMm) {
      const dark = sampleTarget({
        x: axis.x + r * Math.cos(thetaMid),
        y: axis.y + r * Math.sin(thetaMid),
      });
      if (dark && runStart === null) runStart = r;
      if (!dark && runStart !== null) {
        runs.push({ r0: runStart, r1: r });
        runStart = null;
      }
    }
    if (runStart !== null) runs.push({ r0: runStart, r1: maxR });

    for (const run of runs) {
      // Split a run into as few objects as the magnification cap allows.
      let inner = run.r0;
      let guard = 0;
      while (inner < run.r1 - 1e-6 && guard++ < 20) {
        const baseOuter = Math.min(inner + options.baseThicknessMm, run.r1);
        const reach = Math.min(run.r1, baseOuter * options.maxMagnification);
        const mTop = Math.max(1.0001, reach / baseOuter);
        const zTop = bulbZ * (1 - 1 / mTop);
        pieces.push({
          base: sectorRing(axis, inner, baseOuter, thetaStart, thetaEnd),
          zTop,
          mTop,
        });
        inner = reach;
      }
    }
  }
  return pieces;
}

/**
 * Soft shadow of a set of standing prisms.
 *
 * Each object is sampled at several heights; the union of the scaled
 * cross-sections is its swept shadow. Blur grows along the sweep, so slices are
 * bucketed by their own penumbra rather than blurred as one.
 */
function renderSolidShadow(
  grid: { width: number; height: number; wall: { width: number; height: number } },
  scene: SceneConfig,
  pieces: readonly Piece[],
  slicesPerPiece = 10,
): { width: number; height: number; data: Float32Array } {
  const axis = { x: scene.bulb.center.x, y: scene.bulb.center.y };
  const mmPx = mmPerPixel(grid);
  const buckets = 8;
  const layers: Mask[] = [];
  const layerBlur: number[] = [];
  for (let b = 0; b < buckets; b++) {
    layers.push(createMask(grid.width, grid.height));
    layerBlur.push(0);
  }

  let maxM = 1;
  for (const piece of pieces) maxM = Math.max(maxM, piece.mTop);

  for (const piece of pieces) {
    for (let s = 0; s <= slicesPerPiece; s++) {
      const z = (piece.zTop * s) / slicesPerPiece;
      const m = magnificationAt(scene.bulb.center.z, z);
      if (!Number.isFinite(m)) continue;
      const bucket = Math.min(buckets - 1, Math.floor(((m - 1) / Math.max(1e-6, maxM - 1)) * buckets));
      const layer = layers[bucket];
      if (!layer) continue;
      rasterizeRing(grid, scaleAbout(piece.base, axis, m), layer);
      layerBlur[bucket] = Math.max(layerBlur[bucket] ?? 0, penumbraRadius(scene.bulb.radius, m));
    }
  }

  const transmittance = new Float32Array(grid.width * grid.height).fill(1);
  for (let b = 0; b < buckets; b++) {
    const layer = layers[b];
    if (!layer || countTrue(layer) === 0) continue;
    const blurred = discBlur(maskToField(layer), (layerBlur[b] ?? 0) / mmPx);
    for (let i = 0; i < transmittance.length; i++) {
      transmittance[i] = (transmittance[i] ?? 1) * (1 - Math.min(1, Math.max(0, blurred.data[i] ?? 0)));
    }
  }
  const data = new Float32Array(transmittance.length);
  for (let i = 0; i < data.length; i++) data[i] = 1 - (transmittance[i] ?? 1);
  return { width: grid.width, height: grid.height, data };
}

function volumeOf(pieces: readonly Piece[]): number {
  let total = 0;
  for (const piece of pieces) {
    // Shoelace on the sector ring.
    let a2 = 0;
    for (let i = 0; i < piece.base.length; i++) {
      const p = piece.base[i];
      const q = piece.base[(i + 1) % piece.base.length];
      if (!p || !q) continue;
      a2 += p.x * q.y - q.x * p.y;
    }
    total += (Math.abs(a2) / 2) * piece.zTop;
  }
  return total;
}

/* -------------------------------- compare ------------------------------- */

mkdirSync('tools/out', { recursive: true });
const OUT = 320;

function run(name: string, fn: (u: number, v: number) => boolean, angularBins: number, baseThicknessMm: number): void {
  const scene = defaultScene(1, 400, 25);
  const grid = gridForWall(scene.wall, 260);
  const src = binarize(raster(256, fn), 128);
  const target = createMask(grid.width, grid.height);
  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      const sx = Math.min(255, Math.floor(((x + 0.5) / grid.width) * 256));
      const sy = Math.min(255, Math.floor(((y + 0.5) / grid.height) * 256));
      target.data[y * grid.width + x] = src.data[sy * 256 + sx] ?? 0;
    }
  }

  const started = Date.now();
  const pieces = decomposePolar(scene, grid, target, {
    angularBins,
    baseThicknessMm,
    maxMagnification: 2.2,
    minRadiusMm: scene.bulb.radius + scene.bulbClearance,
  });
  const shadow = renderSolidShadow(grid, scene, pieces);
  const metrics = shadowMetrics({ width: grid.width, height: grid.height, data: shadow.data }, target);
  const ms = Date.now() - started;

  const flat = solve({ scene, grid, target, tileCount: 55, gapMm: 2, seed: 12 }).assembly;
  const p = (v: number): string => `${(v * 100).toFixed(1)}%`;
  console.log(
    `${name.padEnd(20)} SOLID  n=${String(pieces.length).padStart(3)} IoU=${p(metrics.softIou)} contrast=${p(metrics.contrast)} cov=${p(metrics.coverage)} prec=${p(metrics.precision)} vol=${(volumeOf(pieces) / 1000).toFixed(1)}cm3 ${String(ms)}ms`,
  );
  console.log(
    `${' '.repeat(20)} FLAT   n=${String(flat.tiles.length).padStart(3)} IoU=${p(flat.metrics.softIou)} contrast=${p(flat.metrics.contrast)} cov=${p(flat.metrics.coverage)} prec=${p(flat.metrics.precision)} vol=${(flat.metrics.volumeMm3 / 1000).toFixed(1)}cm3`,
  );

  // Panels: target | solid shadow | footprints on the board, height-coded.
  const outGrid = gridForWall(scene.wall, OUT);
  const bigShadow = renderSolidShadow(outGrid, scene, pieces);
  const strip = new PanelStrip(outGrid.width, outGrid.height, 3);
  const heights = new Float32Array(outGrid.width * outGrid.height);
  let maxZ = 1;
  for (const piece of pieces) {
    const mask = createMask(outGrid.width, outGrid.height);
    rasterizeRing(outGrid, piece.base, mask);
    for (let i = 0; i < mask.data.length; i++) {
      if (mask.data[i] === 1 && piece.zTop > (heights[i] ?? 0)) heights[i] = piece.zTop;
    }
    maxZ = Math.max(maxZ, piece.zTop);
  }
  for (let y = 0; y < outGrid.height; y++) {
    for (let x = 0; x < outGrid.width; x++) {
      const i = y * outGrid.width + x;
      const world = pixelToWorld(outGrid, x, y);
      const u = (world.x + 200) / 400;
      const v = (200 - world.y) / 400;
      const inTarget = fn(u, v);
      strip.set(0, x, y, inTarget ? 26 : 240, inTarget ? 26 : 240, inTarget ? 26 : 238);
      const lit = 1 - Math.min(1, Math.max(0, bigShadow.data[i] ?? 0));
      const k = 0.1 + 0.9 * lit;
      strip.set(1, x, y, 250 * k, 240 * k, 222 * k);
      const z = heights[i] ?? 0;
      if (z > 0) {
        const f = z / maxZ;
        strip.set(2, x, y, 120 + 135 * f, 88 + 105 * f, 52 + 70 * f);
      } else strip.set(2, x, y, 246, 246, 244);
    }
  }
  strip.write(`tools/out/solid-${name}.png`);
}

for (const bins of [36, 60]) {
  for (const thickness of [8, 16]) {
    console.log(`--- angularBins=${String(bins)} baseThickness=${String(thickness)}mm ---`);
    run(`heart-${String(bins)}-${String(thickness)}`, heart, bins, thickness);
    run(`bird-${String(bins)}-${String(thickness)}`, bird, bins, thickness);
    run(`cat-${String(bins)}-${String(thickness)}`, cat, bins, thickness);
  }
}
