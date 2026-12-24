/**
 * The scatter cluster while it is being built: the pieces placed so far, which
 * bins of the outline they draw, and the one judge of whether another may
 * stand somewhere. The passes that decide *where* to put pieces — `cover`,
 * `strays`, `fill`, `repair` — work on this.
 */

import { CHIP_MAX_MM, type ChipSize, chipSize, diameter } from './chips';
import { planeHeight } from './cone';
import {
  type Bounds,
  area,
  bounds,
  boundsOverlap,
  centroid,
  clipRayConvex,
  convexInradius,
  distanceToSegment,
  minWidth,
  pointInRing,
  ringDistance,
} from './polygon';
import { binAngle, binOfDirection, runAt } from './profile';
import { type Rng, uniform } from './random';
import { type GridSpec, type Mask, forEachPixelInRing, pixelToWorld } from './raster';
import {
  MAX_HEIGHT_TO_WIDTH,
  MIN_AREA_MM2,
  MIN_INRADIUS_MM,
  type RuleCheckOptions,
  buildRuleViolations,
  gapViolations,
} from './rules';
import { REFERENCE_BOARD_MM, coarseScale } from './scale';
import { MIN_PIECE_HEIGHT_MM, glassClearHeight, keepOutRadius, socketRadius } from './scene';
import { compactness, maxPieceHeight } from './sizes';
import {
  type DroppedFeature,
  type Piece,
  type PieceLimit,
  type PieceRole,
  type PolarProfile,
  type Ring,
  type Scene,
  type TopPlane,
  type Vec2,
} from './types';

export interface ScatterOptions {
  /** Cluster size ρ: rim chips sit at r ≈ ρ·b₁(θ). */
  readonly clusterSize: number;
  /** Few (0) ↔ many (1) pieces. */
  readonly pieces: number;
  readonly gapMm: number;
  /** The largest piece the printer takes; none may exceed it, more are used instead. */
  readonly maxPieceMm?: PieceLimit;
  /** Repair the cover against its simulated soft shadow; omitted, no repair. */
  readonly repair?: RepairOptions;
}

export interface RepairOptions {
  /** The user's picture (dark = 1), which the lit patches are found in. */
  readonly target: Mask;
  /** Simulation pitch and emitter samples; the metrics' own, so the final field can be reused. */
  readonly mmPerPx: number;
  readonly samples: number;
  /** Pitch the pieces are rasterised at, when finer than `mmPerPx`. */
  readonly solidMmPerPx?: number;
}

/**
 * Few↔many also scales the chips: the same cluster filled by more pieces needs
 * smaller ones, so the count can rise all the way to "many" instead of stalling
 * once the cluster is full. 1 at the default dial.
 */
function chipSizeFactor(pieces: number): number {
  const p = Math.min(1, Math.max(0, pieces));
  return 1.12 - 0.24 * p;
}

/** Longest circular run of `true`; returns its start and length. */
export function widestSpan(mask: ArrayLike<boolean>): { start: number; length: number } {
  const n = mask.length;
  let first = -1;
  for (let i = 0; i < n; i++) {
    if (!mask[i]) {
      first = i;
      break;
    }
  }
  if (first < 0) return { start: 0, length: n };
  let best = { start: 0, length: 0 };
  let cur = 0;
  let cs = 0;
  for (let i = 1; i <= n; i++) {
    const j = (first + i) % n;
    if (mask[j]) {
      if (cur === 0) cs = j;
      cur++;
      if (cur > best.length) best = { start: cs, length: cur };
    } else cur = 0;
  }
  return best;
}

/** How many pieces a solve may place, and how many of them as strays. */
export interface Budget {
  readonly total: number;
  readonly strays: number;
}

/** Bins are counted covered on the footprint shrunk by this much. */
const COVER_INSET_MM = 0.5;
const SETTLE_STEP_MM = 0.4;
const SETTLE_MAX_MM = 8;
/** Largest enlargement of a placed chip at the default dial. */
const GROW_MAX = 1.45;

