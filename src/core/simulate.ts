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

/**
 * Fraction of the emitter hidden from each pixel of `outGrid`: 0 fully lit,
 * 1 umbra. Pixels under a footprint get a value too, but it describes the
 * board beneath the piece and should be masked out by callers.
 *
 * Per emitter sample the solid pixels are *splatted* into a polar table about
 * the sample instead of marching every ray over the whole cluster: each solid
 * pixel visits the rays that cross the middle of its square, reads the top
 * where each ray crosses (bilinear inside a piece, as the old ray march did),
 * and deposits that reach `|q|·sz/(sz − H)` at its radius; a running maximum
 * along each ray then gives the reach of everything nearer than any radius.
 * Solids are visited nearest-first, so a pixel a nearer solid on the same ray
 * already outreaches is skipped unread. Pixels then read their ray, and only
 * the penumbra band is evaluated for every sample (see `spreadOrder`).
 * Same verdicts as the ray march to a few pixels in 10⁵, in half the time.
 */
export function renderShadow(
  scene: Scene,
  hf: Heightfield,
  outGrid: GridSpec,
  options: ShadowOptions = {},
): Field {
  const out = createField(outGrid.width, outGrid.height);
  const { grid, heights, ids } = hf;
  const W = grid.width;
  const step = grid.board.width / grid.width;
  const left = -grid.board.width / 2;
  const top = grid.board.height / 2;
  // The solid pixels, once: centre and height.
  let nSolid = 0;
  for (let k = 0; k < ids.length; k++) if ((ids[k] ?? -1) >= 0 && (heights[k] ?? 0) > 0) nSolid++;
  if (nSolid === 0) return out;
  const qx = new Float64Array(nSolid);
  const qy = new Float64Array(nSolid);
  const qh = new Float64Array(nSolid);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let k = 0, n = 0; k < ids.length; k++) {
    const h = heights[k] ?? 0;
    if ((ids[k] ?? -1) < 0 || h <= 0) continue;
    const x = left + ((k % W) + 0.5) * step;
    const y = top - (Math.floor(k / W) + 0.5) * step;
    qx[n] = x;
    qy[n] = y;
    qh[n] = h;
    n++;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  minX -= step;
  maxX += step;
  minY -= step;
  maxY += step;
  const samples = emitterSamples(scene, options.samples ?? DEFAULT_SHADOW_SAMPLES);
  const weight = 1 / samples.length;
  const opx = outGrid.board.width / outGrid.width;
  const oLeft = -outGrid.board.width / 2 + opx / 2;
  const oTop = outGrid.board.height / 2 - opx / 2;
  const TWO_PI = 2 * Math.PI;
  /** Float32 stand-in for an infinite reach (a top at or above the emitter). */
  const BIG = 3.0e38;
  let cosT = new Float64Array(0);
  let sinT = new Float64Array(0);
  const H = grid.height;
  const sxs = grid.width / grid.board.width;
  const sys = grid.height / grid.board.height;
  const hw = grid.board.width / 2;
  const hh = grid.board.height / 2;
  /**
   * How far the solid at ray point (x, y), radius `r` from emitter point `e`,
   * throws its shadow (0 on bare board). Inside a piece the height is
   * bilinear between the four surrounding pixel centres, so a sloped top is
   * read where the ray actually is; where those centres are not all this
   * piece's (its rim, a gap), the containing pixel stands in as a solid
   * point at its own centre. The containing pixel's centre also bounds the
   * read: where the top steps between angular bins finer than a pixel, the
   * bilinear mix borrows the taller neighbour.
   */
  const reachAt = (x: number, y: number, r: number, e: Vec3): number => {
    const gx = (x + hw) * sxs;
    const gy = (hh - y) * sys;
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    if (ix < 0 || iy < 0 || ix >= W || iy >= H) return 0;
    const k = iy * W + ix;
    const own = ids[k] ?? -1;
    if (own < 0) return 0;
    // The containing pixel's own reach this sample, computed in the pass
    // over solid pixels below.
    const qc = centreReach[k] ?? 0;
    const fx = gx - 0.5;
    const fy = gy - 0.5;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const j = y0 * W + x0;
    if (
      x0 < 0 ||
      y0 < 0 ||
      x0 + 1 >= W ||
      y0 + 1 >= H ||
      ids[j] !== own ||
      ids[j + 1] !== own ||
      ids[j + W] !== own ||
      ids[j + W + 1] !== own
    ) {
      return qc;
    }
    const tx = fx - x0;
    const ty = fy - y0;
    const h =
      (1 - ty) * ((1 - tx) * (heights[j] ?? 0) + tx * (heights[j + 1] ?? 0)) +
      ty * ((1 - tx) * (heights[j + W] ?? 0) + tx * (heights[j + W + 1] ?? 0));
    if (h <= 0) return 0;
    return Math.min(qc, h >= e.z ? BIG : (r * e.z) / (e.z - h));
  };
  let table = new Float32Array(0);
  const centreReach = new Float32Array(W * H);
  const qr = new Float64Array(nSolid);
  const qk = new Int32Array(nSolid);
  for (let k = 0, n = 0; k < ids.length; k++) {
    if ((ids[k] ?? -1) < 0 || (heights[k] ?? 0) <= 0) continue;
    qk[n++] = k;
  }
  {
    // Solid pixels nearest the lamp first, so on each ray a deposit that
    // the nearer solid already outreaches can be skipped (see below).
    const lr = new Float64Array(nSolid);
    for (let n = 0; n < nSolid; n++) lr[n] = Math.hypot((qx[n] ?? 0) - scene.lamp.x, (qy[n] ?? 0) - scene.lamp.y);
    const perm = Array.from({ length: nSolid }, (_, n) => n).sort((a, b) => (lr[a] ?? 0) - (lr[b] ?? 0));
    const sx2 = Float64Array.from(perm, (n) => qx[n] ?? 0);
    const sy2 = Float64Array.from(perm, (n) => qy[n] ?? 0);
    const sh2 = Float64Array.from(perm, (n) => qh[n] ?? 0);
    const sk2 = Int32Array.from(perm, (n) => qk[n] ?? 0);
    qx.set(sx2);
    qy.set(sy2);
    qh.set(sh2);
    qk.set(sk2);
  }
  let rayBest = new Float32Array(0);
  let rayBestJ = new Int32Array(0);

  // Adaptive sampling. Most of the board is lit, or dark, from the whole
  // emitter; only the penumbra band needs every sample. So a spread-out
  // subset (farthest-point picks, which take the emitter's extremes) is
  // evaluated everywhere first; pixels on which it agrees, and that are more
  // than a margin from any pixel on which it does not, are settled by it, and
  // the remaining samples visit only the band.
  const order = spreadOrder(samples, scene);
  const adaptive = samples.length >= 2 * ADAPTIVE_SUBSET;
  const subset = adaptive ? ADAPTIVE_SUBSET : samples.length;
  const nOut = outGrid.width * outGrid.height;
  const first = new Uint8Array(adaptive ? nOut : 0);
  let band: Int32Array | null = null;
  for (let si = 0; si < order.length; si++) {
    const s = samples[order[si] ?? 0];
    if (!s) continue;
    if (adaptive && si === subset) {
      band = penumbraBand(first, outGrid.width, outGrid.height, subset, Math.ceil(ADAPTIVE_MARGIN_MM / opx));
      // Settled pixels take the subset's verdict, all or nothing.
      for (let k = 0; k < nOut; k++) out.data[k] = (first[k] ?? 0) === subset ? 1 : 0;
      for (const k of band) out.data[k] = (first[k] ?? 0) * weight;
    }
    let rSolid = 0;
    for (const [x, y] of [
      [minX, minY],
      [minX, maxY],
      [maxX, minY],
      [maxX, maxY],
    ] as const) {
      rSolid = Math.max(rSolid, Math.hypot(x - s.x, y - s.y));
    }
    const nR = Math.ceil(rSolid / step) + 2;
    // Rays no further apart than a pixel at the cluster's edge, so every
    // solid pixel's square is crossed by at least one.
    const nT = Math.max(720, Math.ceil((TWO_PI * rSolid) / step));
    const tScale = nT / TWO_PI;
    if (table.length < nT * nR) table = new Float32Array(nT * nR);
    else table.fill(0, 0, nT * nR);
    const sz = s.z;
    if (cosT.length < nT) {
      cosT = new Float64Array(nT);
      sinT = new Float64Array(nT);
      rayBest = new Float32Array(nT);
      rayBestJ = new Int32Array(nT);
    } else {
      rayBest.fill(0, 0, nT);
      rayBestJ.fill(0, 0, nT);
    }
    for (let t = 0; t < nT; t++) {
      cosT[t] = Math.cos(t / tScale);
      sinT[t] = Math.sin(t / tScale);
    }
    for (let n = 0; n < nSolid; n++) {
      const dx = (qx[n] ?? 0) - s.x;
      const dy = (qy[n] ?? 0) - s.y;
      const h = qh[n] ?? 0;
      const rq = Math.sqrt(dx * dx + dy * dy);
      qr[n] = rq;
      centreReach[qk[n] ?? 0] = h >= sz ? BIG : (rq * sz) / (sz - h);
    }
    for (let n = 0; n < nSolid; n++) {
      const dx = (qx[n] ?? 0) - s.x;
      const dy = (qy[n] ?? 0) - s.y;
      const rq = qr[n] ?? 0;
      if (rq < 1e-9) continue;
      const reach = centreReach[qk[n] ?? 0] ?? 0;
      let th = Math.atan2(dy, dx);
      if (th < 0) th += TWO_PI;
      // Half a pixel either side, as an angle: the rays through the middle
      // of the square. Its full corner-to-corner extent smeared every rim
      // pixel half a pixel sideways into the next bin and doubled the spill.
      // (A hair more, so a ray exactly between two pixel centres — the
      // axis-aligned ones through the lamp — is not lost to rounding.)
      const half = (0.5005 * step) / rq;
      const t0 = Math.ceil((th - half) * tScale);
      const t1 = Math.floor((th + half) * tScale);
      // A board point reads the solids strictly nearer than itself: this one
      // counts from the first table radius at or past its centre.
      const j = Math.ceil(rq / step);
      if (j >= nR) continue;
      // Each ray crossing the square reads the top where it crosses.
      for (let t = t0; t <= t1; t++) {
        const tt = ((t % nT) + nT) % nT;
        const idx = tt * nR + j;
        if (reach <= (table[idx] ?? 0)) continue;
        // A solid nearer on this ray already throws at least as far: this
        // one cannot change any board point's verdict. (The pixel's own
        // centre reach bounds what the ray reads in it.)
        if (reach <= (rayBest[tt] ?? 0) && (rayBestJ[tt] ?? 0) <= j) continue;
        const q = reachAt(s.x + rq * (cosT[tt] ?? 0), s.y + rq * (sinT[tt] ?? 0), rq, s);
        if (q > (table[idx] ?? 0)) table[idx] = q;
        if (q > (rayBest[tt] ?? 0) && (rayBestJ[tt] ?? 0) <= j) {
          rayBest[tt] = q;
          rayBestJ[tt] = j;
        }
      }
    }
    // Running maximum along every ray.
    let globalReach = 0;
    for (let t = 0; t < nT; t++) {
      const row = t * nR;
      let m = 0;
      for (let i = 0; i < nR; i++) {
        const v = table[row + i] ?? 0;
        if (v > m) m = v;
        table[row + i] = m;
      }
      if (m > globalReach) globalReach = m;
    }
    if (globalReach <= 0) continue;
    const g2 = globalReach * globalReach;
    if (band) {
      for (const k of band) {
        const px = k % outGrid.width;
        const dy = oTop - Math.floor(k / outGrid.width) * opx - s.y;
        const dx = oLeft + px * opx - s.x;
        const r2 = dx * dx + dy * dy;
        if (r2 > g2) continue;
        const r = Math.sqrt(r2);
        const i = Math.ceil(r / step) - 1;
        if (i < 0) continue;
        let th = Math.atan2(dy, dx);
        if (th < 0) th += TWO_PI;
        const t = Math.round(th * tScale) % nT;
        if ((table[t * nR + Math.min(i, nR - 1)] ?? 0) >= r) out.data[k] = (out.data[k] ?? 0) + weight;
      }
      continue;
    }
    const limit = Math.min(globalReach, 1e9);
    const py0 = Math.max(0, Math.floor((oTop - (s.y + limit)) / opx));
    const py1 = Math.min(outGrid.height - 1, Math.ceil((oTop - (s.y - limit)) / opx));
    const px0 = Math.max(0, Math.floor((s.x - limit - oLeft) / opx));
    const px1 = Math.min(outGrid.width - 1, Math.ceil((s.x + limit - oLeft) / opx));
    for (let py = py0; py <= py1; py++) {
      const dy = oTop - py * opx - s.y;
      const dy2 = dy * dy;
      const rowOut = py * outGrid.width;
      for (let px = px0; px <= px1; px++) {
        const dx = oLeft + px * opx - s.x;
        const r2 = dx * dx + dy2;
        if (r2 > g2) continue;
        const r = Math.sqrt(r2);
        const i = Math.ceil(r / step) - 1;
        if (i < 0) continue;
        let th = Math.atan2(dy, dx);
        if (th < 0) th += TWO_PI;
        const t = Math.round(th * tScale) % nT;
        const reach = table[t * nR + Math.min(i, nR - 1)] ?? 0;
        if (reach < r) continue;
        if (adaptive) first[rowOut + px] = (first[rowOut + px] ?? 0) + 1;
        else out.data[rowOut + px] = (out.data[rowOut + px] ?? 0) + weight;
      }
    }
  }
  return out;
}

