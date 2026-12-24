/**
 * Scatter mode (spec §5 + amendments): a loose cluster of chips round the lamp
 * that throws the picture as one solid shadow.
 *
 * Only the outermost piece on each ray has to draw — its top on the cone casts
 * exactly to the outline. So the solve is a set cover of the outline's bins by
 * rim chips sitting at r ≈ ρ·b (constant magnification), then a seam pass so
 * neighbouring chips overlap in angle, then chips for later runs (strays), and
 * finally low interior chips that only add to the look.
 */

import {
  CHIP_MAX_MM,
  type ChipSize,
  chipLength,
  chipSize,
  diameter,
  isNearRotationallySymmetric,
  makeChip,
} from './chips';
import { type Heightfield } from './heightfield';
import {
  type Bounds,
  area,
  bounds,
  boundsOverlap,
  centroid,
  clipRayConvex,
  convexHull,
  convexInradius,
  distanceToSegment,
  minWidth,
  pointInRing,
  ringDistance,
  simplify,
  toCounterClockwise,
} from './polygon';
import { binAngle, binOfDirection, runAt } from './profile';
import { type LitRegion, ShadowLedger } from './repair';
import {
  type Field,
  type GridSpec,
  type Mask,
  createMask,
  distanceTransform,
  forEachPixelInRing,
  gridAtResolution,
  mmPerPixel,
  pixelToWorld,
  shrinkDistance,
  worldToPixel,
} from './raster';
import { type Rng, gaussian, uniform } from './random';
import { MAX_HEIGHT_TO_WIDTH, MIN_AREA_MM2, MIN_INRADIUS_MM, type RuleCheckOptions, buildRuleViolations, gapViolations } from './rules';
import {
  DEFAULT_LAMP_HEIGHT_MM,
  MIN_PIECE_HEIGHT_MM,
  SOCKET_KEEP_OUT_MM,
  glassClearHeight,
  keepOutRadius,
} from './scene';
import { REFERENCE_BOARD_MM, coarseScale } from './scale';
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

export interface ScatterResult {
  readonly pieces: Piece[];
  /** Max runs on any ray; the stride of the per-(bin, run) arrays below. */
  readonly runStride: number;
  /** Pieces whose top touches the cone on the bin-centre ray, per (bin, run). */
  readonly coverage: Int32Array;
  /** (bin, run) pairs the rim cover gave up on. */
  readonly infeasible: Uint8Array;
  readonly infeasibleBins: number;
  readonly droppedFeatures: DroppedFeature[];
  /** Stray chips given up because the piece budget was spent on larger parts. */
  readonly straysOverBudget: number;
  /** Pieces the final rule check left out; expected to be 0. */
  readonly ruleDrops: number;
  readonly notes: string[];
  /** The repair pass's simulation of the final pieces, when it ran. */
  readonly shadow?: {
    readonly hf: Heightfield;
    /** The pieces on the field's own grid; `hf` itself unless that is finer. */
    readonly view: Heightfield;
    readonly field: Field;
    readonly mmPerPx: number;
    readonly samples: number;
  };
}

/** Few↔many maps onto the spec's 35–55 band, widened a little either side. */
export function pieceBudget(pieces: number): number {
  const p = Math.min(1, Math.max(0, pieces));
  return Math.round(30 + 30 * p);
}

/** How many pieces a solve may place, and how many of them as strays. */
interface Budget {
  readonly total: number;
  readonly strays: number;
}

/**
 * How many of a budget's pieces may be strays. A picture of many separate
 * parts wants one chip or more for each, without end (a 20 mm checkerboard
 * asked for over 200); past this the rim, which draws the main shape, and the
 * fill would be crowded out.
 */
export function strayBudget(budget: number): number {
  return Math.floor(budget / 2);
}

/**
 * Few↔many also scales the chips: the same cluster filled by more pieces needs
 * smaller ones, so the count can rise all the way to "many" instead of stalling
 * once the cluster is full. 1 at the default dial.
 */
export function chipSizeFactor(pieces: number): number {
  const p = Math.min(1, Math.max(0, pieces));
  return 1.12 - 0.24 * p;
}

/** Bins are counted covered on the footprint shrunk by this much. */
const COVER_INSET_MM = 0.5;
const RIM_CANDIDATES = 16;
const STRAY_CANDIDATES = 36;
const RIM_SHRINKS = [1, 0.8, 0.64, 0.51, 0.41];
const RIM_SWEEP = [0.6, 0.7, 0.8, 0.9, 1.0, 1.1, 1.2, 1.3, 1.45, 1.6];
const SEAM_DEPTHS = [0.7, 1.3, 0.8, 1.2];
/** Sizes from here up are tried at staggered depths before anything smaller. */
const RIM_STAGGER_SHRINK = 0.8;
const STRAY_SHRINKS = [0.8, 0.6, 0.45];
/** A later-run bin is done once this share of it is dark under a point source. */
const STRAY_DARK_GOAL = 0.95;
/** A stray must darken at least this many bins' worth of run to be placed. */
const STRAY_MIN_GAIN = 0.25;
const SETTLE_STEP_MM = 0.4;
const SETTLE_MAX_MM = 8;
const MIN_STRAY_RUN_MM = 4;
/** Pitch of the free-space raster the inner fill packs into. */
const FILL_PITCH_MM = 1;
/** Chip shapes tried per hole; the largest that fits is kept. */
const INNER_TRIES = 12;
/** Largest enlargement of a placed chip at the default dial. */
const GROW_MAX = 1.45;
const CORE_SHARE = 0.3;
/** Independent tries at the stray chips; the best is kept. */
const STRAY_STARTS = 3;
/** Lit patches smaller than this are left to the blur. */
const REPAIR_MIN_MM2 = 15;
/** Patches looked at per solve, and fixes tried per patch. */
const REPAIR_ROUNDS = 40;
const REPAIR_TRIALS = 3;
/** Simulated trials per solve: each costs a few milliseconds. */
const REPAIR_TRIAL_BUDGET = 60;
/**
 * And the pixels those trials may simulate, as a multiple of the whole board's.
 * A usual solve needs under one board; a tall lamp's long shadows or a picture
 * all in pieces make every trial large, and this ends the pass in good time.
 */
const REPAIR_WORK_BOARDS = 3;
/** Random chips drawn per patch before the best few are simulated. */
const REPAIR_CHIPS = 24;
/** A piece this near a patch's rays may be stretched over them. */
const REPAIR_REACH_MM = 12;
/** Stretched or added pieces stop this far inside the run's inner edge. */
const REPAIR_EDGE_MM = 0.6;
/** `fitHull`: tries, and how far added points near a break give way each time. */
const FIT_ITERATIONS = 16;
const FIT_GIVE_RADIUS_MM = 4;
const FIT_GIVE_STEP_MM = 0.4;
/** Spill a fix may add, as a share of the lit area it removes. */
const REPAIR_SPILL_SHARE = 0.25;
/** Chips the repair pass may add on top of the budget. */
const REPAIR_MAX_ADDS = 6;