export interface Candidate {
  readonly ring: Ring;
  readonly role: PieceRole;
  readonly plane: TopPlane;
  readonly run: number;
  /** Bins whose centre ray meets the inset footprint at a point on run `run`'s cone. */
  readonly bins: readonly number[];
  /**
   * Every (bin, run) cell, as `bin·stride + run`, the piece draws: amendment 1
   * lets a footprint straddle runs, each point cut by its own run's cone.
   */
  readonly cells: readonly number[];
  /** Outer/inner radius ratio of the footprint about the axis. */
  readonly radialRatio: number;
}

export interface Placed {
  readonly piece: Piece;
  readonly box: Bounds;
  readonly run: number;
  /** (bin, run) cells this piece is counted on, so a grown piece can be re-counted. */
  readonly cells: readonly number[];
  /** Strays: the picture it darkened when placed, mm², by which they are ranked. */
  readonly worth: number;
}

export class Cluster {
  readonly lz: number;
  readonly hmin = MIN_PIECE_HEIGHT_MM;
  readonly hCap: number;
  /** Radius of the keep-out sphere round the glass. */
  private readonly rGlass: number;
  readonly bins: number;
  readonly dth: number;
  readonly cx: number;
  readonly cy: number;
  /** Picture-relative lengths are multiplied by this; 1 up to a 400 mm board. */
  readonly coarse: number;
  /** How rim and inner chips are cut: to fill the cluster. */
  readonly chip: ChipSize;
  /** How strays are cut: they stand out by the outline, so to the picture. */
  readonly strayChip: ChipSize;
  private readonly maxWidth: number;
  private readonly maxDepth: number;
  readonly rho: number;
  readonly gap: number;
  /** Chip size multiplier from the pieces dial: more pieces, smaller chips. */
  readonly size: number;
  /** Slim lamp-pointing chips placed as a last resort (they read as spokes). */
  sticks = 0;
  /** The cells of each stray dropped to stay within the budget. */
  readonly overBudget: (readonly number[])[] = [];
  /** Fixes the repair pass kept. */
  repairs = 0;
  /**
   * Where the last `evaluate` that failed on containment or the gap broke
   * the rules (null for other failures), so a fit can give way just there.
   */
  failAt: Vec2 | null = null;
  /** The neighbour it came too near, if that was it; the spot is only worked out when asked for. */
  failBy: Ring | null = null;
  private readonly ruleOptions: RuleCheckOptions;
  readonly runStride: number;
  /** Per pixel: run index (−1 off target), cone height and radius. */
  readonly pixRun: Int8Array;
  readonly pixCone: Float32Array;
  private readonly pixR: Float32Array;
  private readonly pixX: Float32Array;
  private readonly pixY: Float32Array;
  readonly placed: Placed[] = [];
  readonly coverage: Int32Array;
  readonly infeasible: Uint8Array;
  /** First piece to cover each first-run bin; drives the seam pass. */
  readonly owner: Int32Array;
  readonly notes: string[] = [];
  readonly dropped: DroppedFeature[] = [];

  constructor(
    readonly scene: Scene,
    readonly grid: GridSpec,
    target: Mask,
    readonly profile: PolarProfile,
    options: ScatterOptions,
    readonly rng: Rng,
  ) {
    this.lz = scene.lamp.heightMm;
    this.hCap = maxPieceHeight(scene, options.maxPieceMm);
    this.rGlass = keepOutRadius(scene);
    this.bins = profile.bins;
    this.dth = (2 * Math.PI) / this.bins;
    this.cx = profile.center.x;
    this.cy = profile.center.y;
    this.rho = options.clusterSize;
    this.maxWidth = options.maxPieceMm?.width ?? Number.POSITIVE_INFINITY;
    this.maxDepth = options.maxPieceMm?.depth ?? Number.POSITIVE_INFINITY;
    this.coarse = coarseScale(scene.board);
    const scale = Math.max(scene.board.width, scene.board.height) / REFERENCE_BOARD_MM;
    const longest = Math.min(this.maxWidth, this.maxDepth);
    this.chip = chipSize(scale * compactness(this.rho), longest);
    this.strayChip = chipSize(scale, longest);
    this.gap = options.gapMm;
    this.ruleOptions = options.maxPieceMm ? { maxPieceMm: options.maxPieceMm } : {};
    this.size = chipSizeFactor(options.pieces);
    let stride = 1;
    for (const r of profile.runs) stride = Math.max(stride, r.length);
    this.runStride = stride;
    this.coverage = new Int32Array(this.bins * stride);
    this.infeasible = new Uint8Array(this.bins * stride);
    this.owner = new Int32Array(this.bins).fill(-1);

    const n = grid.width * grid.height;
    this.pixRun = new Int8Array(n).fill(-1);
    this.pixCone = new Float32Array(n);
    this.pixR = new Float32Array(n);
    this.pixX = new Float32Array(n);
    this.pixY = new Float32Array(n);
    for (let py = 0; py < grid.height; py++) {
      for (let px = 0; px < grid.width; px++) {
        const i = py * grid.width + px;
        if (target.data[i] !== 1) continue;
        const w = pixelToWorld(grid, px, py);
        const hit = runAt(profile, w.x, w.y);
        if (!hit) continue;
        this.pixRun[i] = Math.min(hit.index, 127);
        this.pixCone[i] = this.lz * (1 - hit.r / hit.run.b);
        this.pixR[i] = hit.r;
        this.pixX[i] = w.x;
        this.pixY[i] = w.y;
      }
    }
  }

