/**
 * Shadow simulation (spec §7): heightfield horizon, averaged over the emitter.
 *
 * For one emitter point s, a board point p is dark iff some solid point q
 * between s and p (in plan) rises above the line from s to p, i.e. iff
 * `|q|·sz/(sz − H(q)) ≥ |p|` with radii measured from s. Marching each ray
 * outward and keeping the running maximum of that reach answers every point
 * on the ray at once — O(pixels) per emitter sample, exact for a heightfield.
 *
 * The field stays physical (fraction of emitter samples occluded). Ambient
 * light is a display concern and is added only when converting to colour.
 */

import { type Heightfield } from './heightfield';
import { pieceTopHeight } from './cone';
import { type Field, type GridSpec, type Mask, type RasterImage, createField, erode, worldToPixel } from './raster';
import { emitterSamples } from './scene';
import { type Piece, type PieceRole, type PolarProfile, type Scene, type Vec3 } from './types';

export interface ShadowOptions {
  /** Emitter samples; amendment 9 asks for at least 32 when scoring. */
  readonly samples?: number;
}

export const DEFAULT_SHADOW_SAMPLES = 32;

/** Bounding box of solid pixels, in world mm; null when the field is empty. */
function solidBounds(hf: Heightfield): { minX: number; maxX: number; minY: number; maxY: number } | null {
  const { grid, heights } = hf;
  let x0 = grid.width;
  let x1 = -1;
  let y0 = grid.height;
  let y1 = -1;
  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      if ((heights[y * grid.width + x] ?? 0) <= 0) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return null;
  const px = grid.board.width / grid.width;
  const left = -grid.board.width / 2;
  const top = grid.board.height / 2;
  return {
    minX: left + x0 * px,
    maxX: left + (x1 + 1) * px,
    minY: top - (y1 + 1) * px,
    maxY: top - y0 * px,
  };
}

/**
 * Fraction of the emitter hidden from each pixel of `outGrid`: 0 fully lit,
 * 1 umbra. Pixels under a footprint get a value too, but it describes the
 * board beneath the piece and should be masked out by callers.
 */
