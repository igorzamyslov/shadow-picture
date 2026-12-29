/**
 * The target in polar form about the lamp axis, and the choice of that axis.
 *
 * Every later stage reasons per ray: a board point at radius p on ray θ is dark
 * iff some solid nearer the lamp on that ray reaches past p. So the target is
 * reduced to its dark runs `[a_k, b_k]` along 720 rays, and everything the
 * solver builds is judged against those runs.
 */

import {
  type GridSpec,
  type Mask,
  createMask,
  dilate,
  distanceTransform,
  erode,
  gridAtResolution,
  mmPerPixel,
  pixelToWorld,
  resampleMask,
  worldToPixel,
} from './raster';
import { coarseScale, lampPitchFor } from './scale';
import { keepOutRadius } from './scene';
import { type PolarProfile, type Run, type Scene, type Vec2 } from './types';

export type { PolarProfile, Run } from './types';

export const PROFILE_BINS = 720;
/** Runs shorter than this along a ray (at a 400 mm board) are sampling noise, not picture. */
const MIN_RUN_MM = 1;

export interface ProfileOptions {
  readonly bins?: number;
  /** Open/close radius applied to the target first; 0 skips filtering. */
  readonly filterRadiusMm?: number;
  /** Runs on one ray separated by at most this much are merged (amendment 3). */
  readonly mergeGapMm?: number;
  readonly rStepMm?: number;
  /** `colourDistance(target)`, to speed up many profiles of one unfiltered raster. */
  readonly clear?: Float32Array;
}

/**
 * Remove detail the penumbra cannot reproduce: opening deletes slivers and
 * specks, closing fills nicks and pinholes. Solving for detail that will be
 * blurred away only buys pieces that do nothing.
 */
export function prefilterTarget(grid: GridSpec, target: Mask, radiusMm: number): Mask {
  const rPx = radiusMm / mmPerPixel(grid);
  if (rPx < 0.5) return target;
  const opened = dilate(erode(target, rPx), rPx);
  return erode(dilate(opened, rPx), rPx);
}

/** Centre angle of bin `i`. */
export function binAngle(bins: number, i: number): number {
  return ((i + 0.5) * 2 * Math.PI) / bins;
}

/** Bin containing direction `(dx, dy)` from the axis. */
export function binOfDirection(bins: number, dx: number, dy: number): number {
  let t = Math.atan2(dy, dx);
  if (t < 0) t += 2 * Math.PI;
  const i = Math.floor((t / (2 * Math.PI)) * bins);
  return i >= bins ? bins - 1 : i;
}

/** Distance along direction `(ux, uy)` from `(cx, cy)` to the board rectangle's edge. */
function rayExit(grid: GridSpec, cx: number, cy: number, ux: number, uy: number): number {
  const hw = grid.board.width / 2;
  const hh = grid.board.height / 2;
  let t = Number.POSITIVE_INFINITY;
  if (ux > 1e-12) t = Math.min(t, (hw - cx) / ux);
  else if (ux < -1e-12) t = Math.min(t, (-hw - cx) / ux);
  if (uy > 1e-12) t = Math.min(t, (hh - cy) / uy);
  else if (uy < -1e-12) t = Math.min(t, (-hh - cy) / uy);
  return Math.max(0, t);
}

/**
 * Per pixel, how far (in pixels) it is to the nearest one of the other
 * colour. A ray may skip that far at once: with it, `marchRay` returns the
 * same runs from a tenth of the reads. Worth its two distance transforms only
 * where hundreds of lamp positions are tried on one small raster.
 */
export function colourDistance(mask: Mask): Float32Array {
  const inverse = createMask(mask.width, mask.height);
  for (let i = 0; i < mask.data.length; i++) inverse.data[i] = mask.data[i] === 1 ? 0 : 1;
  const out = Float32Array.from(distanceTransform(mask).data);
  const light = distanceTransform(inverse).data;
  for (let i = 0; i < out.length; i++) if (mask.data[i] !== 1) out[i] = light[i] ?? 0;
  return out;
}

