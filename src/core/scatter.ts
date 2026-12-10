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

import { boardScale, chipLength, isNearRotationallySymmetric, makeChip } from './chips';
import {
  type Bounds,
  area,
  bounds,
  boundsOverlap,
  clipRayConvex,
  convexInradius,
  distanceToSegment,
  minWidth,
  pointInRing,
  ringDistance,
} from './polygon';
import { binAngle, binOfDirection, runAt } from './profile';
import { type GridSpec, type Mask, forEachPixelInRing, pixelToWorld } from './raster';
import { type Rng, gaussian, uniform } from './random';
import { MAX_HEIGHT_TO_WIDTH, MIN_AREA_MM2, MIN_INRADIUS_MM } from './rules';
import {
  MIN_PIECE_HEIGHT_MM,
  SOCKET_KEEP_OUT_MM,
  glassClearHeight,
  maxSolidHeight,
} from './scene';
import {
  type DroppedFeature,
  type Piece,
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
  readonly notes: string[];
}

/** Few↔many maps onto the spec's 35–55 band, widened a little either side. */
export function pieceBudget(pieces: number): number {
  const p = Math.min(1, Math.max(0, pieces));
  return Math.round(30 + 30 * p);
}

/** Bins are counted covered on the footprint shrunk by this much. */
const COVER_INSET_MM = 0.5;
const RIM_CANDIDATES = 16;
const STRAY_CANDIDATES = 24;
const RIM_SHRINKS = [1, 0.8, 0.64, 0.51, 0.41];
const RIM_SWEEP = [0.6, 0.7, 0.8, 0.9, 1.0, 1.1, 1.2, 1.3, 1.45, 1.6];
const SEAM_DEPTHS = [0.7, 1.3, 0.8, 1.2];
const STRAY_SHRINKS = [0.8, 0.6, 0.45];
const MIN_STRAY_RUN_MM = 4;
const INNER_ATTEMPTS = 2000;
const CORE_SHARE = 0.3;

interface Candidate {
  readonly ring: Ring;
  readonly role: PieceRole;
  readonly plane: TopPlane;
  readonly run: number;
  /** Bins whose centre ray meets the inset footprint at a point on the cone. */
  readonly bins: readonly number[];
  /** Outer/inner radius ratio of the footprint about the axis. */
  readonly radialRatio: number;
}