export function renderShadow(
  scene: Scene,
  hf: Heightfield,
  outGrid: GridSpec,
  options: ShadowOptions = {},
): Field {
  const out = createField(outGrid.width, outGrid.height);
  const solid = solidBounds(hf);
  if (!solid) return out;
  const samples = emitterSamples(scene, options.samples ?? DEFAULT_SHADOW_SAMPLES);
  const weight = 1 / samples.length;
  const { grid, heights } = hf;
  const step = grid.board.width / grid.width;
  const sx = grid.width / grid.board.width;
  const sy = grid.height / grid.board.height;
  const hw = grid.board.width / 2;
  const hh = grid.board.height / 2;

  // Output pixel centres in world coordinates, computed once.
  const opx = outGrid.board.width / outGrid.width;
  const oLeft = -outGrid.board.width / 2 + opx / 2;
  const oTop = outGrid.board.height / 2 - opx / 2;

  const { ids } = hf;
  const W = grid.width;
  const H = grid.height;
  /**
   * How far the solid at ray point (x, y), radius `r` from emitter point `e`,
   * throws its shadow (0 on bare board). Inside a piece the height is
   * bilinear between the four surrounding pixel centres, so a sloped top is
   * read where the ray actually is — the nearest centre is up to half a pixel
   * nearer the lamp, and the running maximum keeps whichever read overshoots
   * most. Where those centres are not all this piece's (its rim, a gap),
   * interpolating would invent or drop solid, so the containing pixel stands
   * in as a solid point at its own centre, where its height was evaluated.
   * `floor` is the reach so far; a result at or below it is not refined.
   */
  const reachOf = (x: number, y: number, r: number, e: Vec3, floor: number): number => {
    const gx = (x + hw) * sx;
    const gy = (hh - y) * sy;
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    if (ix < 0 || iy < 0 || ix >= W || iy >= H) return 0;
    const k = iy * W + ix;
    const own = ids[k] ?? -1;
    if (own < 0) return 0;
    const fx = gx - 0.5;
    const fy = gy - 0.5;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const j = y0 * W + x0;
    let h: number;
    let rr = r;
    if (
      x0 >= 0 &&
      y0 >= 0 &&
      x0 + 1 < W &&
      y0 + 1 < H &&
      ids[j] === own &&
      ids[j + 1] === own &&
      ids[j + W] === own &&
      ids[j + W + 1] === own
    ) {
      const tx = fx - x0;
      const ty = fy - y0;
      h =
        (1 - ty) * ((1 - tx) * (heights[j] ?? 0) + tx * (heights[j + 1] ?? 0)) +
        ty * ((1 - tx) * (heights[j + W] ?? 0) + tx * (heights[j + W + 1] ?? 0));
    } else {
      h = heights[k] ?? 0;
      rr = Math.hypot((ix + 0.5) / sx - hw - e.x, hh - (iy + 0.5) / sy - e.y);
    }
    if (h <= 0) return 0;
    const q = h >= e.z ? Number.POSITIVE_INFINITY : (rr * e.z) / (e.z - h);
    // The bound below can only lower q: skip it when q cannot raise the reach.
    if (rr !== r || q <= floor) return q;
    // The containing pixel as a point solid at its centre bounds the read:
    // where the top steps between angular bins finer than a pixel, the
    // bilinear mix borrows the taller neighbour and the running max keeps it.
    const hc = heights[k] ?? 0;
    const rc = Math.hypot((ix + 0.5) / sx - hw - e.x, hh - (iy + 0.5) / sy - e.y);
    return Math.min(q, hc >= e.z ? Number.POSITIVE_INFINITY : (rc * e.z) / (e.z - hc));
  };

  for (const s of samples) {
    const corners = [
      [solid.minX, solid.minY],
      [solid.minX, solid.maxY],
      [solid.maxX, solid.minY],
      [solid.maxX, solid.maxY],
    ] as const;
    let rSolid = 0;
    for (const [x, y] of corners) rSolid = Math.max(rSolid, Math.hypot(x - s.x, y - s.y));
    rSolid += 2 * step;
    const nR = Math.ceil(rSolid / step) + 1;
    const nT = Math.max(720, Math.ceil((2 * Math.PI * rSolid) / step));
    // Running reach along each ray: the farthest shadow cast by any solid at
    // radius ≤ i·step. A board point at exact radius r is dark iff the solid
    // nearer than it reaches r, so it reads the entry at ⌊r/step⌋.
    const reachTo = new Float32Array(nT * nR);
    const finalReach = new Float64Array(nT);
    let globalReach = 0;
    for (let t = 0; t < nT; t++) {
      const th = (t * 2 * Math.PI) / nT;
      const ux = Math.cos(th);
      const uy = Math.sin(th);
      let reach = 0;
      const row = t * nR;
      for (let i = 0; i < nR; i++) {
        const r = i * step;
        const q = reachOf(s.x + r * ux, s.y + r * uy, r, s, reach);
        if (q > reach) reach = q;
        reachTo[row + i] = reach;
      }
      finalReach[t] = reach;
      if (reach > globalReach) globalReach = reach;
    }
    const tScale = nT / (2 * Math.PI);
    const limit = Math.min(globalReach, 1e9);
    for (let py = 0; py < outGrid.height; py++) {
      const dy = oTop - py * opx - s.y;
      if (Math.abs(dy) > limit) continue;
      for (let px = 0; px < outGrid.width; px++) {
        const dx = oLeft + px * opx - s.x;
        if (Math.abs(dx) > limit) continue;
        const r = Math.sqrt(dx * dx + dy * dy);
        if (r > globalReach) continue;
        let th = Math.atan2(dy, dx);
        if (th < 0) th += 2 * Math.PI;
        const t = Math.round(th * tScale) % nT;
        // Solids strictly nearer the emitter than this point.
        const i = Math.ceil(r / step) - 1;
        const reach = i < 0 ? 0 : i < nR ? (reachTo[t * nR + i] ?? 0) : (finalReach[t] ?? 0);
        if (reach >= r) {
          const k = py * outGrid.width + px;
          out.data[k] = (out.data[k] ?? 0) + weight;
        }
      }
    }
  }
  return out;
}

export interface PointShadow {
  readonly bins: number;
  readonly runStride: number;
  /** Innermost footprint radius on each bin-centre ray; +∞ if none. */
  readonly rIn: Float64Array;
  /** Farthest shadow reach on each ray from any solid. */
  readonly R: Float64Array;
  /** Farthest reach from solids standing in run k, per (bin, run); 0 if none. */
  readonly reach: Float64Array;
}