/** Samples evaluated everywhere before the rest visit only the penumbra band. */
const ADAPTIVE_SUBSET = 8;
/**
 * The band reaches this far past the pixels the subset disagrees on: the
 * other samples lie between the subset's, so their shadow edges do too, but
 * not exactly (an edge moves ~2.5 mm per mm of emitter height on a large
 * picture), and a margin costs little.
 */
const ADAPTIVE_MARGIN_MM = 1.5;

/**
 * Sample indices in farthest-point order (in emitter-normalised space): the
 * first few span the emitter's extremes, so their shadows bracket the rest.
 */
function spreadOrder(samples: readonly Vec3[], scene: Scene): number[] {
  const n = samples.length;
  if (n === 0) return [];
  const { x: cx, y: cy, heightMm: cz, emitterLateralMm: lat, emitterAxialMm: ax } = scene.lamp;
  const norm = samples.map((s) => [
    lat > 0 ? (s.x - cx) / lat : 0,
    lat > 0 ? (s.y - cy) / lat : 0,
    ax > 0 ? (s.z - cz) / ax : 0,
  ] as const);
  const d2 = (a: readonly number[], b: readonly number[]): number =>
    ((a[0] ?? 0) - (b[0] ?? 0)) ** 2 + ((a[1] ?? 0) - (b[1] ?? 0)) ** 2 + ((a[2] ?? 0) - (b[2] ?? 0)) ** 2;
  const origin = [0, 0, 0] as const;
  let start = 0;
  for (let i = 1; i < n; i++) if (d2(norm[i] ?? origin, origin) > d2(norm[start] ?? origin, origin)) start = i;
  const order = [start];
  const near = norm.map((p) => d2(p, norm[start] ?? origin));
  const used = new Uint8Array(n);
  used[start] = 1;
  while (order.length < n) {
    let best = -1;
    for (let i = 0; i < n; i++) if (used[i] !== 1 && (best < 0 || (near[i] ?? 0) > (near[best] ?? 0))) best = i;
    order.push(best);
    used[best] = 1;
    for (let i = 0; i < n; i++) near[i] = Math.min(near[i] ?? 0, d2(norm[i] ?? origin, norm[best] ?? origin));
  }
  return order;
}