interface Candidate {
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

/** One piece replaced (index < count) or added (index = count) by the repair pass. */
interface RepairEdit {
  readonly index: number;
  readonly cand: Candidate;
}

interface Placed {
  readonly piece: Piece;
  readonly box: Bounds;
  readonly run: number;
  /** (bin, run) cells this piece is counted on, so a grown piece can be re-counted. */
  readonly cells: readonly number[];
  /** Strays: the picture it darkened when placed, mm², by which they are ranked. */
  readonly worth: number;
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

/** Distance from a point to a ring's boundary (0 inside). */
function ringPointDistance(ring: Ring, p: Vec2): number {
  if (pointInRing(ring, p)) return 0;
  let d = Number.POSITIVE_INFINITY;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    if (a && b) d = Math.min(d, distanceToSegment(p, a, b));
  }
  return d;
}

/**
 * Convex hull of points as an offcut: counter-clockwise, near-collinear
 * vertices merged so a hull along a straight edge stays a few straight sides.
 */
function chipHull(points: readonly Vec2[]): Ring {
  let ring = toCounterClockwise(convexHull(points));
  for (const tol of [0.2, 0.5, 1]) {
    if (ring.length <= 7) break;
    ring = toCounterClockwise(convexHull(simplify(ring, tol)));
  }
  return ring;
}


function planeAt(plane: TopPlane, x: number, y: number): number {
  return plane ? plane.z0 + plane.gx * x + plane.gy * y : Number.POSITIVE_INFINITY;
}

/** The same plane moved with a footprint, so the tilt stays put on the chip. */
function shiftPlane(plane: { z0: number; gx: number; gy: number }, from: Ring, to: Ring): TopPlane {
  const a = from[0];
  const b = to[0];
  if (!a || !b) return plane;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return { z0: plane.z0 - plane.gx * dx - plane.gy * dy, gx: plane.gx, gy: plane.gy };
}

/** Closest pair of points between two disjoint rings (vertex–edge search). */
function closestPair(a: Ring, b: Ring): { d: number; from: Vec2; to: Vec2 } {
  let best = { d: Number.POSITIVE_INFINITY, from: { x: 0, y: 0 }, to: { x: 0, y: 0 } };
  const pass = (p: Ring, q: Ring, flip: boolean): void => {
    for (const v of p) {
      for (let j = 0; j < q.length; j++) {
        const q1 = q[j];
        const q2 = q[(j + 1) % q.length];
        if (!q1 || !q2) continue;
        const dx = q2.x - q1.x;
        const dy = q2.y - q1.y;
        const len2 = dx * dx + dy * dy;
        const t = len2 > 0 ? Math.max(0, Math.min(1, ((v.x - q1.x) * dx + (v.y - q1.y) * dy) / len2)) : 0;
        const w = { x: q1.x + t * dx, y: q1.y + t * dy };
        const d = Math.sqrt((w.x - v.x) ** 2 + (w.y - v.y) ** 2);
        if (d < best.d) best = flip ? { d, from: w, to: v } : { d, from: v, to: w };
      }
    }
  };
  pass(a, b, false);
  pass(b, a, true);
  return best;
}

/** Inclusive pixel bounds. */
interface PixelBox {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** A window of a board grid: same pixels, offset, so a small zone costs only its own size. */
interface SubGrid {
  readonly width: number;
  readonly height: number;
  readonly pitch: number;
  world(px: number, py: number): Vec2;
  /** Fractional pixel coordinates of a world point, as `worldToPixel`. */
  pixel(p: Vec2): Vec2;
}

function subGrid(grid: GridSpec, minX: number, minY: number, maxX: number, maxY: number): SubGrid {
  const a = worldToPixel(grid, { x: minX, y: maxY });
  const b = worldToPixel(grid, { x: maxX, y: minY });
  const x0 = Math.max(0, Math.floor(a.x));
  const y0 = Math.max(0, Math.floor(a.y));
  const x1 = Math.min(grid.width - 1, Math.ceil(b.x));
  const y1 = Math.min(grid.height - 1, Math.ceil(b.y));
  return {
    width: Math.max(1, x1 - x0 + 1),
    height: Math.max(1, y1 - y0 + 1),
    pitch: mmPerPixel(grid),
    world: (px, py) => pixelToWorld(grid, px + x0, py + y0),
    pixel: (p) => {
      const q = worldToPixel(grid, p);
      return { x: q.x - x0, y: q.y - y0 };
    },
  };
}

/** Exported for tests; `solveScatter` is the way in. */
export class ScatterSolver {
  private readonly lz: number;
  private readonly hmin = MIN_PIECE_HEIGHT_MM;
  private readonly hCap: number;
  /** Radius of the keep-out sphere round the glass. */
  private readonly rGlass: number;
  private readonly bins: number;
  private readonly dth: number;
  private readonly cx: number;
  private readonly cy: number;
  /** Picture-relative lengths are multiplied by this; 1 up to a 400 mm board. */
  private readonly coarse: number;
  /** How rim and inner chips are cut: to fill the cluster. */
  private readonly chip: ChipSize;
  /** How strays are cut: they stand out by the outline, so to the picture. */
  private readonly strayChip: ChipSize;
  private readonly maxWidth: number;
  private readonly maxDepth: number;
  private readonly rho: number;
  private readonly gap: number;
  /** Chip size multiplier from the pieces dial: more pieces, smaller chips. */
  private readonly size: number;
  /** Slim lamp-pointing chips placed as a last resort (they read as spokes). */
  sticks = 0;
  /** The cells of each stray dropped to stay within the budget. */
  private readonly overBudget: (readonly number[])[] = [];
  /** Fixes the repair pass kept. */
  repairs = 0;
  /**
   * Where the last `evaluate` that failed on containment or the gap broke
   * the rules (null for other failures), so a fit can give way just there.
   */
  failAt: Vec2 | null = null;
  /** The neighbour it came too near, if that was it; the spot is only worked out when asked for. */
  private failBy: Ring | null = null;
  private readonly ruleOptions: RuleCheckOptions;
  readonly runStride: number;
  /** Per pixel: run index (−1 off target), cone height and radius. */
  private readonly pixRun: Int8Array;
  private readonly pixCone: Float32Array;
  private readonly pixR: Float32Array;
  private readonly pixX: Float32Array;
  private readonly pixY: Float32Array;
  readonly placed: Placed[] = [];
  readonly coverage: Int32Array;
  readonly infeasible: Uint8Array;
  /** First piece to cover each first-run bin; drives the seam pass. */
  private readonly owner: Int32Array;
  readonly notes: string[] = [];
  readonly dropped: DroppedFeature[] = [];