/** Parameters t ≥ 0 where the ray crosses the ring, paired into inside intervals. */
function rayIntervals(
  ring: readonly { x: number; y: number }[],
  ox: number,
  oy: number,
  ux: number,
  uy: number,
): [number, number][] {
  const ts: number[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    if (!a || !b) continue;
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const den = ux * ey - uy * ex;
    if (Math.abs(den) < 1e-12) continue;
    const t = ((a.x - ox) * ey - (a.y - oy) * ex) / den;
    const u = ((a.x - ox) * uy - (a.y - oy) * ux) / den;
    if (u >= 0 && u < 1 && t >= 0) ts.push(t);
  }
  ts.sort((p, q) => p - q);
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < ts.length; i += 2) out.push([ts[i] ?? 0, ts[i + 1] ?? 0]);
  return out;
}

/**
 * Point-source shadow straight from the pieces' geometry, per profile bin —
 * independent of the heightfield raster, so the two can check each other.
 */
export function analyticPointShadow(
  scene: Scene,
  profile: PolarProfile,
  pieces: readonly Piece[],
): PointShadow {
  const bins = profile.bins;
  let stride = 1;
  for (const r of profile.runs) stride = Math.max(stride, r.length);
  const rIn = new Float64Array(bins).fill(Number.POSITIVE_INFINITY);
  const R = new Float64Array(bins);
  const reach = new Float64Array(bins * stride);
  const lz = scene.lamp.heightMm;
  const { x: ox, y: oy } = profile.center;
  for (let b = 0; b < bins; b++) {
    const th = ((b + 0.5) * 2 * Math.PI) / bins;
    const ux = Math.cos(th);
    const uy = Math.sin(th);
    const runs = profile.runs[b] ?? [];
    for (const piece of pieces) {
      for (const [t0, t1] of rayIntervals(piece.footprint, ox, oy, ux, uy)) {
        rIn[b] = Math.min(rIn[b] ?? Number.POSITIVE_INFINITY, t0);
        const n = Math.max(1, Math.ceil((t1 - t0) / 0.25));
        for (let k = 0; k <= n; k++) {
          const t = t0 + ((t1 - t0) * k) / n;
          const h = pieceTopHeight(scene, profile, piece, ox + t * ux, oy + t * uy);
          const q = h >= lz ? Number.POSITIVE_INFINITY : (t * lz) / (lz - h);
          R[b] = Math.max(R[b] ?? 0, q);
          const run = runs.findIndex((r) => t >= r.a && t <= r.b);
          if (run >= 0) {
            const idx = b * stride + run;
            reach[idx] = Math.max(reach[idx] ?? 0, q);
          }
        }
      }
    }
  }
  return { bins, runStride: stride, rIn, R, reach };
}

export interface DisplayOptions {
  /** Light floor so the umbra is not black, as a room would give. */
  readonly ambient?: number;
}

/** Grey preview of a shadow field with an ambient floor. */
export function shadowToRgba(field: Field, options: DisplayOptions = {}): RasterImage {
  const ambient = options.ambient ?? 0.12;
  const data = new Uint8ClampedArray(field.width * field.height * 4);
  for (let i = 0; i < field.width * field.height; i++) {
    const v = Math.round(255 * (ambient + (1 - ambient) * (1 - (field.data[i] ?? 0))));
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  return { width: field.width, height: field.height, data };
}

const ROLE_COLOURS: Record<PieceRole, readonly [number, number, number]> = {
  rim: [0, 90, 255],
  inner: [0, 200, 0],
  stray: [255, 0, 255],
  tile: [255, 140, 0],
};

function setPx(img: RasterImage, x: number, y: number, c: readonly [number, number, number]): void {
  const xi = Math.round(x);
  const yi = Math.round(y);
  if (xi < 0 || yi < 0 || xi >= img.width || yi >= img.height) return;
  const k = (yi * img.width + xi) * 4;
  img.data[k] = c[0];
  img.data[k + 1] = c[1];
  img.data[k + 2] = c[2];
  img.data[k + 3] = 255;
}

function drawPolyline(
  img: RasterImage,
  grid: GridSpec,
  pts: readonly { x: number; y: number }[],
  closed: boolean,
  c: readonly [number, number, number],
): void {
  const n = pts.length;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    if (!a || !b) continue;
    const pa = worldToPixel(grid, a);
    const pb = worldToPixel(grid, b);
    const steps = Math.max(1, Math.ceil(Math.hypot(pb.x - pa.x, pb.y - pa.y) * 2));
    for (let s = 0; s <= steps; s++) {
      setPx(img, pa.x + ((pb.x - pa.x) * s) / steps - 0.5, pa.y + ((pb.y - pa.y) * s) / steps - 0.5, c);
    }
  }
}

function circle(cx: number, cy: number, r: number): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  for (let i = 0; i < 128; i++) {
    const t = (i * 2 * Math.PI) / 128;
    out.push({ x: cx + r * Math.cos(t), y: cy + r * Math.sin(t) });
  }
  return out;
}

