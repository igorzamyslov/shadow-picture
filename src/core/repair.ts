/**
 * The repair pass: where the simulated soft shadow leaves the picture lit,
 * stretch, raise or add a piece, and keep what the simulation says helps.
 */

import { CHIP_MAX_MM, isNearRotationallySymmetric, makeChip } from './chips';
import { type Candidate, type Cluster, type Placed, type RepairOptions } from './cluster';
import { type LitRegion, ShadowLedger } from './ledger';
import {
  type Bounds,
  bounds,
  boundsOverlap,
  centroid,
  clipRayConvex,
  closestPair,
  convexHull,
  distanceToSegment,
  pointInRing,
  ringPointDistance,
  simplify,
  toCounterClockwise,
} from './polygon';
import { binOfDirection, runAt } from './profile';
import { uniform } from './random';
import { worldToPixel } from './raster';
import { socketRadius } from './scene';
import { compactness } from './sizes';
import { type Piece, type PieceRole, type Ring, type TopPlane, type Vec2 } from './types';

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
export const REPAIR_WORK_BOARDS = 3;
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

/** One piece replaced (index < count) or added (index = count) by the repair pass. */
interface RepairEdit {
  readonly index: number;
  readonly cand: Candidate;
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
export function repairShadow(s: Cluster, opts: RepairOptions, maxAdds: number): ShadowLedger {
  const ledger = new ShadowLedger(
    s.scene,
    s.profile,
    opts.target,
    s.rho,
    s.placed.map((p) => p.piece),
    opts.mmPerPx,
    opts.samples,
    opts.solidMmPerPx,
  );
  const pitch = ledger.grid.board.width / ledger.grid.width;
  const minArea = Math.max(REPAIR_MIN_MM2 * s.coarse ** 2, 4 * pitch * pitch);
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
    for (const batch of repairEdits(s, region, ledger, adds < maxAdds)) {
      if (trials++ >= REPAIR_TRIALS || budget-- <= 0) break;
      const t = ledger.trial(
        batch.map((edit) => {
          const previous = s.placed[edit.index]?.piece.footprint;
          const piece: Piece = {
            id: edit.index,
            footprint: edit.cand.ring,
            role: edit.cand.role,
            plane: edit.cand.plane,
            minHeightMm: s.hmin,
          };
          return { index: edit.index, piece, ...(previous ? { previous } : {}) };
        }),
      );
      const gain = -t.dLitMm2;
      if (gain < minArea / 4 || t.dSpillMm2 > REPAIR_SPILL_SHARE * gain + pitch * pitch) continue;
      t.commit();
      for (const edit of batch) {
        if (edit.index < s.placed.length) s.replace(edit.index, edit.cand);
        else {
          s.place(edit.cand);
          adds++;
        }
        s.repairs++;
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
function inRunPixel(s: Cluster, q: Vec2, k: number): boolean {
  const p = worldToPixel(s.grid, q);
  const x = Math.floor(p.x);
  const y = Math.floor(p.y);
  if (x < 0 || y < 0 || x >= s.grid.width || y >= s.grid.height) return false;
  const i = y * s.grid.width + x;
  return s.pixRun[i] === k && (s.pixCone[i] ?? 0) >= s.hmin + 0.3;
}

/**
 * The convex hull of `base` and `pts` as a valid piece, if there is one
 * close to it. The bins step a near-radial edge into a staircase a convex
 * side cannot follow, and the hull may come too near a neighbour; so
 * wherever `evaluate` finds it breaking a rule, the added points near
 * there are drawn back towards the base a little, and it tries again.
 */
function fitHull(
  s: Cluster,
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
    const cand = s.evaluate(ring, role, plane, run, s.gap, skip);
    if (cand) return cand;
    const at = s.failBy ? closestPair(ring, s.failBy).from : s.failAt;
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
      const reach = Math.max(FIT_GIVE_RADIUS_MM * s.coarse, dNear + 2 * s.coarse);
      give = moved.filter((q) => Math.hypot(q.x - at.x, q.y - at.y) <= reach);
    }
    for (const q of give) {
      const len = Math.hypot(c.x - q.x, c.y - q.y);
      if (len < 1e-9) continue;
      const t = Math.min(1, (FIT_GIVE_STEP_MM * s.coarse) / len);
      q.x += (c.x - q.x) * t;
      q.y += (c.y - q.y) * t;
    }
  }
  return null;
}

/** One lit pixel on its own ray. */
interface LitPixel {
  /** Distance from the lamp axis, and the ray's direction. */
  readonly r: number;
  readonly ux: number;
  readonly uy: number;
  /** The run it lies in, and that run's inner edge. */
  readonly k: number;
  readonly a: number;
}

/** A lit patch, and where a blocker for it must stand. */
interface Patch {
  readonly run: number;
  readonly pixels: readonly LitPixel[];
  /** Points on the rays between the run's inner edge and each lit pixel. */
  readonly front: readonly Vec2[];
  /** Half a pixel of the ledger's grid, mm. */
  readonly half: number;
}

/** Repair candidates for one lit patch, most conservative first (see `repairShadow`). */
function* repairEdits(
  s: Cluster,
  region: LitRegion,
  ledger: ShadowLedger,
  mayAdd: boolean,
): Generator<RepairEdit[]> {
  const patch = readPatch(s, region, ledger);
  if (!patch) return;
  const minServed = Math.max(3, 0.05 * patch.pixels.length);
  yield* stretches(s, patch, minServed);
  if (patch.run === 0) yield* coneTops(s, patch, minServed);
  if (mayAdd) yield* newChips(s, patch);
}

/** The part of a lit region in its main run; null when no blocker can stand before it. */
function readPatch(s: Cluster, region: LitRegion, ledger: ShadowLedger): Patch | null {
  const pitch = ledger.grid.board.width / ledger.grid.width;
  const all: LitPixel[] = [];
  const votes = new Map<number, number>();
  for (const i of region.pixels) {
    const w = ledger.at(i);
    const dx = w.x - s.cx;
    const dy = w.y - s.cy;
    const r = Math.hypot(dx, dy);
    if (r < 1e-6) continue;
    const runs = s.profile.runs[binOfDirection(s.bins, dx, dy)] ?? [];
    // The raw picture and the filtered profile differ by up to a pixel or so.
    const k = runs.findIndex((q) => r >= q.a - pitch && r <= q.b + pitch);
    const run = runs[k];
    if (!run) continue;
    all.push({ r, ux: dx / r, uy: dy / r, k, a: run.a });
    votes.set(k, (votes.get(k) ?? 0) + 1);
  }
  let k = -1;
  for (const [run, n] of votes) if (k < 0 || n > (votes.get(k) ?? 0)) k = run;
  const pixels = all.filter((p) => p.k === k);
  if (k < 0 || pixels.length === 0) return null;

  // On the rays from a_k (or, on the first run, from inside the cluster) out
  // to each lit pixel.
  const front: Vec2[] = [];
  const seen = new Set<number>();
  const half = pitch / 2;
  for (const p of pixels) {
    const start =
      k === 0
        ? Math.max(socketRadius(s.scene) + 1, 0.6 * compactness(s.rho) * p.r)
        : p.a + 0.2 * s.coarse;
    for (let t = p.r; t >= start; t -= half) {
      const x = s.cx + t * p.ux;
      const y = s.cy + t * p.uy;
      const key = Math.round(x / half) * 100003 + Math.round(y / half);
      if (seen.has(key)) continue;
      seen.add(key);
      const hit = runAt(s.profile, x, y);
      if (hit?.index !== k || s.lz * (1 - hit.r / hit.run.b) < s.hmin + 0.3) continue;
      front.push({ x, y });
    }
  }
  return front.length > 0 ? { run: k, pixels, front, half } : null;
}

/**
 * Points in order of x, to find those in a box without looking at each: where
 * most of a ceiling stays lit there are tens of thousands of them for each of
 * a thousand pieces.
 */
class PointsByX {
  private readonly order: { readonly q: Vec2; readonly i: number }[];

  constructor(points: readonly Vec2[]) {
    this.order = points.map((q, i) => ({ q, i })).sort((p, q) => p.q.x - q.q.x);
  }

  /** Whether `f` holds for any point in `box` widened by `pad`; `i` is the point's place in the list given. */
  someIn(box: Bounds, pad: number, f: (q: Vec2, i: number) => boolean): boolean {
    let lo = 0;
    let hi = this.order.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((this.order[mid]?.q.x ?? 0) < box.minX - pad) lo = mid + 1;
      else hi = mid;
    }
    for (let k = lo; k < this.order.length; k++) {
      const e = this.order[k];
      if (!e || e.q.x > box.maxX + pad) return false;
      if (e.q.y >= box.minY - pad && e.q.y <= box.maxY + pad && f(e.q, e.i)) return true;
    }
    return false;
  }
}

/** Those of `points` a gap's width clear of every placed piece but `skip`. */
function clearOfPieces(s: Cluster, points: readonly Vec2[], skip: number): Vec2[] {
  const clear = s.gap + 0.15;
  const blocked = new Uint8Array(points.length);
  const byX = new PointsByX(points);
  s.placed.forEach((pl, k) => {
    if (k === skip) return;
    byX.someIn(pl.box, clear, (q, i) => {
      if (
        blocked[i] === 0 &&
        (pointInRing(pl.piece.footprint, q) || ringPointDistance(pl.piece.footprint, q) < clear)
      )
        blocked[i] = 1;
      return false;
    });
  });
  return points.filter((_, i) => blocked[i] === 0);
}

/** Patch pixels a ring stands in front of (or on), so a useless trial can be skipped. */
function served(s: Cluster, patch: Patch, ring: Ring): number {
  let n = 0;
  for (const p of patch.pixels) {
    const seg = clipRayConvex(ring, { x: s.cx, y: s.cy }, { x: p.ux, y: p.uy });
    if (seg && seg.t0 <= p.r + patch.half) n++;
  }
  return n;
}

/**
 * Stretch the cone-topped pieces of this run over the patch. A lit patch in a
 * run is mostly the strip between a_k and the pieces that should hug it: light
 * enters at a_k and runs along that strip, however the edge lies to the rays.
 * So each nearby piece takes the part of the patch nearer to it than to any
 * other piece, and failing that its own rays pulled back to a_k.
 */
function* stretches(s: Cluster, patch: Patch, minServed: number): Generator<RepairEdit[]> {
  const reach = REPAIR_REACH_MM * s.coarse;
  const fb = bounds(patch.front);
  const nearby = s.placed
    .map((pl, i) => ({ pl, i }))
    .filter(
      ({ pl }) =>
        pl.piece.plane === null && pl.run === patch.run && boundsOverlap(pl.box, fb, reach),
    );
  /** By piece, the patch pixels it is the nearest to. */
  const shares = new Map<number, Vec2[]>();
  for (const p of patch.pixels) {
    const q = { x: s.cx + p.r * p.ux, y: s.cy + p.r * p.uy };
    let nearest = -1;
    let least = reach;
    for (const { pl, i } of nearby) {
      const d = ringPointDistance(pl.piece.footprint, q);
      if (d < least) {
        least = d;
        nearest = i;
      }
    }
    if (nearest < 0) continue;
    const share = shares.get(nearest);
    if (share) share.push(q);
    else shares.set(nearest, [q]);
  }
  const ranked = [...shares].sort((p, q) => q[1].length - p[1].length).slice(0, 3);
  // Every nearby piece takes its share at once, each fitted with the ones
  // before it already stretched (so they keep the gap between them); then,
  // should that fail as a whole, each alone.
  const fits: RepairEdit[] = [];
  const saved: [number, Placed][] = [];
  for (const [i, share] of ranked) {
    const f = stretchPiece(s, patch, i, share, minServed);
    const pl = s.placed[i];
    if (!f || !pl) continue;
    fits.push(f);
    saved.push([i, pl]);
    s.placed[i] = {
      ...pl,
      piece: { ...pl.piece, footprint: f.cand.ring },
      box: bounds(f.cand.ring),
    };
  }
  for (const [i, pl] of saved) s.placed[i] = pl;
  if (fits.length > 1) yield fits;
  for (const f of fits) yield [f];
}

/** Piece `i` stretched over its `share` of the patch, or back along its own rays, if that serves the patch. */
function stretchPiece(
  s: Cluster,
  patch: Patch,
  i: number,
  share: readonly Vec2[],
  minServed: number,
): RepairEdit | null {
  const pl = s.placed[i];
  if (!pl) return null;
  const ring = pl.piece.footprint;
  const { half } = patch;
  const corners = (q: Vec2): Vec2[] => [
    { x: q.x - half, y: q.y - half },
    { x: q.x + half, y: q.y - half },
    { x: q.x + half, y: q.y + half },
    { x: q.x - half, y: q.y + half },
  ];
  // Pixel corners still in the run and clear of the other pieces, nearest
  // first, so a prefix is the part of the patch beside the piece.
  const usable = (pts: readonly Vec2[]): Vec2[] =>
    clearOfPieces(
      s,
      pts.filter((q) => inRunPixel(s, q, patch.run)),
      i,
    )
      .map((q) => ({ q, d: ringPointDistance(ring, q) }))
      .sort((p, q) => p.d - q.d)
      .map((e) => e.q);
  for (const set of [usable(share.flatMap(corners)), usable(pulledBack(s, patch, ring))]) {
    if (set.length === 0) continue;
    // The whole set may not fit — a curved edge, a neighbour — so,
    // failing that, the part of it nearest the piece.
    let best: Candidate | null = null;
    for (const part of [1, 0.5, 0.25]) {
      best = fitHull(
        s,
        ring,
        set.slice(0, Math.ceil(part * set.length)),
        pl.piece.role,
        pl.piece.plane,
        pl.run,
        i,
      );
      if (best) break;
    }
    if (best && served(s, patch, best.ring) - served(s, patch, ring) >= minServed)
      return { index: i, cand: best };
  }
  return null;
}

/** On each of the patch's rays that `ring` stands on, the point just inside where the run really starts. */
function pulledBack(s: Cluster, patch: Patch, ring: Ring): Vec2[] {
  const out: Vec2[] = [];
  const inset = REPAIR_EDGE_MM * s.coarse;
  for (const p of patch.pixels) {
    const seg = clipRayConvex(ring, { x: s.cx, y: s.cy }, { x: p.ux, y: p.uy });
    if (!seg || seg.t0 <= p.r - patch.half) continue;
    for (let t = p.a + 0.1 * s.coarse; t < seg.t0; t += 0.25 * s.coarse) {
      if (!inRunPixel(s, { x: s.cx + t * p.ux, y: s.cy + t * p.uy }, patch.run)) continue;
      out.push({ x: s.cx + (t + inset) * p.ux, y: s.cy + (t + inset) * p.uy });
      break;
    }
  }
  return out;
}

/** A cone top on a low piece standing on the patch's rays. */
function* coneTops(s: Cluster, patch: Patch, minServed: number): Generator<RepairEdit[]> {
  const front = new PointsByX(patch.front);
  for (let i = 0; i < s.placed.length; i++) {
    const pl = s.placed[i];
    // Cone-topped already, unless it has a plane.
    if (!pl?.piece.plane) continue;
    const { piece } = pl;
    if (!front.someIn(pl.box, 0, (q) => pointInRing(piece.footprint, q))) continue;
    const c = s.evaluate(piece.footprint, piece.role, null, 0, s.gap, i);
    if (c && served(s, patch, c.ring) >= minServed) yield [{ index: i, cand: c }];
  }
}

/** Width of the patch across its rays, mm. */
function patchSpan(pixels: readonly LitPixel[]): number {
  const mid = Math.atan2(
    pixels.reduce((t, p) => t + p.uy, 0),
    pixels.reduce((t, p) => t + p.ux, 0),
  );
  let lo = 0;
  let hi = 0;
  let rSum = 0;
  for (const p of pixels) {
    let d = Math.atan2(p.uy, p.ux) - mid;
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    lo = Math.min(lo, d);
    hi = Math.max(hi, d);
    rSum += p.r;
  }
  return (hi - lo) * (rSum / pixels.length);
}

/** A new chip on the patch's rays, as wide as its angular span. */
function* newChips(s: Cluster, patch: Patch): Generator<RepairEdit[]> {
  const role: PieceRole = patch.run === 0 ? 'rim' : 'stray';
  const cut = patch.run === 0 ? s.chip : s.strayChip;
  const free = clearOfPieces(s, patch.front, -1);
  if (free.length === 0) return;
  const cands: { c: Candidate; n: number }[] = [];
  const hull = fitHull(s, [], free, role, null, patch.run, -1);
  if (hull) cands.push({ c: hull, n: served(s, patch, hull.ring) });
  const longest = Math.min(CHIP_MAX_MM * cut.scale, cut.longest);
  const wide = Math.min(longest, Math.max(10 * cut.scale, patchSpan(patch.pixels) + 4 * s.coarse));
  for (let j = 0; j < REPAIR_CHIPS; j++) {
    const at = free[Math.floor(s.rng() * free.length)];
    if (!at) continue;
    const th = Math.atan2(at.y - s.cy, at.x - s.cx);
    const angle =
      j % 2 === 0 ? th + Math.PI / 2 + uniform(s.rng, -0.3, 0.3) : uniform(s.rng, 0, Math.PI);
    const ring = makeChip(
      s.rng,
      at,
      angle,
      wide * uniform(s.rng, 0.8, 1.15),
      undefined,
      s.unit(cut),
    );
    const c = s.evaluate(ring, role, null, patch.run);
    if (c && !isNearRotationallySymmetric(ring)) cands.push({ c, n: served(s, patch, c.ring) });
  }
  cands.sort((p, q) => q.n - p.n);
  for (const { c, n } of cands.slice(0, 3)) {
    if (n < 0.25 * patch.pixels.length) break;
    yield [{ index: s.placed.length, cand: s.settle(c) }];
  }
}