/** Dark runs along one ray, unmerged. Sampled at pixel centres, nearest. */
function marchRay(
  grid: GridSpec,
  target: Mask,
  cx: number,
  cy: number,
  theta: number,
  step: number,
  rLimit = Number.POSITIVE_INFINITY,
  clear?: Float32Array,
): Run[] {
  const ux = Math.cos(theta);
  const uy = Math.sin(theta);
  const rEnd = Math.min(rayExit(grid, cx, cy, ux, uy), rLimit);
  const sx = grid.width / grid.board.width;
  const sy = grid.height / grid.board.height;
  const { width, height } = grid;
  const data = target.data;
  // The ray in pixels.
  const x0 = (cx + grid.board.width / 2) * sx;
  const y0 = (grid.board.height / 2 - cy) * sy;
  const kx = ux * sx;
  const ky = -uy * sy;
  const perPx = 1 / (step * Math.max(sx, sy));
  const runs: Run[] = [];
  let start = -1;
  let prevR = 0;
  for (let r = 0; r < rEnd; r += step) {
    const ix = Math.floor(x0 + r * kx);
    const iy = Math.floor(y0 + r * ky);
    const inside = ix >= 0 && iy >= 0 && ix < width && iy < height && data[iy * width + ix] === 1;
    if (inside && start < 0) start = r === 0 ? 0 : (prevR + r) / 2;
    else if (!inside && start >= 0) {
      runs.push({ a: start, b: (prevR + r) / 2 });
      start = -1;
    }
    prevR = r;
    if (clear && ix >= 0 && iy >= 0 && ix < width && iy < height) {
      // Pixel centres may lie up to 0.71 px from the ray at either end.
      const skip = Math.floor(((clear[iy * width + ix] ?? 0) - 1.5) * perPx);
      if (skip > 0) {
        r += skip * step;
        prevR = r;
      }
    }
  }
  // A run still open at the board edge ends at the edge: the picture cannot
  // extend past the board, so neither should the cone.
  if (start >= 0) runs.push({ a: start, b: rEnd });
  return runs;
}

function mergeRuns(runs: readonly Run[], gap: number, shortest: number): Run[] {
  const out: Run[] = [];
  for (const r of runs) {
    if (r.b - r.a < shortest) continue;
    const last = out[out.length - 1];
    if (last && r.a - last.b <= gap) out[out.length - 1] = { a: last.a, b: r.b };
    else out.push(r);
  }
  return out;
}

/**
 * Polar profile of `target` about `axis`: per bin, the dark runs along the ray
 * through the bin centre. Filters first (unless `filterRadiusMm` is 0), clamps
 * runs at the board edge and merges near-touching runs.
 */
export function buildProfile(
  grid: GridSpec,
  target: Mask,
  axis: Vec2,
  options: ProfileOptions = {},
): PolarProfile {
  const bins = options.bins ?? PROFILE_BINS;
  const filtered = prefilterTarget(
    grid,
    target,
    options.filterRadiusMm ?? 1.5 * coarseScale(grid.board),
  );
  const coarse = coarseScale(grid.board);
  const step = options.rStepMm ?? Math.min(0.25 * coarse, mmPerPixel(grid) / 2);
  const gap = options.mergeGapMm ?? 10 * coarse;
  const shortest = MIN_RUN_MM * coarse;
  const clear = filtered === target ? options.clear : undefined;
  const runs: Run[][] = [];
  for (let i = 0; i < bins; i++) {
    runs.push(
      mergeRuns(
        marchRay(grid, filtered, axis.x, axis.y, binAngle(bins, i), step, undefined, clear),
        gap,
        shortest,
      ),
    );
  }
  lowerLaterRuns(grid, filtered, axis, runs, step, gap, shortest, clear);
  return { bins, center: axis, runs };
}