  run(bin: number, k: number): { a: number; b: number } | undefined {
    return this.profile.runs[((bin % this.bins) + this.bins) % this.bins]?.[k];
  }

  binOf(theta: number): number {
    return binOfDirection(this.bins, Math.cos(theta), Math.sin(theta));
  }

  private heightAt(plane: TopPlane, cone: number, r: number, x: number, y: number): number {
    return Math.max(
      this.hmin,
      Math.min(cone, planeHeight(plane, x, y), glassClearHeight(this.scene, r)),
    );
  }

  /**
   * Accept or reject a footprint. Cheap geometric rules first, then the
   * pixel-exact containment and height rules, then the bins it covers.
   */
  evaluate(
    ring: Ring,
    role: PieceRole,
    plane: TopPlane,
    run: number,
    gap = this.gap,
    skip = -1,
  ): Candidate | null {
    this.failAt = null;
    this.failBy = null;
    if (ring.length < 3) return null;
    const box = bounds(ring);
    const hw = this.scene.board.width / 2;
    const hh = this.scene.board.height / 2;
    if (box.minX < -hw || box.maxX > hw || box.minY < -hh || box.maxY > hh) return null;
    if (box.maxX - box.minX > this.maxWidth || box.maxY - box.minY > this.maxDepth) return null;
    if (area(ring) < MIN_AREA_MM2) return null;
    const w = minWidth(ring);
    // Tallest this footprint may stand.
    const limit = Math.min(this.hCap, MAX_HEIGHT_TO_WIDTH * w);
    if (w < 2 * MIN_INRADIUS_MM) return null;
    const axis = { x: this.cx, y: this.cy };
    if (pointInRing(ring, axis)) return null;
    let rMin = Number.POSITIVE_INFINITY;
    let rMax = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      if (!a || !b) continue;
      rMin = Math.min(rMin, distanceToSegment(axis, a, b));
      rMax = Math.max(rMax, Math.hypot(a.x - this.cx, a.y - this.cy));
    }
    if (rMin < socketRadius(this.scene)) return null;
    for (let k = 0; k < this.placed.length; k++) {
      const p = this.placed[k];
      if (!p || k === skip || !boundsOverlap(box, p.box, gap)) continue;
      if (ringDistance(ring, p.piece.footprint) < gap) {
        this.failBy = p.piece.footprint;
        return null;
      }
    }