interface Placed {
  readonly piece: Piece;
  readonly box: Bounds;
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

function planeAt(plane: TopPlane, x: number, y: number): number {
  return plane ? plane.z0 + plane.gx * x + plane.gy * y : Number.POSITIVE_INFINITY;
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

class ScatterSolver {
  private readonly lz: number;
  private readonly hmin = MIN_PIECE_HEIGHT_MM;
  private readonly hCap: number;
  private readonly bins: number;
  private readonly dth: number;
  private readonly cx: number;
  private readonly cy: number;
  private readonly scale: number;
  private readonly rho: number;
  private readonly gap: number;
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
    this.hCap = maxSolidHeight(scene);
    this.bins = profile.bins;
    this.dth = (2 * Math.PI) / this.bins;
    this.cx = profile.center.x;
    this.cy = profile.center.y;
    this.scale = boardScale(scene);
    this.rho = options.clusterSize;
    this.gap = options.gapMm;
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
  evaluate(ring: Ring, role: PieceRole, plane: TopPlane, run: number): Candidate | null {
    if (ring.length < 3) return null;
    const box = bounds(ring);
    const hw = this.scene.board.width / 2;
    const hh = this.scene.board.height / 2;
    if (box.minX < -hw || box.maxX > hw || box.minY < -hh || box.maxY > hh) return null;
    if (area(ring) < MIN_AREA_MM2) return null;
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
    for (const p of this.placed) {
      if (!boundsOverlap(box, p.box, this.gap)) continue;
      if (ringDistance(ring, p.piece.footprint) < this.gap) return null;
    }

    let hMax = 0;
    const lz = this.lz;
    const okPixels = forEachPixelInRing(this.grid, ring, (i) => {
      if (this.pixRun[i] !== run) return false;
      const cone = this.pixCone[i] ?? 0;
      if (cone < this.hmin) return false;
      const h = this.heightAt(plane, cone, this.pixR[i] ?? 0, this.pixX[i] ?? 0, this.pixY[i] ?? 0);
      if (h > hMax) hMax = h;
      return true;
    });
    if (!okPixels) return null;
    // The boundary is where pixels are least exact and where the cone peaks.
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      if (!a || !b) continue;
      const steps = Math.max(1, Math.ceil(2 * Math.hypot(b.x - a.x, b.y - a.y)));
      for (let s = 0; s < steps; s++) {
        const x = a.x + ((b.x - a.x) * s) / steps;
        const y = a.y + ((b.y - a.y) * s) / steps;
        const hit = runAt(this.profile, x, y);
        if (hit?.index !== run) return null;
        const cone = lz * (1 - hit.r / hit.run.b);
        if (cone < this.hmin) return null;
        hMax = Math.max(hMax, this.heightAt(plane, cone, hit.r, x, y));
      }
    }
    if (hMax > this.hCap) return null;
    const w = minWidth(ring);
    if (hMax > MAX_HEIGHT_TO_WIDTH * w) return null;
    if (convexInradius(ring) < MIN_INRADIUS_MM) return null;

    return {
      ring,
      role,
      plane,
      run,
      bins: this.coveredBins(ring, plane, run),
      radialRatio: rMax / Math.max(rMin, 1e-6),
    };
  }

  /** Bins whose centre ray meets the inset footprint somewhere on the cone. */
  private coveredBins(ring: Ring, plane: TopPlane, run: number): number[] {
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
    const startBin = Math.floor((ref + lo) / this.dth);
    const endBin = Math.floor((ref + hi) / this.dth);
    for (let k = startBin; k <= endBin; k++) {
      const bin = ((k % this.bins) + this.bins) % this.bins;
      const th = binAngle(this.bins, bin);
      const ux = Math.cos(th);
      const uy = Math.sin(th);
      const seg = clipRayConvex(ring, { x: this.cx, y: this.cy }, { x: ux, y: uy }, COVER_INSET_MM);
      if (!seg) continue;
      const r = this.run(bin, run);
      if (!r) continue;
      // Along one ray the cone and the plane are both linear in r, and the glass
      // limit only loosens outward, so testing the ends and middle is exact
      // enough to find any stretch where the top sits on the cone.
      for (const t of [seg.t1, (seg.t0 + seg.t1) / 2, seg.t0]) {
        if (t < r.a || t > r.b) continue;
        const cone = this.lz * (1 - t / r.b);
        if (cone < this.hmin) continue;
        const x = this.cx + t * ux;
        const y = this.cy + t * uy;
        if (Math.min(planeAt(plane, x, y), glassClearHeight(this.scene, t)) >= cone - 1e-9) {
          out.push(bin);
          break;
        }
      }
    }
    return out;
  }

  place(c: Candidate): Piece {
    const piece: Piece = {
      id: this.placed.length,
      footprint: c.ring,
      role: c.role,
      plane: c.plane,
      minHeightMm: this.hmin,
    };
    this.placed.push({ piece, box: bounds(c.ring) });
    for (const b of c.bins) {
      this.coverage[b * this.runStride + c.run] = (this.coverage[b * this.runStride + c.run] ?? 0) + 1;
      if (c.run === 0 && this.owner[b] === -1) this.owner[b] = piece.id;
    }
    return piece;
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
    for (let i = 0; i < RIM_CANDIDATES; i++) {
      const t = theta + gaussian(this.rng) * 1.5 * this.dth;
      const r1 = this.run(this.binOf(t), 0);
      if (!r1) continue;
      let rc = this.rho * r1.b * (depth ?? uniform(this.rng, 0.85, 1.15));
      // A picture small round the lamp (amendment 6) would put ρ·b inside the
      // socket: clamp the chip clear of it but short of the outline, as the
      // prototype did. Only then is the extra number drawn, so pictures that
      // pass the gate solve exactly as before.
      const floor = SOCKET_KEEP_OUT_MM + 12;
      if (rc < floor) rc = Math.min(floor + uniform(this.rng, 0, 6), r1.b - 6);
      const centre = { x: this.cx + rc * Math.cos(t), y: this.cy + rc * Math.sin(t) };
      // Amendment 5: orientation uniform — tangential chips read as a ring of plates.
      const ring = stick
        ? makeChip(
            this.rng,
            centre,
            t + uniform(this.rng, -0.15, 0.15),
            uniform(this.rng, 12, 24) * this.scale,
            uniform(this.rng, 5, 7),
          )
        : makeChip(this.rng, centre, uniform(this.rng, 0, Math.PI), chipLength(this.rng, this.scale, shrink));
      if (isNearRotationallySymmetric(ring)) continue;
      const c = this.evaluate(ring, 'rim', null, 0);
      if (c) out.push(c);
    }
    return out;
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
      for (const shrink of RIM_SHRINKS) {
        best = this.pickBest(this.rimCandidates(theta, shrink), wanted);
        if (best) break;
      }
      if (!best) {
        const smallest = RIM_SHRINKS[RIM_SHRINKS.length - 1] ?? 0.4;
        for (const stick of [false, true]) {
          for (const depth of RIM_SWEEP) {
            const c = this.pickBest(this.rimCandidates(theta, smallest, depth, stick), wanted);
            if (c && (!best || this.score(c, wanted).score > this.score(best, wanted).score)) best = c;
          }
          if (best) break;
        }
      }
      if (best) this.place(best);
      else {
        const bin = (span.start + Math.floor(span.length / 2)) % this.bins;
        this.infeasible[bin * this.runStride] = 1;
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
      for (const depth of SEAM_DEPTHS) {
        const best = this.pickBest(this.rimCandidates(binAngle(this.bins, b), 0.8, depth), wanted);
        if (best) {
          this.place(best);
          break;
        }
      }
    }
  }

  /** Amendment 2: a greedy chip cover for every later run. */
  strays(): void {
    for (let k = 0; k < this.runStride; k++) {
      const has = new Array<boolean>(this.bins).fill(false);
      const fails = new Array<boolean>(this.bins).fill(false);
      let present = 0;
      for (let b = 0; b < this.bins; b++) {
        const r = this.run(b, k);
        if (!r || (k === 0 && this.needsRim(b))) continue;
        present++;
        has[b] = r.b - r.a >= MIN_STRAY_RUN_MM;
        // Thinner runs than a chip can stand in are reported, not attempted.
        fails[b] = !has[b];
      }
      if (present === 0) continue;
      const unc = new Array<boolean>(this.bins).fill(false);
      for (let pass = 0; pass <= 2 * this.bins; pass++) {
        let any = false;
        for (let b = 0; b < this.bins; b++) {
          const u = has[b] === true && this.cov(b, k) === 0 && fails[b] !== true;
          unc[b] = u;
          any ||= u;
        }
        if (!any) break;
        const span = widestSpan(unc);
        const bin = (span.start + Math.floor(span.length / 2)) % this.bins;
        const wanted = (x: number): boolean => unc[x] === true;
        let best: Candidate | null = null;
        for (const shrink of STRAY_SHRINKS) {
          const cands: Candidate[] = [];
          for (let i = 0; i < STRAY_CANDIDATES; i++) {
            const t = (bin + 0.5 + gaussian(this.rng)) * this.dth;
            const r = this.run(this.binOf(t), k);
            if (!r) continue;
            const len = chipLength(this.rng, this.scale, shrink);
            const rc = r.a + uniform(this.rng, 0.25, 0.6) * Math.min(len, r.b - r.a);
            const ring = makeChip(
              this.rng,
              { x: this.cx + rc * Math.cos(t), y: this.cy + rc * Math.sin(t) },
              uniform(this.rng, 0, Math.PI),
              len,
            );
            if (isNearRotationallySymmetric(ring)) continue;
            const c = this.evaluate(ring, 'stray', null, k);
            if (c) cands.push(c);
          }
          let bestGain = 0;
          for (const c of cands) {
            const g = this.score(c, wanted).gain;
            if (g > bestGain) {
              bestGain = g;
              best = c;
            }
          }
          if (best) break;
        }
        if (best) this.place(best);
        else fails[bin] = true;
      }
      let uncovered = 0;
      for (let b = 0; b < this.bins; b++) {
        const r = this.run(b, k);
        if (r && !(k === 0 && this.needsRim(b)) && this.cov(b, k) === 0) uncovered++;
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
   * Low chips filling the cluster (amendment 7): each is pulled to 1–3 mm from
   * its nearest neighbour so the cluster reads as one heap of offcuts, not a
   * sprinkle. Their tops are low tilted planes, always under the cone.
   */
  inner(budget: number): void {
    const needBins: number[] = [];
    for (let b = 0; b < this.bins; b++) if (this.needsRim(b)) needBins.push(b);
    if (needBins.length === 0) return;
    const coreCap = Math.floor(CORE_SHARE * budget);
    let core = this.placed.filter((p) => this.isCore(p.piece.footprint)).length;
    for (let attempt = 0; attempt < INNER_ATTEMPTS && this.placed.length < budget; attempt++) {
      const bin = needBins[Math.floor(this.rng() * needBins.length)] ?? 0;
      const r1 = this.run(bin, 0);
      if (!r1) continue;
      const wantCore = this.rng() < CORE_SHARE && core < coreCap;
      const zone = this.rho * r1.b;
      const rMax = zone * (wantCore ? 0.5 : 0.95);
      const rMin = wantCore ? SOCKET_KEEP_OUT_MM + 4 : Math.max(SOCKET_KEEP_OUT_MM + 4, 0.5 * zone);
      if (rMax <= rMin) continue;
      const rc = uniform(this.rng, rMin, rMax);
      const t = binAngle(this.bins, bin);
      let ring = makeChip(
        this.rng,
        { x: this.cx + rc * Math.cos(t), y: this.cy + rc * Math.sin(t) },
        uniform(this.rng, 0, Math.PI),
        chipLength(this.rng, this.scale, 0.8),
      );
      if (isNearRotationallySymmetric(ring)) continue;
      ring = this.nestle(ring);
      const centre = ring.reduce((s, p) => ({ x: s.x + p.x / ring.length, y: s.y + p.y / ring.length }), {
        x: 0,
        y: 0,
      });
      const isCore = this.isCore(ring);
      if (isCore && core >= coreCap) continue;
      const h0 = uniform(this.rng, 4, 12);
      const tilt = (uniform(this.rng, 0, 15) * Math.PI) / 180;
      const dir = uniform(this.rng, 0, 2 * Math.PI);
      const gx = Math.tan(tilt) * Math.cos(dir);
      const gy = Math.tan(tilt) * Math.sin(dir);
      const plane = { z0: h0 - gx * centre.x - gy * centre.y, gx, gy };
      const c = this.evaluate(ring, 'inner', plane, 0);
      if (!c) continue;
      this.place(c);
      if (isCore) core++;
    }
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

  /** Slide a chip towards its nearest placed neighbour until 1–3 mm apart. */
  private nestle(ring: Ring): Ring {
    let nearest: { d: number; from: Vec2; to: Vec2 } | null = null;
    for (const p of this.placed) {
      const c = closestPair(ring, p.piece.footprint);
      if (!nearest || c.d < nearest.d) nearest = c;
    }
    if (!nearest || nearest.d <= 3 || nearest.d > 60) return ring;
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
  const budget = pieceBudget(options.pieces);
  s.rimCover();
  const rim = s.placed.length;
  s.seams(Math.max(budget, Math.round(rim * 1.25)));
  s.strays();
  s.inner(budget);
  let infeasibleBins = 0;
  for (const v of s.infeasible) infeasibleBins += v;
  if (infeasibleBins > 0) s.notes.push(`${String(infeasibleBins)} outline bins could not be covered`);
  return {
    pieces: s.placed.map((p) => p.piece),
    runStride: s.runStride,
    coverage: s.coverage,
    infeasible: s.infeasible,
    infeasibleBins,
    droppedFeatures: s.dropped,
    notes: s.notes,
  };
}
