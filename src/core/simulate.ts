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
  /**
   * Only these output pixels (inclusive bounds) are computed; the rest of
   * the field is left 0. Solids that cannot lie between any emitter point
   * and the window are skipped, so a small window costs a small part of a
   * full render. Pixels within `ADAPTIVE_MARGIN_MM` of the window's edge may
   * differ from a full render (the penumbra band sees only the window).
   */
  readonly window?: PixelWindow;
}

export interface PixelWindow {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** How far a window's edge pixels can differ from a full render, in output pixels. */
export function windowGuardPx(outGrid: GridSpec): number {
  return adaptiveMarginPx(outGrid.board.width / outGrid.width) + 1;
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
  const solids = collectSolids(scene, hf, outGrid, options.window);
  if (!solids) return out;
  const samples = emitterSamples(scene, options.samples ?? DEFAULT_SHADOW_SAMPLES);
  const weight = 1 / samples.length;
  const win = options.window ?? { x0: 0, y0: 0, x1: outGrid.width - 1, y1: outGrid.height - 1 };
  const { step } = solids;

  // Adaptive sampling. Most of the board is lit, or dark, from the whole
  // emitter; only the penumbra band needs every sample. So a spread-out
  // subset (farthest-point picks, which take the emitter's extremes) is
  // evaluated everywhere first; pixels on which it agrees, and that are more
  // than a margin from any pixel on which it does not, are settled by it, and
  // the remaining samples visit only the band.
  const order = spreadOrder(samples, scene);
  const adaptive = samples.length >= 2 * ADAPTIVE_SUBSET;
  const subset = adaptive ? ADAPTIVE_SUBSET : samples.length;
  /** How many of the subset each pixel is dark from. */
  const first = new Uint8Array(adaptive ? out.data.length : 0);
  let band: Int32Array | null = null;
  const rays = new RayTable();
  for (let si = 0; si < order.length; si++) {
    const s = samples[order[si] ?? 0];
    if (!s) continue;
    if (adaptive && si === subset) band = settleBySubset(out, outGrid, hf, first, subset, win, weight);
    const rSolid = solids.reach + Math.hypot(s.x - scene.lamp.x, s.y - scene.lamp.y) + step;
    // Rays no further apart than a pixel at the cluster's edge, so every
    // solid pixel's square is crossed by at least one.
    rays.lay(Math.max(720, Math.ceil((2 * Math.PI * rSolid) / step)), Math.ceil(rSolid / step) + 2);
    splat(solids, rays, s);
    const farthest = rays.accumulate();
    if (farthest > 0) {
      if (band) darkenBand(out.data, weight, band, outGrid, rays, s, step, farthest);
      else if (adaptive) darkenWindow(first, 1, win, outGrid, rays, s, step, farthest);
      else darkenWindow(out.data, weight, win, outGrid, rays, s, step, farthest);
    }
    rays.clear();
  }
  return out;
}

/** The solid pixels that can shadow the window (or board), nearest the lamp first; null when there are none. */
function collectSolids(scene: Scene, hf: Heightfield, outGrid: GridSpec, win: PixelWindow | undefined): SplatSolids | null {
  const { grid, heights, ids } = hf;
  const W = grid.width;
  const step = grid.board.width / grid.width;
  const left = -grid.board.width / 2;
  const top = grid.board.height / 2;
  // With a window, only those that can stand between the emitter and it,
  // found in the box they lie in.
  const relevant = solidFilter(scene, outGrid, win);
  const sx0 = relevant ? Math.max(0, Math.floor((relevant.box.minX - left) / step)) : 0;
  const sx1 = relevant ? Math.min(W - 1, Math.ceil((relevant.box.maxX - left) / step)) : W - 1;
  const sy0 = relevant ? Math.max(0, Math.floor((top - relevant.box.maxY) / step)) : 0;
  const sy1 = relevant ? Math.min(grid.height - 1, Math.ceil((top - relevant.box.minY) / step)) : grid.height - 1;
  const found: number[] = [];
  for (let y = sy0; y <= sy1; y++) {
    for (let x = sx0, k = y * W + sx0; x <= sx1; x++, k++) {
      if ((ids[k] ?? -1) < 0 || (heights[k] ?? 0) <= 0) continue;
      if (relevant && !relevant.test(left + (x + 0.5) * step, top - (y + 0.5) * step, heights[k] ?? 0, step)) continue;
      found.push(k);
    }
  }
  const n = found.length;
  if (n === 0) return null;
  const xOf = (k: number): number => left + ((k % W) + 0.5) * step;
  const yOf = (k: number): number => top - (Math.floor(k / W) + 0.5) * step;
  // Nearest the lamp first, so on each ray a deposit that the nearer solid
  // already outreaches can be skipped (see `splat`).
  const away = Float64Array.from(found, (k) => (xOf(k) - scene.lamp.x) ** 2 + (yOf(k) - scene.lamp.y) ** 2);
  const qk = Int32Array.from(orderBy(away), (i) => found[i] ?? 0);
  const qx = new Float64Array(n);
  const qy = new Float64Array(n);
  const qh = new Float64Array(n);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    const k = qk[i] ?? 0;
    const x = xOf(k);
    const y = yOf(k);
    qx[i] = x;
    qy[i] = y;
    qh[i] = heights[k] ?? 0;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  // A heightfield made by hand carries no reach: then the solids' own extent
  // serves (a window of it would see only part of them).
  let reach = hf.reachMm ?? 0;
  if (hf.reachMm === undefined) {
    for (const x of [minX - step, maxX + step]) {
      for (const y of [minY - step, maxY + step]) reach = Math.max(reach, Math.hypot(x - scene.lamp.x, y - scene.lamp.y));
    }
  }
  const inside = insidePixels(ids, qk, W, grid.height);
  return { qx, qy, qh, qk, inside, centreReach: new Float32Array(W * grid.height), heights, width: W, step, left, top, reach };
}

/**
 * After the subset: write its verdict to `out` for every pixel it settles, the
 * running sum for the others, and return those others.
 */
function settleBySubset(
  out: Field,
  outGrid: GridSpec,
  hf: Heightfield,
  first: Uint8Array,
  subset: number,
  win: PixelWindow,
  weight: number,
): Int32Array {
  let band = penumbraBand(first, outGrid.width, win.x0, win.y0, win.x1, win.y1, subset, adaptiveMarginPx(outGrid.board.width / outGrid.width));
  // Settled pixels take the subset's verdict, all or nothing.
  for (let y = win.y0; y <= win.y1; y++) {
    for (let k = y * outGrid.width + win.x0, e = y * outGrid.width + win.x1; k <= e; k++) {
      out.data[k] = (first[k] ?? 0) === subset ? 1 : 0;
    }
  }
  // Board under a footprint is never seen: the subset's average will do
  // there, and in a dense cluster it is a large part of the band.
  if (outGrid.width === hf.grid.width && outGrid.height === hf.grid.height) {
    const { ids } = hf;
    for (const k of band) if ((ids[k] ?? -1) >= 0) out.data[k] = (first[k] ?? 0) / subset;
    band = band.filter((k) => (ids[k] ?? -1) < 0);
  }
  for (const k of band) out.data[k] = (first[k] ?? 0) * weight;
  return band;
}

/** Add `weight` to the pixels of `band` that are dark from emitter point `s`. */
function darkenBand(
  data: Float32Array,
  weight: number,
  band: Int32Array,
  outGrid: GridSpec,
  rays: RayTable,
  s: Vec3,
  step: number,
  farthest: number,
): void {
  const opx = outGrid.board.width / outGrid.width;
  const oLeft = -outGrid.board.width / 2 + opx / 2;
  const oTop = outGrid.board.height / 2 - opx / 2;
  const { nT } = rays;
  const tScale = nT / (2 * Math.PI);
  const g2 = farthest * farthest;
  for (const k of band) {
    const px = k % outGrid.width;
    const dy = oTop - Math.floor(k / outGrid.width) * opx - s.y;
    const dx = oLeft + px * opx - s.x;
    const r2 = dx * dx + dy * dy;
    if (r2 > g2) continue;
    const r = Math.sqrt(r2);
    const i = Math.ceil(r / step) - 1;
    if (i < 0) continue;
    const t = Math.round(fastAngle(dy, dx) * tScale) % nT;
    if (rays.reachOn(t, i) >= r) data[k] = (data[k] ?? 0) + weight;
  }
}

/** Add `weight` to every pixel of the window that is dark from emitter point `s`. */
function darkenWindow(
  data: Float32Array | Uint8Array,
  weight: number,
  win: PixelWindow,
  outGrid: GridSpec,
  rays: RayTable,
  s: Vec3,
  step: number,
  farthest: number,
): void {
  const opx = outGrid.board.width / outGrid.width;
  const oLeft = -outGrid.board.width / 2 + opx / 2;
  const oTop = outGrid.board.height / 2 - opx / 2;
  const { nT } = rays;
  const tScale = nT / (2 * Math.PI);
  const g2 = farthest * farthest;
  const limit = Math.min(farthest, 1e9);
  const py0 = Math.max(win.y0, Math.floor((oTop - (s.y + limit)) / opx));
  const py1 = Math.min(win.y1, Math.ceil((oTop - (s.y - limit)) / opx));
  const px0 = Math.max(win.x0, Math.floor((s.x - limit - oLeft) / opx));
  const px1 = Math.min(win.x1, Math.ceil((s.x + limit - oLeft) / opx));
  for (let py = py0; py <= py1; py++) {
    const dy = oTop - py * opx - s.y;
    const dy2 = dy * dy;
    const row = py * outGrid.width;
    for (let px = px0; px <= px1; px++) {
      const dx = oLeft + px * opx - s.x;
      const r2 = dx * dx + dy2;
      if (r2 > g2) continue;
      const r = Math.sqrt(r2);
      const i = Math.ceil(r / step) - 1;
      if (i < 0) continue;
      const t = Math.round(fastAngle(dy, dx) * tScale) % nT;
      if (rays.reachOn(t, i) >= r) data[row + px] = (data[row + px] ?? 0) + weight;
    }
  }
}

/**
 * For a window of output pixels, a test of which solid points (with their
 * pixel pitch) can stand between an emitter point and the window; `null`
 * when every solid can. A solid q shadows p from emitter point s only if it
 * lies on the segment s→p; s is within `e` (half the emitter's width) of the
 * axis c, so q is within `e` of the segment c→p, and its bearing from c is
 * within asin(e/|q − c|) of p's. It must also be nearer c than p, give or
 * take e.
 */
function solidFilter(
  scene: Scene,
  outGrid: GridSpec,
  win: PixelWindow | undefined,
): {
  test: (x: number, y: number, h: number, pitch: number) => boolean;
  box: { minX: number; minY: number; maxX: number; maxY: number };
} | null {
  if (!win) return null;
  const opx = outGrid.board.width / outGrid.width;
  const cx = scene.lamp.x;
  const cy = scene.lamp.y;
  const e = scene.lamp.emitterLateralMm / 2;
  const x0 = -outGrid.board.width / 2 + win.x0 * opx;
  const x1 = -outGrid.board.width / 2 + (win.x1 + 1) * opx;
  const y1 = outGrid.board.height / 2 - win.y0 * opx;
  const y0 = outGrid.board.height / 2 - (win.y1 + 1) * opx;
  // The axis inside (or right by) the window: every bearing is in play.
  if (cx >= x0 - e - opx && cx <= x1 + e + opx && cy >= y0 - e - opx && cy <= y1 + e + opx) return null;
  const corners = [
    [x0, y0],
    [x0, y1],
    [x1, y0],
    [x1, y1],
  ] as const;
  // Bearings measured from the window centre's, so the span never wraps.
  const mid = Math.atan2((y0 + y1) / 2 - cy, (x0 + x1) / 2 - cx);
  const rel = (x: number, y: number): number => {
    let d = Math.atan2(y - cy, x - cx) - mid;
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    return d;
  };
  let lo = Infinity;
  let hi = -Infinity;
  let rFar = 0;
  for (const [x, y] of corners) {
    const d = rel(x, y);
    lo = Math.min(lo, d);
    hi = Math.max(hi, d);
    rFar = Math.max(rFar, Math.hypot(x - cx, y - cy));
  }
  // Everything relevant lies within e (plus a pixel) of the triangle-ish
  // fan from the axis to the window, so within this box.
  const pad = e + 2 * opx;
  const box = {
    minX: Math.min(cx, x0) - pad,
    maxX: Math.max(cx, x1) + pad,
    minY: Math.min(cy, y0) - pad,
    maxY: Math.max(cy, y1) + pad,
  };
  // Nearest point of the window to the axis.
  const rNear = Math.hypot(Math.max(x0 - cx, 0, cx - x1), Math.max(y0 - cy, 0, cy - y1));
  // The emitter's lowest point throws a shadow farthest.
  const zLow = scene.lamp.heightMm - scene.lamp.emitterAxialMm / 2;
  return {
    box,
    test: (x, y, h, pitch) => {
      const r = Math.hypot(x - cx, y - cy);
      if (r > rFar + e + pitch) return false;
      // Too low to throw its shadow as far as the window: from an emitter
      // point s, q shadows only out to |q − s|·m, so out to (r + e)·m + e
      // from the axis.
      if (h < zLow) {
        const m = zLow / (zLow - h);
        if ((r + e + pitch) * m + e < rNear) return false;
      }
      const reach = e + pitch;
      const m = r <= reach ? Math.PI : Math.asin(reach / r) + 1e-3;
      const d = rel(x, y);
      return d >= lo - m && d <= hi + m;
    },
  };
}

/** Float32 stand-in for an infinite reach (a top at or above the emitter). */
const BIG = 3.0e38;

/** The solid pixels, nearest the lamp first, and the raster they come from. */
interface SplatSolids {
  readonly qx: Float64Array;
  readonly qy: Float64Array;
  readonly qh: Float64Array;
  /** Raster index of each. */
  readonly qk: Int32Array;
  readonly inside: Uint8Array;
  /** Scratch: per raster pixel, its centre's reach from this emitter sample. */
  readonly centreReach: Float32Array;
  readonly heights: Float32Array;
  readonly width: number;
  readonly step: number;
  readonly left: number;
  readonly top: number;
  /** How far from the lamp axis a solid may stand; the ray table is sized from it. */
  readonly reach: number;
}

/**
 * The polar table about one emitter sample: for ray t and radius i, how far
 * the solids up to that radius throw their shadow. One table serves every
 * sample; it is all zero between them.
 */
class RayTable {
  table = new Float32Array(0);
  /** Rays and radii of the present sample. */
  nT = 0;
  nR = 0;
  cosT: Float64Array = new Float64Array(0);
  sinT: Float64Array = new Float64Array(0);
  /** Per ray, the farthest deposit yet and the radius it was made at. */
  best = new Float32Array(0);
  bestJ = new Int32Array(0);
  /**
   * Per ray, the first and last radii that received a deposit, and the reach
   * beyond the last: most rays cross no solid, so the running maximum, the
   * reads and the clearing all skip them.
   */
  lo = new Int32Array(0);
  hi = new Int32Array(0);
  private end = new Float32Array(0);

