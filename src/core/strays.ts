/**
 * Stray chips: they stand by themselves in the parts of the picture a ray
 * from the lamp reaches only after crossing light board.
 */

import { chipLength, isNearRotationallySymmetric, makeChip } from './chips';
import { type Budget, type Candidate, type Cluster, type Placed, widestSpan } from './cluster';
import { clipRayConvex } from './polygon';
import { binAngle } from './profile';
import { gaussian, uniform } from './random';
import { type Ring } from './types';

const STRAY_CANDIDATES = 36;
const STRAY_SHRINKS = [0.8, 0.6, 0.45];
/** A later-run bin is done once this share of it is dark under a point source. */
const STRAY_DARK_GOAL = 0.95;
/** A stray must darken at least this many bins' worth of run to be placed. */
const STRAY_MIN_GAIN = 0.25;
const MIN_STRAY_RUN_MM = 4;
/** Independent tries at the stray chips; the best is kept. */
const STRAY_STARTS = 3;

/**
 * Most strays to place. Where the lamp stands in a light spot (the middle
 * of a ring) no ray starts in the picture, so "strays" draw all of it and
 * may use the whole budget.
 */
export function strayCap(s: Cluster, budget: Budget): number {
  let rim = 0;
  for (let b = 0; b < s.bins; b++) if (s.needsRim(b)) rim++;
  return rim < s.bins / 2 ? budget.total : budget.strays;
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
function strayCandidates(
  s: Cluster,
  bin: number,
  k: number,
  shrink: number,
  spread: number,
): Candidate[] {
  const out: Candidate[] = [];
  const unit = s.unit(s.strayChip);
  for (let i = 0; i < STRAY_CANDIDATES; i++) {
    const t = (bin + 0.5 + spread * gaussian(s.rng)) * s.dth;
    const r = s.run(s.binOf(t), k);
    if (!r) continue;
    const len = chipLength(s.rng, s.strayChip, shrink * s.size);
    let ring: Ring;
    const kind = i % 4;
    if (kind === 3) {
      // Along the ray, its inner end on a_k: where the run's inner edge runs
      // nearly radially (it starts beside the main run) a chord-hugging chip
      // cannot fit, but a chip lying along the ray can.
      const chip = makeChip(
        s.rng,
        { x: 0, y: 0 },
        t + uniform(s.rng, -0.2, 0.2),
        len,
        undefined,
        unit,
      );
      let dMin = Number.POSITIVE_INFINITY;
      for (const v of chip) dMin = Math.min(dMin, v.x * Math.cos(t) + v.y * Math.sin(t));
      // Half of them slide out along the ray: a run that starts beside the
      // main one is a wedge, too narrow for any chip at a_k but not further out.
      const slide = s.rng() < 0.5 ? uniform(s.rng, 0, Math.max(0, r.b - r.a - len)) : 0;
      const rc = r.a + uniform(s.rng, 0.2, 1) * s.coarse + slide - dMin;
      ring = chip.map((v) => ({
        x: v.x + s.cx + rc * Math.cos(t),
        y: v.y + s.cy + rc * Math.sin(t),
      }));
    } else if (kind !== 2) {
      const half = len / 2 / Math.max(r.a, len);
      const a1 = s.run(s.binOf(t - half), k)?.a ?? r.a;
      const a2 = s.run(s.binOf(t + half), k)?.a ?? r.a;
      const p1 = { x: s.cx + a1 * Math.cos(t - half), y: s.cy + a1 * Math.sin(t - half) };
      const p2 = { x: s.cx + a2 * Math.cos(t + half), y: s.cy + a2 * Math.sin(t + half) };
      const dl = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      if (dl < 1e-9) continue;
      const d = { x: (p2.x - p1.x) / dl, y: (p2.y - p1.y) / dl };
      const mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
      // The chord's normal pointing away from the lamp.
      let n = { x: d.y, y: -d.x };
      if (n.x * (mid.x - s.cx) + n.y * (mid.y - s.cy) < 0) n = { x: -n.x, y: -n.y };
      const chip = makeChip(s.rng, { x: 0, y: 0 }, Math.atan2(d.y, d.x), len, undefined, unit);
      let dMin = Number.POSITIVE_INFINITY;
      for (const v of chip) dMin = Math.min(dMin, v.x * n.x + v.y * n.y);
      const off = uniform(s.rng, 0.2, 1) * s.coarse - dMin;
      ring = chip.map((v) => ({ x: v.x + mid.x + n.x * off, y: v.y + mid.y + n.y * off }));
    } else {
      const rc = r.a + uniform(s.rng, 0.25, 0.6) * Math.min(len, r.b - r.a);
      ring = makeChip(
        s.rng,
        { x: s.cx + rc * Math.cos(t), y: s.cy + rc * Math.sin(t) },
        uniform(s.rng, 0, Math.PI),
        len,
        undefined,
        unit,
      );
    }
    const c = s.evaluate(ring, 'stray', null, k);
    if (c && !isNearRotationallySymmetric(ring)) out.push(c);
  }
  return out;
}

/**
 * Share of run k's length on bin `b` that chip `c` darkens under a point
 * source: from where the bin ray enters the chip out to b_k (0 if the ray
 * misses it).
 */
function darkShare(s: Cluster, c: Candidate, b: number, k: number): number {
  const r = s.run(b, k);
  if (!r || r.b <= r.a) return 0;
  const th = binAngle(s.bins, b);
  const seg = clipRayConvex(c.ring, { x: s.cx, y: s.cy }, { x: Math.cos(th), y: Math.sin(th) });
  if (!seg) return 0;
  return Math.min(1, Math.max(0, (r.b - Math.max(r.a, seg.t0)) / (r.b - r.a)));
}

/**
 * Amendment 2: a greedy chip cover for every later run, at most `cap`
 * chips. All runs are covered first and the chips that darken least are
 * then dropped, so what is kept is the largest parts and not whichever
 * happened to be nearest the lamp.
 */
function coverRuns(s: Cluster, cap: number): void {
  // The search itself is bounded too: past a few times the cap, more
  // candidates only change which small parts lose.
  const enough = 4 * cap;
  for (let k = 0; k < s.runStride; k++) {
    const has = new Array<boolean>(s.bins).fill(false);
    const fails = new Array<boolean>(s.bins).fill(false);
    let present = 0;
    for (let b = 0; b < s.bins; b++) {
      const r = s.run(b, k);
      if (!r || (k === 0 && s.needsRim(b))) continue;
      present++;
      has[b] = r.b - r.a >= MIN_STRAY_RUN_MM * s.coarse;
      // Thinner runs than a chip can stand in are reported, not attempted.
      fails[b] = !has[b];
    }
    if (present === 0) continue;
    // Per bin, the share of the run darkened so far. A bin counts as done
    // only when most of it is dark, so a chip far out along the run does
    // not stop a better one hugging a_k from being placed later.
    const dark = new Float64Array(s.bins);
    const unc = new Array<boolean>(s.bins).fill(false);
    for (let pass = 0; pass <= 2 * s.bins && s.placed.length < enough; pass++) {
      let any = false;
      for (let b = 0; b < s.bins; b++) {
        const u = has[b] === true && (dark[b] ?? 0) < STRAY_DARK_GOAL && fails[b] !== true;
        unc[b] = u;
        any ||= u;
      }
      if (!any) break;
      const span = widestSpan(unc);
      const bin = (span.start + Math.floor(span.length / 2)) % s.bins;
      let best: Candidate | null = null;
      let bestGain = STRAY_MIN_GAIN;
      for (const shrink of STRAY_SHRINKS) {
        for (const c of strayCandidates(s, bin, k, shrink, Math.max(1, span.length / 4))) {
          let gain = 0;
          for (const b of c.bins)
            if (unc[b] === true) gain += Math.max(0, darkShare(s, c, b, k) - (dark[b] ?? 0));
          if (gain > bestGain) {
            bestGain = gain;
            best = c;
          }
        }
        if (best) break;
      }
      if (best) {
        best = s.settle(best);
        let gained = 0;
        for (const b of best.bins) {
          const share = darkShare(s, best, b, k);
          const was = dark[b] ?? 0;
          if (share <= was) continue;
          const r = s.run(b, k);
          if (r) gained += (share - was) * ((r.b * r.b - r.a * r.a) / 2) * s.dth;
          dark[b] = share;
        }
        s.place(best, gained);
      } else fails[bin] = true;
    }
  }
  dropStrays(s, s.placed.length - cap);
}

/**
 * The best of a few independent `strays`, by the picture they darken. One
 * start is a matter of luck: a first chip that lies badly across a thin run
 * leaves strips nothing fits into, and each try costs little.
 */
export function placeStrays(s: Cluster, cap: number): void {
  let best: { pieces: Placed[]; worth: number; over: (readonly number[])[] } | null = null;
  for (let i = 0; i < STRAY_STARTS; i++) {
    s.keepOnly(() => false);
    s.overBudget.length = 0;
    coverRuns(s, cap);
    // A start that places nothing says nothing of the ones before it.
    if (s.placed.length === 0) continue;
    const worth = s.placed.reduce((t, p) => t + p.worth, 0);
    if (!best || worth > best.worth)
      best = { pieces: [...s.placed], worth, over: [...s.overBudget] };
  }
  if (!best) return;
  s.keepOnly(() => false);
  s.overBudget.splice(0, s.overBudget.length, ...best.over);
  for (const p of best.pieces) {
    s.placed.push(p);
    for (const c of p.cells) s.coverage[c] = (s.coverage[c] ?? 0) + 1;
  }
}

/** Give up the `n` strays that darken least. */
export function dropStrays(s: Cluster, n: number): void {
  if (n <= 0) return;
  const least = s.placed
    .map((p, i) => ({ i, role: p.piece.role, worth: p.worth }))
    .filter((e) => e.role === 'stray')
    .sort((p, q) => p.worth - q.worth || q.i - p.i)
    .slice(0, n);
  const gone = new Set(least.map((e) => e.i));
  for (const i of gone) s.overBudget.push(s.placed[i]?.cells ?? []);
  s.keepOnly((i) => !gone.has(i));
}

/** Strays given up for the budget that nothing placed since makes up for. */
export function missedForBudget(s: Cluster): number {
  return s.overBudget.filter((cells) => cells.some((c) => s.coverage[c] === 0)).length;
}