  constructor(
    private readonly scene: Scene,
    private readonly grid: GridSpec,
    target: Mask,
    private readonly profile: PolarProfile,
    options: ScatterOptions,
    private readonly rng: Rng,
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

  private run(bin: number, k: number): { a: number; b: number } | undefined {
    return this.profile.runs[((bin % this.bins) + this.bins) % this.bins]?.[k];
  }

  private binOf(theta: number): number {
    return binOfDirection(this.bins, Math.cos(theta), Math.sin(theta));
  }

  private heightAt(plane: TopPlane, cone: number, r: number, x: number, y: number): number {
    return Math.max(this.hmin, Math.min(cone, planeAt(plane, x, y), glassClearHeight(this.scene, r)));
  }

  /**
   * Accept or reject a footprint. Cheap geometric rules first, then the
   * pixel-exact containment and height rules, then the bins it covers.
   */
  evaluate(ring: Ring, role: PieceRole, plane: TopPlane, run: number, gap = this.gap, skip = -1): Candidate | null {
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
    if (rMin < SOCKET_KEEP_OUT_MM) return null;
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
    if (plane && ring.every((p) => planeAt(plane, p.x, p.y) <= limit)) return true;
    for (const bin of this.binsUnder(ring)) {
      const th = binAngle(this.bins, bin);
      for (const run of this.profile.runs[bin] ?? []) {
        const r = this.ridgeRadius(run.b);
        if (r < run.a || this.lz * (1 - r / run.b) <= limit) continue;
        const p = { x: this.cx + r * Math.cos(th), y: this.cy + r * Math.sin(th) };
        if (planeAt(plane, p.x, p.y) > limit && pointInRing(ring, p)) return false;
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
    for (let k = Math.floor((ref + lo) / this.dth); k <= end; k++) out.push(((k % this.bins) + this.bins) % this.bins);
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
  private coveredCells(ring: Ring, plane: TopPlane, run: number): { bins: number[]; cells: number[] } {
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
          if (Math.min(planeAt(plane, x, y), glassClearHeight(this.scene, t)) >= cone - 1e-9) {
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

  gaveUpStrays(): boolean {
    return this.overBudget.length > 0;
  }

  /** Strays given up for the budget that nothing placed since makes up for. */
  missedForBudget(): number {
    return this.overBudget.filter((cells) => cells.some((c) => this.coverage[c] === 0)).length;
  }

  /**
   * The dial's budget for chips of the usual size, raised by as many as it
   * takes to fill the same places where the printer keeps them smaller.
   */
  budgetFor(pieces: number): Budget {
    const base = pieceBudget(pieces);
    return {
      total: Math.round((base * (this.chip.perChip + this.strayChip.perChip)) / 2),
      strays: Math.floor(strayBudget(base) * this.strayChip.perChip),
    };
  }

  /**
   * Most strays to place. Where the lamp stands in a light spot (the middle
   * of a ring) no ray starts in the picture, so "strays" draw all of it and
   * may use the whole budget.
   */
  strayCap(budget: Budget): number {
    let rim = 0;
    for (let b = 0; b < this.bins; b++) if (this.needsRim(b)) rim++;
    return rim < this.bins / 2 ? budget.total : budget.strays;
  }

  /** Take back every piece `keep` turns down; ids and the cover counts are redone. */
  private keepOnly(keep: (index: number) => boolean): void {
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
   * Check every piece against the build rules once more, independently of the
   * placement code (`rules.ts`), and leave out any that break one: a chip that
   * cannot be printed or stands against the glass must not reach a kit. None
   * should, so the caller reports the number returned.
   */
  dropRuleBreakers(): number {
    const bad = new Set<number>();
    this.placed.forEach((p, i) => {
      if (buildRuleViolations(this.scene, this.profile, p.piece, this.ruleOptions).length > 0) bad.add(i);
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
    this.placed[idx] = { ...p, piece: { ...p.piece, footprint: best.ring }, box: bounds(best.ring), cells: best.cells };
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
  private growCap(idx: number): number {
    const ring = this.placed[idx]?.piece.footprint ?? [];
    const d = diameter(ring);
    if (d <= 0) return 1;
    const cut = this.placed[idx]?.piece.role === 'stray' ? this.strayChip : this.chip;
    return Math.min(GROW_MAX * this.size, Math.min(CHIP_MAX_MM * cut.scale, cut.longest) / d) * uniform(this.rng, 0.85, 1);
  }

  /** Near-touching, as in photo 1: 1–3 mm apart (never under the build gap). */
  private nearGap(): number {
    return Math.max(this.gap, uniform(this.rng, 1, 2.5));
  }

  private cov(bin: number, run: number): number {
    return this.coverage[bin * this.runStride + run] ?? 0;
  }

  /**
   * Candidate rim chips near direction `theta`. `stick` asks for a slim chip
   * pointing roughly at the lamp: the last resort for a sliver of outline
   * squeezed between two placed chips, where nothing wider fits.
   */
  private rimCandidates(theta: number, shrink: number, depth?: number, stick = false): Candidate[] {
    const out: Candidate[] = [];
    const unit = this.unit(this.chip);
    for (let i = 0; i < RIM_CANDIDATES; i++) {
      const t = theta + gaussian(this.rng) * 1.5 * this.dth;
      const r1 = this.run(this.binOf(t), 0);
      if (!r1) continue;
      let rc = this.rho * r1.b * (depth ?? uniform(this.rng, 0.85, 1.15));
      // A picture small round the lamp (amendment 6) would put ρ·b inside the
      // socket: clamp the chip clear of it but short of the outline, as the
      // prototype did. Only then is the extra number drawn, so pictures that
      // pass the gate solve exactly as before.
      const floor = SOCKET_KEEP_OUT_MM + 12 * unit;
      if (rc < floor) rc = Math.min(floor + uniform(this.rng, 0, 6), r1.b - 6);
      const centre = { x: this.cx + rc * Math.cos(t), y: this.cy + rc * Math.sin(t) };
      // Amendment 5: orientation uniform — tangential chips read as a ring of plates.
      const ring = stick
        ? makeChip(
            this.rng,
            centre,
            t + uniform(this.rng, -0.15, 0.15),
            Math.min(uniform(this.rng, 12, 24) * this.chip.scale, this.chip.longest),
            uniform(this.rng, 5, 7) * unit,
            unit,
          )
        : makeChip(
            this.rng,
            centre,
            uniform(this.rng, 0, Math.PI),
            chipLength(this.rng, this.chip, shrink * this.size),
            undefined,
            unit,
          );
      if (this.tooTall(ring)) continue;
      const c = this.evaluate(ring, 'rim', null, 0);
      if (c && !isNearRotationallySymmetric(ring)) out.push(c);
    }
    return out;
  }

  /** Scale of the lengths that shape a chip (jitter, clearances): 1 for chips up to the usual size. */
  private unit(chip: ChipSize): number {
    return Math.max(1, chip.scale);
  }

  /**
   * Whether a cone-topped footprint plainly stands too tall, from its corners
   * alone. Under a high lamp nearly every candidate does, and `evaluate` finds
   * out only after the neighbours and most of the outline.
   */
  private tooTall(ring: Ring): boolean {
    const limit = Math.min(this.hCap, MAX_HEIGHT_TO_WIDTH * minWidth(ring));
    return ring.some((p) => {
      const hit = runAt(this.profile, p.x, p.y);
      return hit !== null && Math.min(this.lz * (1 - hit.r / hit.run.b), glassClearHeight(this.scene, hit.r)) > limit;
    });
  }

  /** Amendment 5 score: new bins, minus a penalty on radially long chips. */
  private score(c: Candidate, wanted: (bin: number) => boolean): { gain: number; score: number } {
    let gain = 0;
    for (const b of c.bins) if (wanted(b)) gain++;
    return { gain, score: gain - 20 * Math.max(0, c.radialRatio - 1.25) };
  }

  private pickBest(cands: readonly Candidate[], wanted: (bin: number) => boolean): Candidate | null {
    let best: Candidate | null = null;
    let bestScore = Number.NEGATIVE_INFINITY;
    for (const c of cands) {
      const s = this.score(c, wanted);
      if (s.gain > 0 && s.score > bestScore) {
        best = c;
        bestScore = s.score;
      }
    }
    return best;
  }

  needsRim(bin: number): boolean {
    const r = this.run(bin, 0);
    return r !== undefined && r.a < SOCKET_KEEP_OUT_MM;
  }

  rimCover(): void {
    const unc: boolean[] = new Array<boolean>(this.bins).fill(false);
    // Each pass either covers at least one new bin or marks one infeasible, so
    // this ends within `bins` passes; the bound is a belt over the braces.
    for (let pass = 0; pass <= 2 * this.bins; pass++) {
      let any = false;
      for (let b = 0; b < this.bins; b++) {
        const u = this.needsRim(b) && this.cov(b, 0) === 0 && this.infeasible[b * this.runStride] === 0;
        unc[b] = u;
        any ||= u;
      }
      if (!any) return;
      const span = widestSpan(unc);
      const theta = (span.start + span.length / 2) * this.dth;
      const wanted = (b: number): boolean => unc[b] === true;
      let best: Candidate | null = null;
      // Full-size chips first, at the nominal depth and then staggered in or
      // out (a sliver between two placed chips is wider in mm further in, and
      // a chip further out clears them); only then smaller ones. Trying the
      // sizes first filled every sliver with a 7–10 mm crumb.
      // Slim lamp-pointing chips only when nothing else fits — several of
      // those read as the spokes of a rosette.
      let stick = false;
      for (const shrink of RIM_SHRINKS) {
        best = this.pickBest(this.rimCandidates(theta, shrink), wanted);
        if (!best && shrink >= RIM_STAGGER_SHRINK) {
          for (const depth of RIM_SWEEP) {
            const c = this.pickBest(this.rimCandidates(theta, shrink, depth), wanted);
            if (c && (!best || this.score(c, wanted).score > this.score(best, wanted).score)) best = c;
          }
        }
        if (best) break;
      }
      if (!best) {
        for (const depth of RIM_SWEEP) {
          for (const shrink of RIM_SHRINKS) {
            if (shrink >= RIM_STAGGER_SHRINK) continue;
            const c = this.pickBest(this.rimCandidates(theta, shrink, depth), wanted);
            if (c && (!best || this.score(c, wanted).score > this.score(best, wanted).score)) best = c;
          }
        }
      }
      if (!best) {
        const smallest = RIM_SHRINKS[RIM_SHRINKS.length - 1] ?? 0.4;
        for (const depth of RIM_SWEEP) {
          const c = this.pickBest(this.rimCandidates(theta, smallest, depth, true), wanted);
          if (c && (!best || this.score(c, wanted).score > this.score(best, wanted).score)) best = c;
        }
        stick = best !== null;
      }
      if (best) {
        this.place(best);
        if (stick) this.sticks++;
      }
      else {
        // None of the ~1000 candidates drawn round this bin covered any
        // uncovered bin; they were drawn densest within a bin either side,
        // so those are given up with it rather than swept again one by one.
        const bin = (span.start + Math.floor(span.length / 2)) % this.bins;
        for (const d of span.length >= 3 ? [-1, 0, 1] : [0]) {
          this.infeasible[((bin + d + this.bins) % this.bins) * this.runStride] = 1;
        }
      }
    }
  }

  /**
   * Raise bins at the seam between two chips to coverage ≥ 2 with a chip a
   * little further in or out, so a small Lz or placement error opens no crack.
   */
  seams(cap: number): void {
    const seam = new Array<boolean>(this.bins).fill(false);
    for (let b = 0; b < this.bins; b++) {
      if (this.cov(b, 0) !== 1) continue;
      for (const nb of [(b + this.bins - 1) % this.bins, (b + 1) % this.bins]) {
        if (this.needsRim(nb) && this.owner[nb] !== this.owner[b]) {
          seam[b] = true;
          seam[nb] = true;
        }
      }
    }
    const tried = new Set<number>();
    for (let b = 0; b < this.bins; b++) {
      if (!seam[b] || this.placed.length >= cap || this.cov(b, 0) >= 2 || tried.has(b)) continue;
      tried.add(b);
      const wanted = (x: number): boolean => seam[x] === true && this.cov(x, 0) < 2;
      // Full-size chips first: small seam chips sprinkled outside the rim
      // read as debris, not as part of the heap.
      seam: for (const shrink of [1, 0.8]) {
        for (const depth of SEAM_DEPTHS) {
          const best = this.pickBest(this.rimCandidates(binAngle(this.bins, b), shrink, depth), wanted);
          if (best) {
            this.place(best);
            break seam;
          }
        }
      }
    }
  }

  /**
   * Stray chips for run `k` near bin `bin`. A stray's shadow runs from its own
   * inner edge out to b_k, so whatever lies between a_k and that edge stays
   * lit — on the bird that was a lit wedge across the wing. So most
   * candidates hug the run's inner edge, 0.2–1 mm outside it: laid along the
   * chord of a_k across the chip's span, or along the ray with the inner end
   * on a_k. One in four is placed as amendment 2 describes, at
   * a_k + U(0.25, 0.6)·min(L, b_k − a_k).
   */
  private strayCandidates(bin: number, k: number, shrink: number, spread: number): Candidate[] {
    const out: Candidate[] = [];
    const unit = this.unit(this.strayChip);
    for (let i = 0; i < STRAY_CANDIDATES; i++) {
      const t = (bin + 0.5 + spread * gaussian(this.rng)) * this.dth;
      const r = this.run(this.binOf(t), k);
      if (!r) continue;
      const len = chipLength(this.rng, this.strayChip, shrink * this.size);
      let ring: Ring;
      const kind = i % 4;
      if (kind === 3) {
        // Along the ray, its inner end on a_k: where the run's inner edge runs
        // nearly radially (it starts beside the main run) a chord-hugging chip
        // cannot fit, but a chip lying along the ray can.
        const chip = makeChip(this.rng, { x: 0, y: 0 }, t + uniform(this.rng, -0.2, 0.2), len, undefined, unit);
        let dMin = Number.POSITIVE_INFINITY;
        for (const v of chip) dMin = Math.min(dMin, v.x * Math.cos(t) + v.y * Math.sin(t));
        // Half of them slide out along the ray: a run that starts beside the
        // main one is a wedge, too narrow for any chip at a_k but not further out.
        const slide = this.rng() < 0.5 ? uniform(this.rng, 0, Math.max(0, r.b - r.a - len)) : 0;
        const rc = r.a + uniform(this.rng, 0.2, 1) * this.coarse + slide - dMin;
        ring = chip.map((v) => ({ x: v.x + this.cx + rc * Math.cos(t), y: v.y + this.cy + rc * Math.sin(t) }));
      } else if (kind !== 2) {
        const half = len / 2 / Math.max(r.a, len);
        const a1 = this.run(this.binOf(t - half), k)?.a ?? r.a;
        const a2 = this.run(this.binOf(t + half), k)?.a ?? r.a;
        const p1 = { x: this.cx + a1 * Math.cos(t - half), y: this.cy + a1 * Math.sin(t - half) };
        const p2 = { x: this.cx + a2 * Math.cos(t + half), y: this.cy + a2 * Math.sin(t + half) };
        const dl = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        if (dl < 1e-9) continue;
        const d = { x: (p2.x - p1.x) / dl, y: (p2.y - p1.y) / dl };
        const mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
        // The chord's normal pointing away from the lamp.
        let n = { x: d.y, y: -d.x };
        if (n.x * (mid.x - this.cx) + n.y * (mid.y - this.cy) < 0) n = { x: -n.x, y: -n.y };
        const chip = makeChip(this.rng, { x: 0, y: 0 }, Math.atan2(d.y, d.x), len, undefined, unit);
        let dMin = Number.POSITIVE_INFINITY;
        for (const v of chip) dMin = Math.min(dMin, v.x * n.x + v.y * n.y);
        const off = uniform(this.rng, 0.2, 1) * this.coarse - dMin;
        ring = chip.map((v) => ({ x: v.x + mid.x + n.x * off, y: v.y + mid.y + n.y * off }));
      } else {
        const rc = r.a + uniform(this.rng, 0.25, 0.6) * Math.min(len, r.b - r.a);
        ring = makeChip(
          this.rng,
          { x: this.cx + rc * Math.cos(t), y: this.cy + rc * Math.sin(t) },
          uniform(this.rng, 0, Math.PI),
          len,
          undefined,
          unit,
        );
      }
      const c = this.evaluate(ring, 'stray', null, k);
      if (c && !isNearRotationallySymmetric(ring)) out.push(c);
    }
    return out;
  }

  /**
   * Share of run k's length on bin `b` that chip `c` darkens under a point
   * source: from where the bin ray enters the chip out to b_k (0 if the ray
   * misses it).
   */
  private darkShare(c: Candidate, b: number, k: number): number {
    const r = this.run(b, k);
    if (!r || r.b <= r.a) return 0;
    const th = binAngle(this.bins, b);
    const seg = clipRayConvex(c.ring, { x: this.cx, y: this.cy }, { x: Math.cos(th), y: Math.sin(th) });
    if (!seg) return 0;
    return Math.min(1, Math.max(0, (r.b - Math.max(r.a, seg.t0)) / (r.b - r.a)));
  }

  /**
   * Slide a stray towards the lamp until it touches the run's inner edge (or
   * a neighbour): the jittered, sawn-off corners of a chip leave its inner
   * side a few millimetres off a_k, and that strip is lit.
   */
  private settle(c: Candidate): Candidate {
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

  /**
   * Amendment 2: a greedy chip cover for every later run, at most `cap`
   * chips. All runs are covered first and the chips that darken least are
   * then dropped, so what is kept is the largest parts and not whichever
   * happened to be nearest the lamp.
   */
  strays(cap: number): void {
    // The search itself is bounded too: past a few times the cap, more
    // candidates only change which small parts lose.
    const enough = 4 * cap;
    for (let k = 0; k < this.runStride; k++) {
      const has = new Array<boolean>(this.bins).fill(false);
      const fails = new Array<boolean>(this.bins).fill(false);
      let present = 0;
      for (let b = 0; b < this.bins; b++) {
        const r = this.run(b, k);
        if (!r || (k === 0 && this.needsRim(b))) continue;
        present++;
        has[b] = r.b - r.a >= MIN_STRAY_RUN_MM * this.coarse;
        // Thinner runs than a chip can stand in are reported, not attempted.
        fails[b] = !has[b];
      }
      if (present === 0) continue;
      // Per bin, the share of the run darkened so far. A bin counts as done
      // only when most of it is dark, so a chip far out along the run does
      // not stop a better one hugging a_k from being placed later.
      const dark = new Float64Array(this.bins);
      const unc = new Array<boolean>(this.bins).fill(false);
      for (let pass = 0; pass <= 2 * this.bins && this.placed.length < enough; pass++) {
        let any = false;
        for (let b = 0; b < this.bins; b++) {
          const u = has[b] === true && (dark[b] ?? 0) < STRAY_DARK_GOAL && fails[b] !== true;
          unc[b] = u;
          any ||= u;
        }
        if (!any) break;
        const span = widestSpan(unc);
        const bin = (span.start + Math.floor(span.length / 2)) % this.bins;
        let best: Candidate | null = null;
        let bestGain = STRAY_MIN_GAIN;
        for (const shrink of STRAY_SHRINKS) {
          for (const c of this.strayCandidates(bin, k, shrink, Math.max(1, span.length / 4))) {
            let gain = 0;
            for (const b of c.bins) if (unc[b] === true) gain += Math.max(0, this.darkShare(c, b, k) - (dark[b] ?? 0));
            if (gain > bestGain) {
              bestGain = gain;
              best = c;
            }
          }
          if (best) break;
        }
        if (best) {
          best = this.settle(best);
          let gained = 0;
          for (const b of best.bins) {
            const share = this.darkShare(best, b, k);
            const was = dark[b] ?? 0;
            if (share <= was) continue;
            const r = this.run(b, k);
            if (r) gained += (share - was) * ((r.b * r.b - r.a * r.a) / 2) * this.dth;
            dark[b] = share;
          }
          this.place(best, gained);
        } else fails[bin] = true;
      }
    }
    this.dropStrays(this.placed.length - cap);
  }

  /**
   * The best of a few independent `strays`, by the picture they darken. One
   * start is a matter of luck: a first chip that lies badly across a thin run
   * leaves strips nothing fits into, and each try costs little.
   */
  bestStrays(cap: number): void {
    let best: { pieces: Placed[]; worth: number; over: (readonly number[])[] } | null = null;
    for (let i = 0; i < STRAY_STARTS; i++) {
      this.keepOnly(() => false);
      this.overBudget.length = 0;
      this.strays(cap);
      if (this.placed.length === 0) return;
      const worth = this.placed.reduce((t, p) => t + p.worth, 0);
      if (!best || worth > best.worth) best = { pieces: [...this.placed], worth, over: [...this.overBudget] };
    }
    if (!best) return;
    this.keepOnly(() => false);
    this.overBudget.splice(0, this.overBudget.length, ...best.over);
    for (const p of best.pieces) {
      this.placed.push(p);
      for (const c of p.cells) this.coverage[c] = (this.coverage[c] ?? 0) + 1;
    }
  }

  /** Give up the `n` strays that darken least. */
  dropStrays(n: number): void {
    if (n <= 0) return;
    const least = this.placed
      .map((p, i) => ({ i, role: p.piece.role, worth: p.worth }))
      .filter((e) => e.role === 'stray')
      .sort((p, q) => p.worth - q.worth || q.i - p.i)
      .slice(0, n);
    const gone = new Set(least.map((e) => e.i));
    for (const i of gone) this.overBudget.push(this.placed[i]?.cells ?? []);
    this.keepOnly((i) => !gone.has(i));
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

  /**
   * Low chips filling the cluster (amendment 7). Photos 1 and 7 are a heap of
   * chunky offcuts, near-touching right up to the bulb; dropping chips at
   * random spots left gaps as wide as the pieces and an empty ring round the
   * lamp. So the fill packs: each new chip goes into the largest hole left in
   * the zone between the socket and ρ·b₁ (a distance transform of the free
   * space on a raster of 1 mm, or a 25th of a chip), is tried at several sizes and turns and the
   * largest that fits is kept, then slid to 1–3 mm from its nearest neighbour.
   * Tops are low planes tilted in random directions, always under the cone.
   */
  inner(budget: number): void {
    const unit = this.unit(this.chip);
    const board = gridAtResolution(this.scene.board, FILL_PITCH_MM * unit);
    // The zone is a small part of the board: work in a window round it, so
    // the distance transform and the scans each pass are over that alone.
    let reach = 0;
    for (let b = 0; b < this.bins; b++) {
      const r1 = this.run(b, 0);
      if (r1 && this.needsRim(b)) reach = Math.max(reach, this.rho * r1.b);
    }
    const fg = subGrid(board, this.cx - reach - 2 * unit, this.cy - reach - 2 * unit, this.cx + reach + 2 * unit, this.cy + reach + 2 * unit);
    const pitch = mmPerPixel(board);
    const free = createMask(fg.width, fg.height);
    for (let py = 0; py < fg.height; py++) {
      for (let px = 0; px < fg.width; px++) {
        const w = fg.world(px, py);
        const r = Math.hypot(w.x - this.cx, w.y - this.cy);
        if (r < SOCKET_KEEP_OUT_MM || r > reach) continue;
        const bin = binOfDirection(this.bins, w.x - this.cx, w.y - this.cy);
        const r1 = this.run(bin, 0);
        if (!r1 || !this.needsRim(bin) || r > this.rho * r1.b) continue;
        free.data[py * fg.width + px] = 1;
      }
    }
    for (const p of this.placed) this.block(free, fg, p.piece.footprint, this.gap);
    const coreCap = Math.floor(CORE_SHARE * budget);
    let core = this.placed.filter((p) => this.isCore(p.piece.footprint)).length;
    const field = distanceTransform(free);
    const dt = field.data;
    // Distances only ever shrink, so a pixel too shallow to be a spot in the
    // smallest hole still worth filling stays out for good.
    const smallest = MIN_INRADIUS_MM * unit;
    const least = 0.85 * ((smallest + this.gap) / pitch + 0.5);
    let live: number[] = [];
    for (let i = 0; i < dt.length; i++) if ((dt[i] ?? 0) >= least) live.push(i);
    for (let guard = 0; guard < 6 * budget + 60 && this.placed.length < budget; guard++) {
      let max = 0;
      live = live.filter((i) => {
        const v = dt[i] ?? 0;
        if (v > max) max = v;
        return v >= least;
      });
      // The hole must hold a chip of inradius ≥ 2 mm (more where chips are
      // large: crumbs between them are only work) plus the gap all round.
      const hole = (max - 0.5) * pitch;
      if (hole < smallest + this.gap) break;
      // Any spot nearly as deep as the deepest, so the fill is not a lattice.
      const spots = live.filter((i) => (dt[i] ?? 0) >= 0.85 * max);
      const spot = spots[Math.floor(this.rng() * spots.length)] ?? 0;
      const radius = ((dt[spot] ?? 0) - 0.5) * pitch;
      const centre = fg.world(spot % fg.width, Math.floor(spot / fg.width));
      let best: Candidate | null = null;
      for (let k = 0; k < INNER_TRIES; k++) {
        // Big first; the hole's width caps the chip's, its length is free so a
        // long chip can lie along an elongated hole.
        const len = chipLength(this.rng, this.chip, this.size * 0.92 ** Math.floor(k / 3));
        const width = Math.min(len / (1.5 + 1.5 * this.rng() ** 2), 2 * (radius - this.gap) - uniform(this.rng, 0, 1.5) * unit);
        if (width < (2 * MIN_INRADIUS_MM + 0.5) * unit) continue;
        const ring = makeChip(this.rng, centre, uniform(this.rng, 0, Math.PI), Math.max(len, width * 1.5), width, unit);
        if (isNearRotationallySymmetric(ring)) continue;
        if (this.isCore(ring) && core >= coreCap) continue;
        const c = this.evaluate(ring, 'inner', this.innerPlane(ring), 0);
        if (c && (!best || area(c.ring) > area(best.ring))) best = c;
      }
      if (!best) {
        // Nothing fits here: close this spot so the next pass looks elsewhere.
        shrinkDistance(field, free, this.blockDisc(free, fg, centre, Math.max(2 * pitch, 0.5 * radius)), max);
        continue;
      }
      const moved = this.nestle(best.ring);
      if (moved !== best.ring) {
        const c = best.plane ? this.evaluate(moved, 'inner', shiftPlane(best.plane, best.ring, moved), 0) : null;
        if (c) best = c;
      }
      if (this.isCore(best.ring)) core++;
      this.place(best);
      const idx = this.placed.length - 1;
      this.grow(idx, this.growCap(idx), this.nearGap());
      shrinkDistance(field, free, this.block(free, fg, this.placed[idx]?.piece.footprint ?? best.ring, this.gap), max);
    }
  }

  /** A low top tilted 4–18° in a random direction, 4–12 mm high at the centroid (at the usual chip size). */
  private innerPlane(ring: Ring): TopPlane {
    const c = centroid(ring);
    // Relief grows with the chips, as far as the lamp's height leaves room for
    // it; a tilt must not outrun it, or the low side of a wide chip is a sheet.
    const unit = this.unit(this.chip);
    const rise = Math.max(1, Math.min(unit, this.lz / DEFAULT_LAMP_HEIGHT_MM));
    const h0 = uniform(this.rng, 4, 12) * rise;
    const tilt = (uniform(this.rng, 4, 18) * Math.PI) / 180;
    const dir = uniform(this.rng, 0, 2 * Math.PI);
    const slope = (Math.tan(tilt) * rise) / unit;
    const gx = slope * Math.cos(dir);
    const gy = slope * Math.sin(dir);
    return { z0: h0 - gx * c.x - gy * c.y, gx, gy };
  }

  /** Mark free-space pixels within `pad` of a footprint as taken; returns the box they lie in. */
  private block(free: Mask, fg: SubGrid, ring: Ring, pad: number): PixelBox {
    const box = bounds(ring);
    const pitch = fg.pitch;
    const p0 = fg.pixel({ x: box.minX - pad - pitch, y: box.maxY + pad + pitch });
    const p1 = fg.pixel({ x: box.maxX + pad + pitch, y: box.minY - pad - pitch });
    const reach = pad + pitch / 2;
    const x0 = Math.max(0, Math.floor(p0.x));
    const y0 = Math.max(0, Math.floor(p0.y));
    const x1 = Math.min(fg.width - 1, Math.ceil(p1.x));
    const y1 = Math.min(fg.height - 1, Math.ceil(p1.y));
    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        const i = py * fg.width + px;
        if (free.data[i] !== 1) continue;
        const w = fg.world(px, py);
        if (pointInRing(ring, w)) {
          free.data[i] = 0;
          continue;
        }
        for (let k = 0; k < ring.length; k++) {
          const a = ring[k];
          const b = ring[(k + 1) % ring.length];
          if (a && b && distanceToSegment(w, a, b) < reach) {
            free.data[i] = 0;
            break;
          }
        }
      }
    }
    return { x0, y0, x1, y1 };
  }

  private blockDisc(free: Mask, fg: SubGrid, c: Vec2, radius: number): PixelBox {
    const n = Math.ceil(radius / fg.pitch) + 1;
    const p = fg.pixel(c);
    for (let dy = -n; dy <= n; dy++) {
      for (let dx = -n; dx <= n; dx++) {
        const x = Math.floor(p.x) + dx;
        const y = Math.floor(p.y) + dy;
        if (x < 0 || y < 0 || x >= fg.width || y >= fg.height) continue;
        const w = fg.world(x, y);
        if (Math.hypot(w.x - c.x, w.y - c.y) <= radius) free.data[y * fg.width + x] = 0;
      }
    }
    const x = Math.floor(p.x);
    const y = Math.floor(p.y);
    return { x0: x - n, y0: y - n, x1: x + n, y1: y + n };
  }

  /** Inside half the cluster radius on its own ray — the "core" of spec §5.2. */
  private isCore(ring: Ring): boolean {
    let x = 0;
    let y = 0;
    for (const p of ring) {
      x += p.x / ring.length;
      y += p.y / ring.length;
    }
    const hit = this.run(binOfDirection(this.bins, x - this.cx, y - this.cy), 0);
    if (!hit) return false;
    return Math.hypot(x - this.cx, y - this.cy) < 0.5 * this.rho * hit.b;
  }

  /**
   * Repair pass on the simulated soft shadow. The cover above is planned per
   * bin under a point source; this looks at the real thing. Each lit patch
   * of the user's picture beyond the cluster, largest first, is projected
   * back towards the lamp: a blocker must stand somewhere on the rays
   * between the patch's run's inner edge a_k and the patch itself. Fixes are
   * tried in order — stretch a cone-topped piece already beside those rays
   * over them, put a cone top on a low piece standing on them, or add a
   * chip there spanning the patch — and one is kept only if re-simulating
   * shows the lit picture down and the spill not up by more than a share of
   * the gain. A patch nothing fixes is left alone.
   */
  repair(opts: RepairOptions, maxAdds: number): ShadowLedger {
    const ledger = new ShadowLedger(
      this.scene,
      this.profile,
      opts.target,
      this.rho,
      this.placed.map((p) => p.piece),
      opts.mmPerPx,
      opts.samples,
      opts.solidMmPerPx,
    );
    const pitch = ledger.grid.board.width / ledger.grid.width;
    const minArea = Math.max(REPAIR_MIN_MM2 * this.coarse ** 2, 4 * pitch * pitch);
    const tried = new Uint8Array(ledger.grid.width * ledger.grid.height);
    let adds = 0;
    let budget = REPAIR_TRIAL_BUDGET;
    const maxWork = REPAIR_WORK_BOARDS * tried.length;
    for (let round = 0; round < REPAIR_ROUNDS && budget > 0 && ledger.workPx < maxWork; round++) {
      const region = ledger.regions(minArea).find((r) => {
        let t = 0;
        for (const i of r.pixels) t += tried[i] ?? 0;
        return t < r.pixels.length / 2;
      });
      if (!region) break;
      let fixed = false;
      let trials = 0;
      for (const batch of this.repairEdits(region, ledger, adds < maxAdds)) {
        if (trials++ >= REPAIR_TRIALS || budget-- <= 0) break;
        const t = ledger.trial(
          batch.map((edit) => {
            const previous = this.placed[edit.index]?.piece.footprint;
            const piece: Piece = {
              id: edit.index,
              footprint: edit.cand.ring,
              role: edit.cand.role,
              plane: edit.cand.plane,
              minHeightMm: this.hmin,
            };
            return { index: edit.index, piece, ...(previous ? { previous } : {}) };
          }),
        );
        const gain = -t.dLitMm2;
        if (gain < minArea / 4 || t.dSpillMm2 > REPAIR_SPILL_SHARE * gain + pitch * pitch) continue;
        t.commit();
        for (const edit of batch) {
          if (edit.index < this.placed.length) this.replace(edit.index, edit.cand);
          else {
            this.place(edit.cand);
            adds++;
          }
          this.repairs++;
        }
        fixed = true;
        break;
      }
      if (!fixed) for (const i of region.pixels) tried[i] = 1;
    }
    return ledger;
  }

  /**
   * Whether a footprint may cover `q` as part of run `k`, by the same test
   * `evaluate` applies to every pixel inside a footprint.
   */
  private inRunPixel(q: Vec2, k: number): boolean {
    const p = worldToPixel(this.grid, q);
    const x = Math.floor(p.x);
    const y = Math.floor(p.y);
    if (x < 0 || y < 0 || x >= this.grid.width || y >= this.grid.height) return false;
    const i = y * this.grid.width + x;
    return this.pixRun[i] === k && (this.pixCone[i] ?? 0) >= this.hmin + 0.3;
  }

  /**
   * The convex hull of `base` and `pts` as a valid piece, if there is one
   * close to it. The bins step a near-radial edge into a staircase a convex
   * side cannot follow, and the hull may come too near a neighbour; so
   * wherever `evaluate` finds it breaking a rule, the added points near
   * there are drawn back towards the base a little, and it tries again.
   */
  private fitHull(
    base: Ring,
    pts: readonly Vec2[],
    role: PieceRole,
    plane: TopPlane,
    run: number,
    skip: number,
  ): Candidate | null {
    if (pts.length === 0) return null;
    const c = base.length > 0 ? centroid(base) : centroid(convexHull(pts));
    const moved = pts.map((q) => ({ x: q.x, y: q.y }));
    for (let iter = 0; iter < FIT_ITERATIONS; iter++) {
      const ring = chipHull([...base, ...moved]);
      if (ring.length < 3) return null;
      const cand = this.evaluate(ring, role, plane, run, this.gap, skip);
      if (cand) return cand;
      const at = this.failBy ? closestPair(ring, this.failBy).from : this.failAt;
      if (!at) return null;
      // The added points that make the hull's side there: the ends of the
      // side nearest the break, if they are added ones; else those near it.
      let side = 0;
      let dSide = Number.POSITIVE_INFINITY;
      for (let j = 0; j < ring.length; j++) {
        const a = ring[j];
        const b = ring[(j + 1) % ring.length];
        if (!a || !b) continue;
        const d = distanceToSegment(at, a, b);
        if (d < dSide) {
          dSide = d;
          side = j;
        }
      }
      const ends = [ring[side], ring[(side + 1) % ring.length]];
      let give = moved.filter((q) => ends.some((e) => e?.x === q.x && e.y === q.y));
      if (give.length === 0) {
        let dNear = Number.POSITIVE_INFINITY;
        for (const q of moved) dNear = Math.min(dNear, Math.hypot(q.x - at.x, q.y - at.y));
        const reach = Math.max(FIT_GIVE_RADIUS_MM * this.coarse, dNear + 2 * this.coarse);
        give = moved.filter((q) => Math.hypot(q.x - at.x, q.y - at.y) <= reach);
      }
      for (const q of give) {
        const len = Math.hypot(c.x - q.x, c.y - q.y);
        if (len < 1e-9) continue;
        const t = Math.min(1, (FIT_GIVE_STEP_MM * this.coarse) / len);
        q.x += (c.x - q.x) * t;
        q.y += (c.y - q.y) * t;
      }
    }
    return null;
  }

  /** Swap placed piece `idx` for candidate `c`, re-counting the cells it draws. */
  private replace(idx: number, c: Candidate): void {
    const p = this.placed[idx];
    if (!p) return;
    for (const cell of p.cells) this.coverage[cell] = (this.coverage[cell] ?? 1) - 1;
    for (const cell of c.cells) this.coverage[cell] = (this.coverage[cell] ?? 0) + 1;
    this.placed[idx] = { ...p, piece: { ...p.piece, footprint: c.ring, plane: c.plane }, box: bounds(c.ring), cells: c.cells };
  }

  /** Repair candidates for one lit patch, most conservative first (see `repair`). */
  private *repairEdits(
    region: LitRegion,
    ledger: ShadowLedger,
    mayAdd: boolean,
  ): Generator<RepairEdit[]> {
    const pitch = ledger.grid.board.width / ledger.grid.width;
    // The patch's pixels on their own rays, and the run each lies in.
    interface Px {
      readonly r: number;
      readonly ux: number;
      readonly uy: number;
      readonly k: number;
      readonly a: number;
    }
    const pix: Px[] = [];
    const votes = new Map<number, number>();
    for (const i of region.pixels) {
      const w = ledger.at(i);
      const dx = w.x - this.cx;
      const dy = w.y - this.cy;
      const r = Math.hypot(dx, dy);
      if (r < 1e-6) continue;
      const runs = this.profile.runs[binOfDirection(this.bins, dx, dy)] ?? [];
      // The raw picture and the filtered profile differ by up to a pixel or so.
      const k = runs.findIndex((q) => r >= q.a - pitch && r <= q.b + pitch);
      const run = runs[k];
      if (!run) continue;
      pix.push({ r, ux: dx / r, uy: dy / r, k, a: run.a });
      votes.set(k, (votes.get(k) ?? 0) + 1);
    }
    let k = -1;
    for (const [run, n] of votes) if (k < 0 || n > (votes.get(k) ?? 0)) k = run;
    const own = pix.filter((p) => p.k === k);
    if (k < 0 || own.length === 0) return;

    // Where a blocker must stand: on the rays from a_k (or, on the first
    // run, from inside the cluster) out to each lit pixel.
    const front: Vec2[] = [];
    const seen = new Set<number>();
    const half = pitch / 2;
    for (const p of own) {
      const start = k === 0 ? Math.max(SOCKET_KEEP_OUT_MM + 1, 0.6 * compactness(this.rho) * p.r) : p.a + 0.2 * this.coarse;
      for (let t = p.r; t >= start; t -= half) {
        const x = this.cx + t * p.ux;
        const y = this.cy + t * p.uy;
        const key = Math.round(x / half) * 100003 + Math.round(y / half);
        if (seen.has(key)) continue;
        seen.add(key);
        const hit = runAt(this.profile, x, y);
        if (hit?.index !== k || this.lz * (1 - hit.r / hit.run.b) < this.hmin + 0.3) continue;
        front.push({ x, y });
      }
    }
    if (front.length === 0) return;
    // Pieces each front point is too close to; a point is usable by piece i
    // if no other piece is that close.
    const clear = this.gap + 0.15;
    const near: number[][] = front.map((q) => {
      const out: number[] = [];
      this.placed.forEach((pl, i) => {
        const b = pl.box;
        if (q.x < b.minX - clear || q.x > b.maxX + clear || q.y < b.minY - clear || q.y > b.maxY + clear) return;
        if (pointInRing(pl.piece.footprint, q) || ringPointDistance(pl.piece.footprint, q) < clear) out.push(i);
      });
      return out;
    });
    const usable = (skip: number): Vec2[] =>
      front.filter((_, j) => (near[j] ?? []).every((i) => i === skip));

    // 1. Stretch a cone-topped piece of this run over the patch. A lit
    // patch in a run is mostly the strip between a_k and the pieces that
    // should hug it: light enters at a_k and runs along that strip, however
    // the edge lies to the rays. So each nearby piece takes the part of the
    // patch nearer to it than to any other piece (pixel corners that are
    // still in its run and clear of the rest), and failing that its own rays
    // pulled back to a_k.
    const okFor = (q: Vec2, skip: number): boolean => {
      if (!this.inRunPixel(q, k)) return false;
      for (let i = 0; i < this.placed.length; i++) {
        const pl = this.placed[i];
        if (!pl || i === skip) continue;
        const b = pl.box;
        if (q.x < b.minX - clear || q.x > b.maxX + clear || q.y < b.minY - clear || q.y > b.maxY + clear) continue;
        if (pointInRing(pl.piece.footprint, q) || ringPointDistance(pl.piece.footprint, q) < clear) return false;
      }
      return true;
    };
    /** Patch pixels a ring stands in front of (or on), so a trial can be skipped. */
    const served = (ring: Ring): number => {
      let n = 0;
      for (const p of own) {
        const seg = clipRayConvex(ring, { x: this.cx, y: this.cy }, { x: p.ux, y: p.uy });
        if (seg && seg.t0 <= p.r + half) n++;
      }
      return n;
    };
    const minServed = Math.max(3, 0.05 * own.length);
    const fb = bounds(front);
    const reach = REPAIR_REACH_MM * this.coarse;
    const cand = this.placed
      .map((pl, i) => ({ pl, i }))
      .filter(({ pl }) => pl.piece.plane === null && pl.run === k && boundsOverlap(pl.box, fb, reach));
    // Each patch pixel's nearest candidate piece.
    const owner = own.map((p) => {
      const q = { x: this.cx + p.r * p.ux, y: this.cy + p.r * p.uy };
      let best = -1;
      let bd = reach;
      for (const { pl, i } of cand) {
        const d = ringPointDistance(pl.piece.footprint, q);
        if (d < bd) {
          bd = d;
          best = i;
        }
      }
      return { q, best, bd };
    });
    const tally = new Map<number, number>();
    for (const o of owner) if (o.best >= 0) tally.set(o.best, (tally.get(o.best) ?? 0) + 1);
    const ranked = [...tally].sort((p, q) => q[1] - p[1]).slice(0, 3);
    const fitPiece = (i: number): RepairEdit | null => {
      const pl = this.placed[i];
      if (!pl) return null;
      const ring = pl.piece.footprint;
      const corners = (q: Vec2): Vec2[] => [
        { x: q.x - half, y: q.y - half },
        { x: q.x + half, y: q.y - half },
        { x: q.x + half, y: q.y + half },
        { x: q.x - half, y: q.y + half },
      ];
      const mine = owner.filter((o) => o.best === i);
      const pull: Vec2[] = [];
      const inset = REPAIR_EDGE_MM * this.coarse;
      for (const p of own) {
        const seg = clipRayConvex(ring, { x: this.cx, y: this.cy }, { x: p.ux, y: p.uy });
        if (!seg || seg.t0 <= p.r - half) continue;
        // March out from a_k to where the run really starts on this ray.
        for (let t = p.a + 0.1 * this.coarse; t < seg.t0; t += 0.25 * this.coarse) {
          const q = { x: this.cx + t * p.ux, y: this.cy + t * p.uy };
          const q2 = { x: this.cx + (t + inset) * p.ux, y: this.cy + (t + inset) * p.uy };
          if (this.inRunPixel(q, k)) {
            pull.push(q2);
            break;
          }
        }
      }
      // Nearest first, so a prefix is the part of the patch beside the piece.
      const byDistance = (pts: Vec2[]): Vec2[] =>
        pts
          .filter((q) => okFor(q, i))
          .map((q) => ({ q, d: ringPointDistance(ring, q) }))
          .sort((p, q) => p.d - q.d)
          .map((e) => e.q);
      for (const set of [byDistance(mine.flatMap((o) => corners(o.q))), byDistance(pull)]) {
        if (set.length === 0) continue;
        // The whole set may not fit — a curved edge, a neighbour — so,
        // failing that, the part of it nearest the piece.
        let best: Candidate | null = null;
        for (const share of [1, 0.5, 0.25]) {
          best = this.fitHull(ring, set.slice(0, Math.ceil(share * set.length)), pl.piece.role, pl.piece.plane, pl.run, i);
          if (best) break;
        }
        if (best && served(best.ring) - served(ring) >= minServed) return { index: i, cand: best };
      }
      return null;
    };
    // Every nearby piece takes its share at once, each fitted with the ones
    // before it already stretched (so they keep the gap between them); then,
    // should that fail as a whole, each alone.
    const fits: RepairEdit[] = [];
    const saved: [number, Placed][] = [];
    for (const [i] of ranked) {
      const f = fitPiece(i);
      const pl = this.placed[i];
      if (!f || !pl) continue;
      fits.push(f);
      saved.push([i, pl]);
      this.placed[i] = { ...pl, piece: { ...pl.piece, footprint: f.cand.ring }, box: bounds(f.cand.ring) };
    }
    for (const [i, pl] of saved) this.placed[i] = pl;
    if (fits.length > 1) yield fits;
    for (const f of fits) yield [f];
    // 2. A cone top on a low piece standing on the rays.
    if (k === 0) {
      for (let i = 0; i < this.placed.length; i++) {
        const pl = this.placed[i];
        if (!pl) continue;
        if (pl.piece.plane === null || !front.some((q) => pointInRing(pl.piece.footprint, q))) continue;
        const c = this.evaluate(pl.piece.footprint, pl.piece.role, null, 0, this.gap, i);
        if (c && served(c.ring) >= minServed) yield [{ index: i, cand: c }];
      }
    }
    if (!mayAdd) return;
    // 3. A new chip on the rays, as wide as the patch's angular span.
    const role: PieceRole = k === 0 ? 'rim' : 'stray';
    const cut = k === 0 ? this.chip : this.strayChip;
    const free = usable(-1);
    if (free.length === 0) return;
    const cands: { c: Candidate; n: number }[] = [];
    const hull = this.fitHull([], free, role, null, k, -1);
    if (hull) cands.push({ c: hull, n: served(hull.ring) });
    const mid = Math.atan2(
      own.reduce((t, p) => t + p.uy, 0),
      own.reduce((t, p) => t + p.ux, 0),
    );
    let lo = 0;
    let hi = 0;
    let rSum = 0;
    for (const p of own) {
      let d = Math.atan2(p.uy, p.ux) - mid;
      if (d > Math.PI) d -= 2 * Math.PI;
      if (d < -Math.PI) d += 2 * Math.PI;
      lo = Math.min(lo, d);
      hi = Math.max(hi, d);
      rSum += p.r;
    }
    const span = (hi - lo) * (rSum / own.length);
    for (let j = 0; j < REPAIR_CHIPS; j++) {
      const at = free[Math.floor(this.rng() * free.length)];
      if (!at) continue;
      const th = Math.atan2(at.y - this.cy, at.x - this.cx);
      const angle = j % 2 === 0 ? th + Math.PI / 2 + uniform(this.rng, -0.3, 0.3) : uniform(this.rng, 0, Math.PI);
      const len =
        Math.min(Math.min(CHIP_MAX_MM * cut.scale, cut.longest), Math.max(10 * cut.scale, span + 4 * this.coarse)) *
        uniform(this.rng, 0.8, 1.15);
      const ring = makeChip(this.rng, at, angle, len, undefined, this.unit(cut));
      const c = this.evaluate(ring, role, null, k);
      if (c && !isNearRotationallySymmetric(ring)) cands.push({ c, n: served(c.ring) });
    }
    cands.sort((p, q) => q.n - p.n);
    for (const { c, n } of cands.slice(0, 3)) {
      if (n < 0.25 * own.length) break;
      yield [{ index: this.placed.length, cand: this.settle(c) }];
    }
  }

  /** Slide a chip towards its nearest placed neighbour until 1–3 mm apart. */
  private nestle(ring: Ring): Ring {
    let nearest: { d: number; from: Vec2; to: Vec2 } | null = null;
    for (const p of this.placed) {
      const c = closestPair(ring, p.piece.footprint);
      if (!nearest || c.d < nearest.d) nearest = c;
    }
    if (!nearest || nearest.d <= 3 || nearest.d > 60 * this.unit(this.chip)) return ring;
    const want = uniform(this.rng, Math.max(this.gap, 1), 3);
    const move = nearest.d - want;
    const ux = (nearest.to.x - nearest.from.x) / nearest.d;
    const uy = (nearest.to.y - nearest.from.y) / nearest.d;
    return ring.map((p) => ({ x: p.x + ux * move, y: p.y + uy * move }));
  }
}

/**
 * Solve scatter mode. `grid`/`target` are the solver raster and the filtered
 * target the profile was built from.
 */
export function solveScatter(
  scene: Scene,
  grid: GridSpec,
  target: Mask,
  profile: PolarProfile,
  options: ScatterOptions,
  rng: Rng,
): ScatterResult {
  const s = new ScatterSolver(scene, grid, target, profile, options, rng);
  const allowed = s.budgetFor(options.pieces);
  const budget = allowed.total;
  // Strays first: a later run is a thin band the stray chips must hug, and
  // where it starts next to the main run (the bird's wing) the rim chips of
  // that run, placed first, took the only room there was. The rim cover is
  // the more flexible of the two — it can stagger in depth round a stray.
  s.bestStrays(s.strayCap(allowed));
  const before = s.placed.length;
  s.rimCover();
  const rim = s.placed.length - before;
  // The rim takes what it needs: without it there is no main shape.
  s.dropStrays(s.placed.length - budget);
  // Nor may its seams push it over a budget separate parts were given up for.
  s.seams(s.gaveUpStrays() ? budget : Math.max(budget, Math.round(rim * 1.25) + before));
  // Chunkier rim and stray chips, near-touching their neighbours, before the
  // fill packs the holes that are left.
  s.growAll();
  s.inner(budget);
  // Once the holes are spent, a last round of growth closes what is left to
  // the 1–3 mm near-touching gaps of photo 1.
  s.growAll();
  // A picture that already spent the budget gets no chips on top of it.
  const maxAdds = s.gaveUpStrays() ? budget - s.placed.length : Math.round((REPAIR_MAX_ADDS * budget) / pieceBudget(options.pieces));
  const ledger = options.repair ? s.repair(options.repair, maxAdds) : null;
  const ruleDrops = s.dropRuleBreakers();
  if (ruleDrops > 0) s.notes.push(`${String(ruleDrops)} chips broke a build rule and were left out`);
  s.reportDropped();
  const straysOverBudget = s.missedForBudget();
  if (straysOverBudget > 0) {
    s.notes.push(`${String(straysOverBudget)} chips for the smallest separate parts were left out to stay within ${String(budget)} pieces`);
  }
  let infeasibleBins = 0;
  for (const v of s.infeasible) infeasibleBins += v;
  if (infeasibleBins > 0) s.notes.push(`${String(infeasibleBins)} outline bins could not be covered`);
  if (s.repairs > 0) s.notes.push(`repair pass: ${String(s.repairs)} fixes where the simulated shadow left the picture lit`);
  if (s.sticks > 0) {
    s.notes.push(`${String(s.sticks)} slim chips pointing at the lamp close gaps nothing else fitted`);
  }
  return {
    pieces: s.placed.map((p) => p.piece),
    runStride: s.runStride,
    coverage: s.coverage,
    infeasible: s.infeasible,
    infeasibleBins,
    droppedFeatures: s.dropped,
    straysOverBudget,
    ruleDrops,
    notes: s.notes,
    // The ledger's shadow is of the pieces before the check.
    ...(ledger && options.repair && ruleDrops === 0
      ? { shadow: { hf: ledger.hf, view: ledger.view, field: ledger.field, mmPerPx: options.repair.mmPerPx, samples: options.repair.samples } }
      : {}),
  };
}