export interface LitBoardOptions extends DisplayOptions {
  /** Target to outline in red; must share the field's grid. */
  readonly outline?: Mask;
  /** Draw footprint outlines coloured by role. */
  readonly outlines?: boolean;
}

/**
 * The "lamp on" preview the prototype draws: warm light with distance falloff,
 * the soft shadow, and the pieces' tops seen from above, brighter the taller.
 * `field` and `hf` must share a grid.
 */
export function renderLitBoard(
  scene: Scene,
  field: Field,
  hf: Heightfield,
  pieces: readonly Piece[],
  options: LitBoardOptions = {},
): RasterImage {
  const { grid } = hf;
  const ambient = options.ambient ?? 0.12;
  const img: RasterImage = {
    width: grid.width,
    height: grid.height,
    data: new Uint8ClampedArray(grid.width * grid.height * 4),
  };
  const lz = scene.lamp.heightMm;
  const px = grid.board.width / grid.width;
  let hTop = 1;
  for (const h of hf.heights) hTop = Math.max(hTop, h);
  for (let y = 0; y < grid.height; y++) {
    const wy = grid.board.height / 2 - (y + 0.5) * px;
    for (let x = 0; x < grid.width; x++) {
      const i = y * grid.width + x;
      const wx = -grid.board.width / 2 + (x + 0.5) * px;
      const k = i * 4;
      img.data[k + 3] = 255;
      if ((hf.ids[i] ?? -1) >= 0) {
        const hn = (hf.heights[i] ?? 0) / hTop;
        img.data[k] = 150 + 100 * hn;
        img.data[k + 1] = 130 + 90 * hn;
        img.data[k + 2] = 60 + 40 * hn;
        continue;
      }
      const r2 = (wx - scene.lamp.x) ** 2 + (wy - scene.lamp.y) ** 2;
      const fall = Math.min(1, 3 * (lz * lz / (lz * lz + r2)) ** 0.6);
      const b = ambient + (1 - ambient) * (1 - (field.data[i] ?? 0)) * fall;
      img.data[k] = 255 * b;
      img.data[k + 1] = 205 * b;
      img.data[k + 2] = 140 * b;
    }
  }
  if (options.outline) {
    const m = options.outline;
    const inner = erode(m, 2);
    for (let i = 0; i < m.data.length; i++) {
      if (m.data[i] === 1 && inner.data[i] !== 1) {
        img.data[i * 4] = 255;
        img.data[i * 4 + 1] = 0;
        img.data[i * 4 + 2] = 0;
      }
    }
  }
  if (options.outlines ?? true) {
    for (const p of pieces) drawPolyline(img, grid, p.footprint, true, ROLE_COLOURS[p.role]);
  }
  drawPolyline(img, grid, circle(scene.lamp.x, scene.lamp.y, scene.lamp.glassDiameterMm / 2), true, [200, 200, 200]);
  return img;
}

/** Plan view of piece heights, blue (0) → red (`topMm`), outlined in black. */
export function renderHeightMap(
  scene: Scene,
  hf: Heightfield,
  pieces: readonly Piece[],
  topMm = 30,
): RasterImage {
  const { grid } = hf;
  const img: RasterImage = {
    width: grid.width,
    height: grid.height,
    data: new Uint8ClampedArray(grid.width * grid.height * 4).fill(245),
  };
  const stops = [
    [0, 0, 255],
    [0, 255, 255],
    [255, 255, 0],
    [255, 0, 0],
  ] as const;
  for (let i = 0; i < grid.width * grid.height; i++) {
    if ((hf.ids[i] ?? -1) < 0) continue;
    const v = Math.min(1, Math.max(0, (hf.heights[i] ?? 0) / topMm)) * 3;
    const j = Math.min(2, Math.floor(v));
    const f = v - j;
    const a = stops[j] ?? stops[0];
    const b = stops[j + 1] ?? stops[3];
    img.data[i * 4] = a[0] * (1 - f) + b[0] * f;
    img.data[i * 4 + 1] = a[1] * (1 - f) + b[1] * f;
    img.data[i * 4 + 2] = a[2] * (1 - f) + b[2] * f;
  }
  for (const p of pieces) drawPolyline(img, grid, p.footprint, true, [0, 0, 0]);
  drawPolyline(img, grid, circle(scene.lamp.x, scene.lamp.y, scene.lamp.glassDiameterMm / 2), true, [120, 120, 120]);
  return img;
}