    // The boundary first: it is where a cone-topped chip peaks (its innermost
    // edge) and where most candidates leave the target, and it costs a tenth
    // of the raster pass below.
    // Sampling it every half millimetre let corners poke a few thousandths of
    // a mm² past a bin whose outline steps in between samples, so it is tested
    // exactly: each edge is split where it crosses a bin boundary, and within
    // one bin the run is a fixed [a, b] — r along a straight piece is largest
    // at an end and smallest at the foot of the perpendicular from the axis.
    let hMax = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      if (!a || !b) continue;
      const h = this.edgeTop(a, b, plane);
      if (h < 0) return null;
      hMax = Math.max(hMax, h);
      if (hMax > limit) {
        this.failAt = null;
        return null;
      }
    }
    const okPixels = forEachPixelInRing(this.grid, ring, (i) => {
      // In the target, in any run (amendment 1): the run boundary between a
      // main run and a later one on the next bin is no wall for a chip.
      const cone = this.pixCone[i] ?? 0;
      if ((this.pixRun[i] ?? -1) < 0 || cone < this.hmin) {
        this.failAt = pixelToWorld(this.grid, i % this.grid.width, Math.floor(i / this.grid.width));
        return false;
      }
      const h = this.heightAt(plane, cone, this.pixR[i] ?? 0, this.pixX[i] ?? 0, this.pixY[i] ?? 0);
      if (h > hMax) hMax = h;
      return true;
    });
    if (!okPixels || hMax > limit) return null;
    // Neither pass sees the ridge inside the footprint where the falling cone
    // meets the rising glass clearance; 0.1 mm over the limit slipped by there.
    if (rMin < this.rGlass && !this.ridgeWithin(ring, plane, limit)) return null;
    // Last: finding it exactly costs more than everything above. A convex
    // shape's inradius is at least a third of its width, so most need not ask.
    if (w < 3 * MIN_INRADIUS_MM && convexInradius(ring) < MIN_INRADIUS_MM) return null;

    return {
      ring,
      role,
      plane,
      run,
      ...this.coveredCells(ring, plane, run),
      radialRatio: rMax / Math.max(rMin, 1e-6),
    };
  }

  /**
   * Where the cone of a run ending at `b` meets the glass clearance. The top
   * rises towards this radius from inside (the glass) and falls beyond it (the
   * cone), so it is each ray's peak; the ridge's height is `lz·(1 − r/b)`.
   */
  private ridgeRadius(b: number): number {
    return this.rGlass / Math.sqrt(1 + (this.lz / b) ** 2);
  }

  /**
   * Whether the ridge inside a footprint stays within `limit`. In one bin the
   * ridge is an arc at one height: it either crosses the footprint's edge,
   * where `edgeTop` has measured it, or its middle is inside.
   */
  private ridgeWithin(ring: Ring, plane: TopPlane, limit: number): boolean {
    // A plane only lowers it; one low enough settles the matter.
    if (plane && ring.every((p) => planeHeight(plane, p.x, p.y) <= limit)) return true;
    for (const bin of this.binsUnder(ring)) {
      const th = binAngle(this.bins, bin);
      for (const run of this.profile.runs[bin] ?? []) {
        const r = this.ridgeRadius(run.b);
        if (r < run.a || this.lz * (1 - r / run.b) <= limit) continue;
        const p = { x: this.cx + r * Math.cos(th), y: this.cy + r * Math.sin(th) };
        if (planeHeight(plane, p.x, p.y) > limit && pointInRing(ring, p)) return false;
      }
    }
    return true;
  }

  /** The bins a footprint clear of the axis reaches into. */
  private binsUnder(ring: Ring): number[] {
    const ref = Math.atan2(
      ring.reduce((s, p) => s + p.y, 0) / ring.length - this.cy,
      ring.reduce((s, p) => s + p.x, 0) / ring.length - this.cx,
    );
    let lo = Number.POSITIVE_INFINITY;
    let hi = Number.NEGATIVE_INFINITY;
    for (const p of ring) {
      let d = Math.atan2(p.y - this.cy, p.x - this.cx) - ref;
      while (d > Math.PI) d -= 2 * Math.PI;
      while (d < -Math.PI) d += 2 * Math.PI;
      lo = Math.min(lo, d);
      hi = Math.max(hi, d);
    }
    const out: number[] = [];
    const end = Math.floor((ref + hi) / this.dth);
    for (let k = Math.floor((ref + lo) / this.dth); k <= end; k++)
      out.push(((k % this.bins) + this.bins) % this.bins);
    return out;
  }

  /**
   * Highest top along edge `a → b`, or −1 if any point of it leaves the
   * target or stands where its run's cone is under h_min. Exact, not sampled.
   */
  private edgeTop(a: Vec2, b: Vec2, plane: TopPlane): number {
    const ax = a.x - this.cx;
    const ay = a.y - this.cy;
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    // Bin boundaries crossed: the edge sweeps under π about the axis (it
    // never passes through the socket), so the unwrapped sweep is short.
    const ta = Math.atan2(ay, ax);
    let dt = Math.atan2(ay + ey, ax + ex) - ta;
    if (dt > Math.PI) dt -= 2 * Math.PI;
    if (dt < -Math.PI) dt += 2 * Math.PI;
    const cuts = [0, 1];
    const k0 = Math.floor(Math.min(ta, ta + dt) / this.dth) + 1;
    const k1 = Math.floor(Math.max(ta, ta + dt) / this.dth);
    for (let k = k0; k <= k1; k++) {
      const ux = Math.cos(k * this.dth);
      const uy = Math.sin(k * this.dth);
      // On the boundary ray: u × (a + t·e − c) = 0.
      const den = ux * ey - uy * ex;
      if (Math.abs(den) < 1e-15) continue;
      const t = -(ux * ay - uy * ax) / den;
      if (t > 0 && t < 1) cuts.push(t);
    }
    cuts.sort((p, q) => p - q);
    let top = 0;
    for (let s = 0; s + 1 < cuts.length; s++) {
      const t0 = cuts[s] ?? 0;
      const t1 = cuts[s + 1] ?? 1;
      const tm = (t0 + t1) / 2;
      const bin = binOfDirection(this.bins, ax + tm * ex, ay + tm * ey);
      // Foot of the perpendicular from the axis, clamped to this piece.
      const len2 = ex * ex + ey * ey;
      const foot = len2 > 0 ? -(ax * ex + ay * ey) / len2 : t0;
      const tf = Math.min(t1, Math.max(t0, foot));
      const r0 = Math.hypot(ax + t0 * ex, ay + t0 * ey);
      const r1 = Math.hypot(ax + t1 * ex, ay + t1 * ey);
      const rf = Math.hypot(ax + tf * ex, ay + tf * ey);
      const rHi = Math.max(r0, r1);
      // Within one bin the piece spans radii [rf, rHi]; a gap between runs is
      // off the target, so all of it must sit in a single run.
      const rr = (this.profile.runs[bin] ?? []).find((q) => q.a <= rf && rHi <= q.b);
      if (!rr || this.lz * (1 - rHi / rr.b) < this.hmin) {
        // Where it broke: the inner-most point if that is off every run,
        // else the outer end.
        const innerOk = (this.profile.runs[bin] ?? []).some((q) => q.a <= rf && rf <= q.b);
        const t = innerOk ? (r0 > r1 ? t0 : t1) : tf;
        this.failAt = { x: a.x + t * ex, y: a.y + t * ey };
        return -1;
      }
      const ts = [t0, tf, t1];
      const ridge = this.ridgeRadius(rr.b);
      if (rf < ridge && ridge < rHi) {
        const perp = Math.hypot(ax + foot * ex, ay + foot * ey);
        const along = Math.sqrt(Math.max(0, ridge * ridge - perp * perp) / Math.max(len2, 1e-12));
        for (const t of [foot - along, foot + along]) if (t > t0 && t < t1) ts.push(t);
      }
      for (const t of ts) {
        const r = Math.hypot(ax + t * ex, ay + t * ey);
        const cone = this.lz * (1 - r / rr.b);
        top = Math.max(top, this.heightAt(plane, cone, r, a.x + t * ex, a.y + t * ey));
      }
    }
    return top;
  }

  /**
   * The (bin, run) cells whose bin-centre ray meets the inset footprint
   * somewhere on that run's cone, and the bins of them on run `run`.
   */
  private coveredCells(
    ring: Ring,
    plane: TopPlane,
    run: number,
  ): { bins: number[]; cells: number[] } {
    const bins: number[] = [];
    const cells: number[] = [];
    for (const bin of this.binsUnder(ring)) {
      const th = binAngle(this.bins, bin);
      const ux = Math.cos(th);
      const uy = Math.sin(th);
      const seg = clipRayConvex(ring, { x: this.cx, y: this.cy }, { x: ux, y: uy }, COVER_INSET_MM);
      if (!seg) continue;
      const runs = this.profile.runs[bin] ?? [];
      for (let j = 0; j < runs.length && j < this.runStride; j++) {
        const r = runs[j];
        if (!r) continue;
        const t0 = Math.max(seg.t0, r.a);
        const t1 = Math.min(seg.t1, r.b);
        if (t0 > t1) continue;
        // Along one ray the cone and the plane are both linear in r, and the
        // glass limit only loosens outward, so testing the ends and middle is
        // exact enough to find any stretch where the top sits on the cone.
        for (const t of [t1, (t0 + t1) / 2, t0]) {
          const cone = this.lz * (1 - t / r.b);
          if (cone < this.hmin) continue;
          const x = this.cx + t * ux;
          const y = this.cy + t * uy;
          if (Math.min(planeHeight(plane, x, y), glassClearHeight(this.scene, t)) >= cone - 1e-9) {
            cells.push(bin * this.runStride + j);
            if (j === run) bins.push(bin);
            break;
          }
        }
      }
    }
    return { bins, cells };
  }

  place(c: Candidate, worth = 0): Piece {
    const piece: Piece = {
      id: this.placed.length,
      footprint: c.ring,
      role: c.role,
      plane: c.plane,
      minHeightMm: this.hmin,
    };
    this.placed.push({ piece, box: bounds(c.ring), run: c.run, cells: c.cells, worth });
    for (const cell of c.cells) {
      this.coverage[cell] = (this.coverage[cell] ?? 0) + 1;
      const b = Math.floor(cell / this.runStride);
      if (cell % this.runStride === 0 && this.owner[b] === -1) this.owner[b] = piece.id;
    }
    return piece;
  }

  /** Swap placed piece `idx` for candidate `c`, re-counting the cells it draws. */
  replace(idx: number, c: Candidate): void {
    const p = this.placed[idx];
    if (!p) return;
    for (const cell of p.cells) this.coverage[cell] = (this.coverage[cell] ?? 1) - 1;
    for (const cell of c.cells) this.coverage[cell] = (this.coverage[cell] ?? 0) + 1;
    this.placed[idx] = {
      ...p,
      piece: { ...p.piece, footprint: c.ring, plane: c.plane },
      box: bounds(c.ring),
      cells: c.cells,
    };
  }

  /**
   * Slide a stray towards the lamp until it touches the run's inner edge (or
   * a neighbour): the jittered, sawn-off corners of a chip leave its inner
   * side a few millimetres off a_k, and that strip is lit.
   */
  settle(c: Candidate): Candidate {
    const m = centroid(c.ring);
    const rr = Math.hypot(m.x - this.cx, m.y - this.cy);
    if (rr < 1e-9) return c;
    const ux = (this.cx - m.x) / rr;
    const uy = (this.cy - m.y) / rr;
    let best = c;
    const step = SETTLE_STEP_MM * this.coarse;
    for (let d = step; d <= SETTLE_MAX_MM * this.coarse; d += step) {
      const t = this.evaluate(
        c.ring.map((q) => ({ x: q.x + ux * d, y: q.y + uy * d })),
        c.role,
        c.plane,
        c.run,
      );
      if (!t) break;
      best = t;
    }
    return best;
  }

  /** Take back every piece `keep` turns down; ids and the cover counts are redone. */
  keepOnly(keep: (index: number) => boolean): void {
    const kept = this.placed.filter((_, i) => keep(i));
    this.placed.length = 0;
    this.coverage.fill(0);
    this.owner.fill(-1);
    for (const p of kept) {
      const id = this.placed.length;
      this.placed.push({ ...p, piece: { ...p.piece, id } });
      for (const cell of p.cells) {
        this.coverage[cell] = (this.coverage[cell] ?? 0) + 1;
        const b = Math.floor(cell / this.runStride);
        if (cell % this.runStride === 0 && this.owner[b] === -1) this.owner[b] = id;
      }
    }
  }

  /**
   * Enlarge placed piece `idx` about its centroid, as far as every rule allows
   * and at most to `maxScale`, stopping `gap` short of its neighbours. A
   * scaled-up convex chip contains the original, so it still covers every
   * bin it did; the counts are redone for the bins it adds.
   */
  grow(idx: number, maxScale: number, gap: number): boolean {
    const p = this.placed[idx];
    if (!p || maxScale <= 1.02) return false;
    const ring = p.piece.footprint;
    const c = centroid(ring);
    const at = (s: number): Candidate | null =>
      this.evaluate(
        ring.map((q) => ({ x: c.x + s * (q.x - c.x), y: c.y + s * (q.y - c.y) })),
        p.piece.role,
        p.piece.plane,
        p.run,
        gap,
        idx,
      );
    let best = at(maxScale);
    if (!best) {
      let lo = 1;
      let hi = maxScale;
      for (let k = 0; k < 6; k++) {
        const mid = (lo + hi) / 2;
        const t = at(mid);
        if (t) {
          best = t;
          lo = mid;
        } else hi = mid;
      }
    }
    if (!best) return false;
    for (const cell of p.cells) this.coverage[cell] = (this.coverage[cell] ?? 1) - 1;
    for (const cell of best.cells) this.coverage[cell] = (this.coverage[cell] ?? 0) + 1;
    this.placed[idx] = {
      ...p,
      piece: { ...p.piece, footprint: best.ring },
      box: bounds(best.ring),
      cells: best.cells,
    };
    return true;
  }

  /** Grow every piece so far, in random order, each to its own random cap. */
  growAll(): void {
    const order = this.placed.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      const t = order[i] ?? 0;
      order[i] = order[j] ?? 0;
      order[j] = t;
    }
    for (const i of order) this.grow(i, this.growCap(i), this.nearGap());
  }

  /** How far a piece may grow: to the cap on chip length (45 mm at scale 1, or the bed), and a random limit so sizes stay mixed. */
  growCap(idx: number): number {
    const ring = this.placed[idx]?.piece.footprint ?? [];
    const d = diameter(ring);
    if (d <= 0) return 1;
    const cut = this.placed[idx]?.piece.role === 'stray' ? this.strayChip : this.chip;
    return (
      Math.min(GROW_MAX * this.size, Math.min(CHIP_MAX_MM * cut.scale, cut.longest) / d) *
      uniform(this.rng, 0.85, 1)
    );
  }

  /** Near-touching, as in photo 1: 1–2.5 mm apart, or as much wider as the build gap is than 1 mm. */
  nearGap(): number {
    return Math.max(this.gap, this.wide * uniform(this.rng, 1, 2.5));
  }

  /** The build gap over the usual 1 mm, never less: distances the eye compares with it go by this. */
  get wide(): number {
    return Math.max(1, this.gap);
  }

  cov(bin: number, run: number): number {
    return this.coverage[bin * this.runStride + run] ?? 0;
  }

  needsRim(bin: number): boolean {
    const r = this.run(bin, 0);
    return r !== undefined && r.a < socketRadius(this.scene);
  }

  /** Scale of the lengths that shape a chip (jitter, clearances): 1 for chips up to the usual size. */
  unit(chip: ChipSize): number {
    return Math.max(1, chip.scale);
  }

  /**
   * Check every piece against the build rules once more, independently of the
   * placement code (`rules.ts`), and leave out any that break one: a chip that
   * cannot be printed or stands against the glass must not reach a kit. None
   * should, so the caller reports the number returned.
   */
  dropRuleBreakers(): number {
    const bad = new Set<number>();
    this.placed.forEach((p, i) => {
      if (buildRuleViolations(this.scene, this.profile, p.piece, this.ruleOptions).length > 0)
        bad.add(i);
    });
    for (const [a, b] of gapViolations(
      this.placed.map((p) => p.piece),
      this.gap,
    )) {
      if (!bad.has(a) && !bad.has(b)) bad.add(Math.max(a, b));
    }
    if (bad.size > 0) {
      this.keepOnly((i) => !bad.has(i));
      // What only they covered is now out of reach, and must be reported so.
      for (let b = 0; b < this.bins; b++) {
        if (this.needsRim(b) && this.cov(b, 0) === 0) this.infeasible[b * this.runStride] = 1;
      }
    }
    return bad.size;
  }

  /** Report every later run (and first run that starts off the lamp) some bins of which no piece draws. */
  reportDropped(): void {
    for (let k = 0; k < this.runStride; k++) {
      let present = 0;
      let uncovered = 0;
      for (let b = 0; b < this.bins; b++) {
        if (!this.run(b, k) || (k === 0 && this.needsRim(b))) continue;
        present++;
        if (this.cov(b, k) === 0) uncovered++;
      }
      if (uncovered > 0) {
        this.dropped.push({
          run: k + 1,
          bins: present,
          uncoveredBins: uncovered,
          reason: uncovered === present ? 'no chip fits this feature' : 'partly covered',
        });
      }
    }
  }
}