/** Pixels where 0 < count < k, grown by `margin` pixels (square). */
function penumbraBand(count: Uint8Array, w: number, h: number, k: number, margin: number): Int32Array {
  const mixed = new Uint8Array(w * h);
  for (let i = 0; i < count.length; i++) {
    const c = count[i] ?? 0;
    if (c > 0 && c < k) mixed[i] = 1;
  }
  // Separable max filter: rows, then columns.
  const rowGrown = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let last = -1e9;
    for (let x = 0; x < w; x++) if (mixed[y * w + x] === 1) last = x;
    // Two sweeps: distance to the nearest mixed pixel left and right.
    let prev = -1e9;
    for (let x = 0; x < w; x++) {
      if (mixed[y * w + x] === 1) prev = x;
      if (x - prev <= margin) rowGrown[y * w + x] = 1;
    }
    let next = 1e9;
    for (let x = w - 1; x >= 0; x--) {
      if (mixed[y * w + x] === 1) next = x;
      if (next - x <= margin) rowGrown[y * w + x] = 1;
    }
    if (last < 0) continue;
  }
  const out: number[] = [];
  const grown = new Uint8Array(w * h);
  for (let x = 0; x < w; x++) {
    let prev = -1e9;
    for (let y = 0; y < h; y++) {
      if (rowGrown[y * w + x] === 1) prev = y;
      if (y - prev <= margin) grown[y * w + x] = 1;
    }
    let next = 1e9;
    for (let y = h - 1; y >= 0; y--) {
      if (rowGrown[y * w + x] === 1) next = y;
      if (next - y <= margin) grown[y * w + x] = 1;
    }
  }
  for (let i = 0; i < grown.length; i++) if (grown[i] === 1) out.push(i);
  return Int32Array.from(out);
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