/**
 * A later run's inner edge `a` is taken where the bin's own edge rays meet
 * it, if that is nearer the axis than the bin centre's.
 *
 * Sampled on the centre ray alone, an inner edge lying near a ray (the
 * bird's wing, beside the body) becomes a staircase, each bin's sector
 * starting up to a few millimetres past the picture on one side of it. The
 * pieces that must hug that edge — light enters a later run at a and runs
 * along any strip left in front of them — are convex and can only touch the
 * staircase's corners, so a strip a tooth deep stayed lit all along the
 * edge. With a at the nearer side, the sector covers the picture there and
 * the picture itself (pieces stand only on it) is the limit. Only inner
 * edges of later runs move: the outline every cone casts to, b, does not.
 */
function lowerLaterRuns(
  grid: GridSpec,
  target: Mask,
  axis: Vec2,
  runs: Run[][],
  step: number,
  gap: number,
  shortest: number,
  clear?: Float32Array,
): void {
  const bins = runs.length;
  const edges = new Map<number, Run[]>();
  const edge = (i: number): Run[] => {
    const k = ((i % bins) + bins) % bins;
    let e = edges.get(k);
    if (!e) {
      e = mergeRuns(
        marchRay(grid, target, axis.x, axis.y, (k * 2 * Math.PI) / bins, step, undefined, clear),
        gap,
        shortest,
      );
      edges.set(k, e);
    }
    return e;
  };
  for (let i = 0; i < bins; i++) {
    const own = runs[i] ?? [];
    for (let k = 1; k < own.length; k++) {
      const run = own[k];
      const prev = own[k - 1];
      if (!run || !prev) continue;
      let a = run.a;
      for (const side of [edge(i), edge(i + 1)]) {
        // The same run seen from the edge ray: overlapping it, and a run of
        // its own there (not merged into the one before).
        const s = side.find((q) => q.a < run.b && q.b > run.a && q.a > prev.b);
        if (s && s.a < a) a = s.a;
      }
      if (a < run.a) own[k] = { a, b: run.b };
    }
  }
}

export interface RunHit {
  /** 0-based run index on the ray. */
  readonly index: number;
  readonly run: Run;
  readonly bin: number;
  readonly r: number;
}

/** The run containing board point `(x, y)`, or `null` outside the target. */
export function runAt(profile: PolarProfile, x: number, y: number): RunHit | null {
  const dx = x - profile.center.x;
  const dy = y - profile.center.y;
  const r = Math.sqrt(dx * dx + dy * dy);
  const bin = binOfDirection(profile.bins, dx, dy);
  const runs = profile.runs[bin] ?? [];
  for (let k = 0; k < runs.length; k++) {
    const run = runs[k];
    if (run && r >= run.a && r <= run.b) return { index: k, run, bin, r };
  }
  return null;
}

/** `b_1` per bin, `NaN` where the ray has no first run starting at the axis. */
export function firstRunRadii(profile: PolarProfile): Float64Array {
  const out = new Float64Array(profile.bins).fill(Number.NaN);
  for (let i = 0; i < profile.bins; i++) {
    const r = profile.runs[i]?.[0];
    if (r) out[i] = r.b;
  }
  return out;
}

export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return Number.NaN;
  const s = [...values].sort((a, b) => a - b);
  const pos = (p / 100) * (s.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const vl = s[lo] ?? 0;
  const vh = s[hi] ?? vl;
  return vl + (vh - vl) * (pos - lo);
}

export interface LampGate {
  readonly pass: boolean;
  readonly p10: number;
  readonly needed: number;
  /** Enlarge the picture about the lamp by this factor to pass. */
  readonly scaleNeeded: number;
}

/**
 * Amendment 6: a rim chip must sit clear of the glass at r ≈ ρ·b, so if a
 * tenth of the outline is nearer than `(r_glass + 14)/ρ` the cluster would
 * collide with the lamp. Refuse rather than produce a wrecked rim.
 */