  /** Set out `nT` rays of `nR` radii for the next sample. */
  lay(nT: number, nR: number): void {
    this.nT = nT;
    this.nR = nR;
    if (this.table.length < nT * nR) this.table = new Float32Array(nT * nR);
    ({ cos: this.cosT, sin: this.sinT } = rayAngles(nT));
    if (this.best.length < nT) {
      this.best = new Float32Array(nT);
      this.bestJ = new Int32Array(nT);
      this.lo = new Int32Array(nT);
      this.hi = new Int32Array(nT);
      this.end = new Float32Array(nT);
    } else {
      this.best.fill(0, 0, nT);
      this.bestJ.fill(0, 0, nT);
    }
    this.lo.fill(nR, 0, nT);
    this.hi.fill(-1, 0, nT);
  }

  /** Turn the deposits into running maxima along every ray; returns the farthest reach of all. */
  accumulate(): number {
    const { table, nR } = this;
    let farthest = 0;
    for (let t = 0; t < this.nT; t++) {
      const hi = this.hi[t] ?? -1;
      if (hi < 0) {
        this.end[t] = 0;
        continue;
      }
      const row = t * nR;
      let m = 0;
      for (let i = this.lo[t] ?? 0; i <= hi; i++) {
        const v = table[row + i] ?? 0;
        if (v > m) m = v;
        table[row + i] = m;
      }
      this.end[t] = m;
      if (m > farthest) farthest = m;
    }
    return farthest;
  }