export function lampGate(profile: PolarProfile, scene: Scene, rho: number): LampGate {
  const b1: number[] = [];
  for (const v of firstRunRadii(profile)) if (!Number.isNaN(v)) b1.push(v);
  const needed = (scene.lamp.glassDiameterMm / 2 + 14) / rho;
  const p10 = b1.length > 0 ? percentile(b1, 10) : 0;
  const pass = b1.length > 0 && p10 >= needed;
  return { pass, p10, needed, scaleNeeded: p10 > 0 ? needed / p10 : Number.POSITIVE_INFINITY };
}

export interface LampChoice {
  readonly x: number;
  readonly y: number;
  readonly score: number;
  /** Share of target area in the first run seen from the lamp (star-shapedness). */
  readonly visibleFraction: number;
  /** Share of bins with a second run. */
  readonly laterBins: number;
  /** Coefficient of variation of `b_1`. */
  readonly b1Spread: number;
  readonly candidates: number;
  readonly rejected: number;
  /** Every place scored, best first. */
  readonly ranked: readonly Vec2[];
}

/** Up to `count` of `places` in their order, none nearer than `apartMm` to one before it. */
export function spreadOut(places: readonly Vec2[], count: number, apartMm: number): Vec2[] {
  const out: Vec2[] = [];
  for (const { x, y } of places) {
    if (out.length >= count) break;
    if (out.every((q) => Math.hypot(q.x - x, q.y - y) >= apartMm)) out.push({ x, y });
  }
  return out;
}

interface LampScore {
  readonly score: number;
  readonly visibleFraction: number;
  readonly laterBins: number;
  readonly b1Spread: number;
}

const LAMP_BINS = 180;

function scoreLamp(
  grid: GridSpec,
  mask: Mask,
  x: number,
  y: number,
  step: number,
  rLimit: number,
  clear: Float32Array,
): LampScore | null {
  const dth = (2 * Math.PI) / LAMP_BINS;
  let total = 0;
  let first = 0;
  let later = 0;
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < LAMP_BINS; i++) {
    const runs = marchRay(grid, mask, x, y, binAngle(LAMP_BINS, i), step, rLimit, clear);
    const r0 = runs[0];
    if (!r0 || r0.a > 0) return null;
    for (const r of runs) total += ((r.b * r.b - r.a * r.a) / 2) * dth;
    first += ((r0.b * r0.b) / 2) * dth;
    if (runs.length > 1) later++;
    sum += r0.b;
    sumSq += r0.b * r0.b;
  }
  const mean = sum / LAMP_BINS;
  const cv = Math.sqrt(Math.max(0, sumSq / LAMP_BINS - mean * mean)) / Math.max(mean, 1e-9);
  const visibleFraction = first / Math.max(total, 1e-9);
  const laterBins = later / LAMP_BINS;
  return {
    score: visibleFraction - 0.3 * laterBins - 0.2 * cv,
    visibleFraction,
    laterBins,
    b1Spread: cv,
  };
}

/**
 * How far from the board's edge the solver puts a lamp when it can, mm. The
 * dark of a picture that runs off the board is as deep there as anywhere, and
 * a lamp on the very edge has no room for blocks on one side.
 */
export function lampEdgeMargin(scene: Scene): number {
  return 1.5 * keepOutRadius(scene);
}

/** Distance from a pixel's centre to the board's nearest edge, mm. */
export function boardEdgeDistance(grid: GridSpec, ix: number, iy: number): number {
  return mmPerPixel(grid) * (Math.min(ix, iy, grid.width - 1 - ix, grid.height - 1 - iy) + 0.5);
}

/**
 * Where the lamp can stand in the picture, nearest to `at` (world mm): `at` itself where the dark
 * hides the bulb there, else the nearest point where it does. Where the dark is too narrow
 * everywhere, its deepest point. The board's edge does not count: a fitting may be near a corner,
 * and only a lamp the app places itself keeps away from it (`lampEdgeMargin`).
 */
export function lampInPicture(grid: GridSpec, target: Mask, at: Vec2, scene: Scene): Vec2 {
  const { width, height } = grid;
  const depth = distanceTransform(target).data;
  const need = keepOutRadius(scene) / mmPerPixel(grid);
  const p = worldToPixel(grid, at);
  const px = Math.max(0, Math.min(width - 1, Math.floor(p.x)));
  const py = Math.max(0, Math.min(height - 1, Math.floor(p.y)));
  if ((depth[py * width + px] ?? 0) >= need) return at;
  let near = -1;
  let far = Number.POSITIVE_INFINITY;
  let deepest = 0;
  for (const [i, d] of depth.entries()) {
    if (d > (depth[deepest] ?? 0)) deepest = i;
    const from = ((i % width) + 0.5 - p.x) ** 2 + (Math.floor(i / width) + 0.5 - p.y) ** 2;
    if (d >= need && from < far) {
      far = from;
      near = i;
    }
  }
  const to = near < 0 ? deepest : near;
  return pixelToWorld(grid, to % width, Math.floor(to / width));
}

/** One raster of the picture the lamp's place is looked for on. */
class LampSearch {
  readonly px: number;
  candidates = 0;
  rejected = 0;
  best: { readonly ix: number; readonly iy: number; readonly s: LampScore } | null = null;
  private readonly scored: (Vec2 & { readonly score: number })[] = [];
  private readonly depth: Float32Array;
  private readonly clear: Float32Array;
  /** The dark pixels' bounding box: rays need only reach its far side, not the board's. */
  private readonly box: { minX: number; maxX: number; minY: number; maxY: number };

  constructor(
    readonly grid: GridSpec,
    private readonly mask: Mask,
    /** Least distance from a spot to the light, pixels. */
    private readonly need: number,
    /** How finely the rays that score a spot are walked, mm. */
    private readonly stepMm: number,
  ) {
    this.px = mmPerPixel(grid);
    this.depth = distanceTransform(mask).data;
    this.clear = colourDistance(mask);
    const box = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
    mask.data.forEach((v, i) => {
      if (v !== 1) return;
      const ix = i % grid.width;
      const iy = (i - ix) / grid.width;
      box.minX = Math.min(box.minX, ix);
      box.maxX = Math.max(box.maxX, ix + 1);
      box.minY = Math.min(box.minY, iy);
      box.maxY = Math.max(box.maxY, iy + 1);
    });
    this.box = box;
  }

  /** Whether the glass is hidden here, at least `edgeMm` from the board's edge. */
  fits(ix: number, iy: number, edgeMm: number): boolean {
    const { width, height } = this.grid;
    return (
      ix >= 0 &&
      iy >= 0 &&
      ix < width &&
      iy < height &&
      (this.depth[iy * width + ix] ?? 0) >= this.need &&
      boardEdgeDistance(this.grid, ix, iy) >= edgeMm
    );
  }

  /** Every pixel that fits, in scan order. */
  spots(edgeMm: number): { ix: number; iy: number }[] {
    const out: { ix: number; iy: number }[] = [];
    for (let iy = 0; iy < this.grid.height; iy++) {
      for (let ix = 0; ix < this.grid.width; ix++)
        if (this.fits(ix, iy, edgeMm)) out.push({ ix, iy });
    }
    return out;
  }

  /** Score a spot that fits; the first best wins ties. */
  consider(ix: number, iy: number): void {
    const { px, grid, box } = this;
    this.candidates++;
    const reach =
      px *
        Math.hypot(Math.max(ix - box.minX, box.maxX - ix), Math.max(iy - box.minY, box.maxY - iy)) +
      2 * coarseScale(grid.board);
    const at = this.world(ix, iy);
    const s = scoreLamp(grid, this.mask, at.x, at.y, this.stepMm, reach, this.clear);
    if (!s) {
      this.rejected++;
      return;
    }
    this.scored.push({ ...at, score: s.score });
    if (!this.best || s.score > this.best.s.score) this.best = { ix, iy, s };
  }