  /** Reach of everything on ray `t` nearer than radius `i`. */
  reachOn(t: number, i: number): number {
    if (i > (this.hi[t] ?? -1)) return this.end[t] ?? 0;
    if (i < (this.lo[t] ?? 0)) return 0;
    return this.table[t * this.nR + i] ?? 0;
  }

  /** All zero again: the next sample's layout may differ. */
  clear(): void {
    for (let t = 0; t < this.nT; t++) {
      const hi = this.hi[t] ?? -1;
      if (hi >= 0) this.table.fill(0, t * this.nR + (this.lo[t] ?? 0), t * this.nR + hi + 1);
    }
  }
}

/**
 * Per raster pixel, which corners of a bilinear read about its centre stay on
 * its own piece: bit 0 the up-left quad, 1 up-right, 2 down-left, 3 down-right
 * (0 on bare board). Worked out once: every emitter sample asks a dozen
 * thousand times over.
 */
function insidePixels(ids: Int32Array, solid: Int32Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (const k of solid) {
    const own = ids[k];
    const x = k % w;
    const y = (k - x) / w;
    const l = x > 0 && ids[k - 1] === own;
    const r = x < w - 1 && ids[k + 1] === own;
    const u = y > 0 && ids[k - w] === own;
    const d = y < h - 1 && ids[k + w] === own;
    // Bit 4 marks the pixel solid even where no quad is whole.
    let bits = 16;
    if (l && u && ids[k - w - 1] === own) bits |= 1;
    if (r && u && ids[k - w + 1] === own) bits |= 2;
    if (l && d && ids[k + w - 1] === own) bits |= 4;
    if (r && d && ids[k + w + 1] === own) bits |= 8;
    out[k] = bits;
  }
  return out;
}

/**
 * Deposit every solid pixel's reach into the table about emitter point `s`.
 *
 * Inside a piece the height is bilinear between the four surrounding pixel
 * centres, so a sloped top is read where the ray actually is; where those
 * centres are not all this piece's (its rim, a gap), the containing pixel
 * stands in as a solid point at its own centre. The containing pixel's centre
 * also bounds the read: where the top steps between angular bins finer than a
 * pixel, the bilinear mix borrows the taller neighbour.
 *
 * A function of its own, on plain locals: this loop is most of a render, and
 * read through a closure its arrays cost a good part of the time again.
 */
function splat(q: SplatSolids, t: RayTable, s: Vec3): void {
  const { qx, qy, qh, qk, inside, centreReach, heights, width: w, step, left, top } = q;
  const { table, nR, nT, cosT, sinT, best, bestJ, lo, hi } = t;
  const n = qx.length;
  const sx = s.x;
  const sy = s.y;
  const sz = s.z;
  const inv = 1 / step;
  const tScale = nT / (2 * Math.PI);
  for (let i = 0; i < n; i++) {
    const dx = (qx[i] ?? 0) - sx;
    const dy = (qy[i] ?? 0) - sy;
    const h = qh[i] ?? 0;
    centreReach[qk[i] ?? 0] = h >= sz ? BIG : (Math.sqrt(dx * dx + dy * dy) * sz) / (sz - h);
  }
  for (let i = 0; i < n; i++) {
    const dx = (qx[i] ?? 0) - sx;
    const dy = (qy[i] ?? 0) - sy;
    const rq = Math.sqrt(dx * dx + dy * dy);
    if (rq < 1e-9) continue;
    const reach = centreReach[qk[i] ?? 0] ?? 0;
    // A board point reads the solids strictly nearer than itself: this one
    // counts from the first table radius at or past its centre.
    const j = Math.ceil(rq * inv);
    if (j >= nR) continue;
    const th = fastAngle(dy, dx) * tScale;
    // Half a pixel either side, as an angle: the rays through the middle of
    // the square. Its full corner-to-corner extent smeared every rim pixel
    // half a pixel sideways into the next bin and doubled the spill. (A hair
    // more, so a ray exactly between two pixel centres — the axis-aligned
    // ones through the lamp — is not lost to rounding.)
    const half = ((0.5005 * step) / rq) * tScale;
    const t0 = Math.ceil(th - half);
    const t1 = Math.floor(th + half);
    for (let tr = t0; tr <= t1; tr++) {
      const tt = tr < 0 ? tr + nT : tr >= nT ? tr - nT : tr;
      const idx = tt * nR + j;
      if (reach <= (table[idx] ?? 0)) continue;
      // A solid nearer on this ray already throws at least as far: this one
      // cannot change any board point's verdict. (The pixel's own centre
      // reach bounds what the ray reads in it.)
      const near = (bestJ[tt] ?? 0) <= j;
      const b = best[tt] ?? 0;
      if (near && reach <= b) continue;
      // Where the ray crosses the square, in pixels.
      const gx = (sx + rq * (cosT[tt] ?? 0) - left) * inv;
      const gy = (top - sy - rq * (sinT[tt] ?? 0)) * inv;
      const ix = Math.floor(gx);
      const iy = Math.floor(gy);
      if (ix < 0 || ix >= w) continue;
      const k = iy * w + ix;
      const bits = inside[k] ?? 0;
      if (bits === 0) continue;
      let v = centreReach[k] ?? 0;
      const right = gx - ix >= 0.5;
      const down = gy - iy >= 0.5;
      if ((bits & (down ? (right ? 8 : 4) : right ? 2 : 1)) !== 0) {
        const x0 = right ? ix : ix - 1;
        const y0 = down ? iy : iy - 1;
        const tx = gx - 0.5 - x0;
        const ty = gy - 0.5 - y0;
        const c = y0 * w + x0;
        const hh =
          (1 - ty) * ((1 - tx) * (heights[c] ?? 0) + tx * (heights[c + 1] ?? 0)) +
          ty * ((1 - tx) * (heights[c + w] ?? 0) + tx * (heights[c + w + 1] ?? 0));
        const bl = hh >= sz ? BIG : (rq * sz) / (sz - hh);
        if (bl < v) v = bl;
      }
      if (v > (table[idx] ?? 0)) {
        table[idx] = v;
        if (j < (lo[tt] ?? nR)) lo[tt] = j;
        if (j > (hi[tt] ?? -1)) hi[tt] = j;
      }
      if (near && v > b) {
        best[tt] = v;
        bestJ[tt] = j;
      }
    }
  }
}

/** Indices of `keys` in ascending order, ties by index. */
function orderBy(keys: Float64Array): Int32Array {
  // Sorting the keys with their index packed in is several times faster than
  // a comparator over an index array, and this runs for every small window.
  const n = keys.length;
  let max = 0;
  for (const v of keys) if (v > max) max = v;
  // 2²⁴ buckets of key above 2²⁴ indices still fit a double exactly.
  const scale = max > 0 ? (2 ** 24 - 1) / max : 0;
  const base = 2 ** 24;
  const packed = new Float64Array(n);
  for (let i = 0; i < n; i++) packed[i] = Math.floor((keys[i] ?? 0) * scale) * base + i;
  packed.sort();
  return Int32Array.from(packed, (v) => v % base);
}

/**
 * `atan2` in [0, 2π) to 2·10⁻⁸ (Abramowitz & Stegun 4.4.49): rays are never
 * nearer than 10⁻⁴ apart, and looking up each board pixel's ray was a third
 * of the simulation's time with the exact function.
 */
function fastAngle(y: number, x: number): number {
  const ax = x < 0 ? -x : x;
  const ay = y < 0 ? -y : y;
  const steep = ay > ax;
  const hi = steep ? ay : ax;
  if (hi === 0) return 0;
  const z = (steep ? ax : ay) / hi;
  const q = z * z;
  let a =
    z *
    (1 +
      q *
        (-0.3333314528 +
          q *
            (0.1999355085 +
              q *
                (-0.1420889944 +
                  q * (0.1065626393 + q * (-0.07528964 + q * (0.0429096138 + q * (-0.0161657367 + q * 0.0028662257))))))));
  if (steep) a = Math.PI / 2 - a;
  if (x < 0) a = Math.PI - a;
  return y < 0 ? 2 * Math.PI - a : a;
}

/**
 * Unit vectors of `n` rays evenly round the circle, cached by `n`: the
 * repair pass renders many small windows, and setting up the angles of a
 * table thousands of rays wide was a fair share of each.
 */
const angleCache = new Map<number, { cos: Float64Array; sin: Float64Array }>();
function rayAngles(n: number): { cos: Float64Array; sin: Float64Array } {
  let hit = angleCache.get(n);
  if (!hit) {
    const cos = new Float64Array(n);
    const sin = new Float64Array(n);
    const scale = n / (2 * Math.PI);
    for (let t = 0; t < n; t++) {
      cos[t] = Math.cos(t / scale);
      sin[t] = Math.sin(t / scale);
    }
    hit = { cos, sin };
    if (angleCache.size >= 256) angleCache.clear();
    angleCache.set(n, hit);
  }
  return hit;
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
/** The margin in output pixels: never less than a whole one, which on a large board is far wider. */
function adaptiveMarginPx(mmPerPx: number): number {
  return Math.ceil(ADAPTIVE_MARGIN_MM / mmPerPx);
}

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

/**
 * Pixels of the window `[x0, x1] × [y0, y1]` of a `w`-wide raster where
 * 0 < count < k, grown by `margin` pixels (square) within the window.
 */
function penumbraBand(
  count: Uint8Array,
  w: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  k: number,
  margin: number,
): Int32Array {
  const ww = x1 - x0 + 1;
  const wh = y1 - y0 + 1;
  const mixed = new Uint8Array(ww * wh);
  for (let y = 0; y < wh; y++) {
    for (let x = 0; x < ww; x++) {
      const c = count[(y + y0) * w + x + x0] ?? 0;
      if (c > 0 && c < k) mixed[y * ww + x] = 1;
    }
  }
  // Separable max filter: rows, then columns; each a sweep either way
  // tracking the distance to the nearest mixed pixel.
  const rowGrown = new Uint8Array(ww * wh);
  for (let y = 0; y < wh; y++) {
    let prev = -1e9;
    for (let x = 0; x < ww; x++) {
      if (mixed[y * ww + x] === 1) prev = x;
      if (x - prev <= margin) rowGrown[y * ww + x] = 1;
    }
    let next = 1e9;
    for (let x = ww - 1; x >= 0; x--) {
      if (mixed[y * ww + x] === 1) next = x;
      if (next - x <= margin) rowGrown[y * ww + x] = 1;
    }
  }
  const grown = new Uint8Array(ww * wh);
  for (let x = 0; x < ww; x++) {
    let prev = -1e9;
    for (let y = 0; y < wh; y++) {
      if (rowGrown[y * ww + x] === 1) prev = y;
      if (y - prev <= margin) grown[y * ww + x] = 1;
    }
    let next = 1e9;
    for (let y = wh - 1; y >= 0; y--) {
      if (rowGrown[y * ww + x] === 1) next = y;
      if (next - y <= margin) grown[y * ww + x] = 1;
    }
  }
  const out: number[] = [];
  for (let y = 0; y < wh; y++) {
    for (let x = 0; x < ww; x++) if (grown[y * ww + x] === 1) out.push((y + y0) * w + x + x0);
  }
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
        // Four a millimetre, or 200 across a wide block.
        const n = Math.max(1, Math.min(200, Math.ceil((t1 - t0) / 0.25)));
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