  /** Try the checkerboard of pixels within `reach` of the best spot so far. */
  refine(reach: number, edgeMm: number): void {
    const from = this.best;
    if (!from) return;
    for (let dy = -reach; dy <= reach; dy++) {
      for (let dx = -reach; dx <= reach; dx++) {
        if ((dx === 0 && dy === 0) || (dx + dy) % 2 !== 0) continue;
        if (this.fits(from.ix + dx, from.iy + dy, edgeMm))
          this.consider(from.ix + dx, from.iy + dy);
      }
    }
  }

  private world(ix: number, iy: number): { x: number; y: number } {
    const { board } = this.grid;
    return {
      x: (ix + 0.5) * this.px - board.width / 2,
      y: board.height / 2 - (iy + 0.5) * this.px,
    };
  }

  result(): LampChoice | null {
    if (!this.best) return null;
    const { ix, iy, s } = this.best;
    return {
      ...this.world(ix, iy),
      ...s,
      candidates: this.candidates,
      rejected: this.rejected,
      ranked: this.scored.sort((a, b) => b.score - a.score),
    };
  }
}

/** Spots scored on the fine raster before the best is refined. */
const FINE_LAMP_SPOTS = 400;

/**
 * Spec §4: among target points at least the keep-out radius from the edge,
 * take the one from which the target is most star-shaped, with fewest later
 * runs and the roundest first run. A coarse lattice then a local refinement;
 * deterministic (first best in scan order wins ties). `null` if no point
 * qualifies — the caller must report that, not guess.
 */
export function chooseLamp(grid: GridSpec, target: Mask, scene: Scene): LampChoice | null {
  return chooseCoarse(grid, target, scene) ?? chooseFine(grid, target, scene);
}

/** On a coarse copy of the picture: quick, and good for all but thin ones. */
function chooseCoarse(grid: GridSpec, target: Mask, scene: Scene): LampChoice | null {
  const coarse = gridAtResolution(grid.board, lampPitchFor(grid.board));
  const unit = coarseScale(grid.board);
  // On a big board a pixel is as wide as the glass, so up to one more of them
  // makes sure of the room.
  const need = keepOutRadius(scene) / mmPerPixel(coarse) + Math.min(1, unit - 1);
  const search = new LampSearch(
    coarse,
    resampleMask(target, coarse.width, coarse.height),
    need,
    unit,
  );
  const margin = lampEdgeMargin(scene);
  let edge = margin;
  const lattice = Math.max(1, Math.round((10 * unit) / search.px));
  for (let iy = lattice >> 1; iy < coarse.height; iy += lattice) {
    for (let ix = lattice >> 1; ix < coarse.width; ix += lattice)
      if (search.fits(ix, iy, edge)) search.consider(ix, iy);
  }
  // A thin target may have qualifying pixels the lattice stepped over.
  // One dark only along the board's edge has no better place than there.
  for (const e of [margin, 0]) {
    if (search.candidates > 0) break;
    edge = e;
    for (const p of search.spots(edge)) search.consider(p.ix, p.iy);
  }
  search.refine(lattice, edge);
  return search.result();
}

/**
 * On the solver's own raster, for a picture the coarse one found no room in.
 * Its pixel is 50 mm on a 10 m board, so a band 60 mm wide, room enough for a
 * 57 mm keep-out, vanishes in it or falls a pixel short. Here the room asked
 * for is the keep-out and nothing more: what `solve` reports when this fails.
 */
function chooseFine(grid: GridSpec, target: Mask, scene: Scene): LampChoice | null {
  const search = new LampSearch(
    grid,
    target,
    keepOutRadius(scene) / mmPerPixel(grid),
    mmPerPixel(grid) / 2,
  );
  let edge = lampEdgeMargin(scene);
  let spots = search.spots(edge);
  if (spots.length === 0) {
    edge = 0;
    spots = search.spots(edge);
  }
  const step = Math.max(1, Math.ceil(spots.length / FINE_LAMP_SPOTS));
  for (let i = step >> 1; i < spots.length; i += step) {
    const p = spots[i];
    if (p) search.consider(p.ix, p.iy);
  }
  search.refine(Math.min(10, step), edge);
  return search.result();
}
