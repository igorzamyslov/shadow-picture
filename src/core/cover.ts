/**
 * The rim cover: chips at r ≈ ρ·b with their tops on the cone, so that every
 * ray through the picture meets one, and a second layer where two meet.
 */

import { chipLength, isNearRotationallySymmetric, makeChip } from './chips';
import { type Candidate, type Cluster, widestSpan } from './cluster';
import { minWidth } from './polygon';
import { binAngle, runAt } from './profile';
import { gaussian, uniform } from './random';
import { MAX_HEIGHT_TO_WIDTH } from './rules';
import { glassClearHeight, socketRadius } from './scene';
import { type Ring } from './types';

const RIM_CANDIDATES = 16;
const RIM_SHRINKS = [1, 0.8, 0.64, 0.51, 0.41];
const RIM_SWEEP = [0.6, 0.7, 0.8, 0.9, 1.0, 1.1, 1.2, 1.3, 1.45, 1.6];
const SEAM_DEPTHS = [0.7, 1.3, 0.8, 1.2];
/** Sizes from here up are tried at staggered depths before anything smaller. */
const RIM_STAGGER_SHRINK = 0.8;

/**
 * Candidate rim chips near direction `theta`. `stick` asks for a slim chip
 * pointing roughly at the lamp: the last resort for a sliver of outline
 * squeezed between two placed chips, where nothing wider fits.
 */
function rimCandidates(
  s: Cluster,
  theta: number,
  shrink: number,
  depth?: number,
  stick = false,
): Candidate[] {
  const out: Candidate[] = [];
  const unit = s.unit(s.chip);
  for (let i = 0; i < RIM_CANDIDATES; i++) {
    const t = theta + gaussian(s.rng) * 1.5 * s.dth;
    const r1 = s.run(s.binOf(t), 0);
    if (!r1) continue;
    let rc = s.rho * r1.b * (depth ?? uniform(s.rng, 0.85, 1.15));
    // A picture small round the lamp (amendment 6) would put ρ·b inside the
    // socket: clamp the chip clear of it but short of the outline, as the
    // prototype did. Only then is the extra number drawn, so pictures that
    // pass the gate solve exactly as before.
    const floor = socketRadius(s.scene) + 12 * unit;
    if (rc < floor) rc = Math.min(floor + uniform(s.rng, 0, 6), r1.b - 6);
    const centre = { x: s.cx + rc * Math.cos(t), y: s.cy + rc * Math.sin(t) };
    // Amendment 5: orientation uniform — tangential chips read as a ring of plates.
    const ring = stick
      ? makeChip(
          s.rng,
          centre,
          t + uniform(s.rng, -0.15, 0.15),
          Math.min(uniform(s.rng, 12, 24) * s.chip.scale, s.chip.longest),
          uniform(s.rng, 5, 7) * unit,
          unit,
        )
      : makeChip(
          s.rng,
          centre,
          uniform(s.rng, 0, Math.PI),
          chipLength(s.rng, s.chip, shrink * s.size),
          undefined,
          unit,
        );
    if (tooTall(s, ring)) continue;
    const c = s.evaluate(ring, 'rim', null, 0);
    if (c && !isNearRotationallySymmetric(ring)) out.push(c);
  }
  return out;
}

/**
 * Whether a cone-topped footprint plainly stands too tall, from its corners
 * alone. Under a high lamp nearly every candidate does, and `evaluate` finds
 * out only after the neighbours and most of the outline.
 */
function tooTall(s: Cluster, ring: Ring): boolean {
  const limit = Math.min(s.hCap, MAX_HEIGHT_TO_WIDTH * minWidth(ring));
  return ring.some((p) => {
    const hit = runAt(s.profile, p.x, p.y);
    return (
      hit !== null &&
      Math.min(s.lz * (1 - hit.r / hit.run.b), glassClearHeight(s.scene, hit.r)) > limit
    );
  });
}

/** Amendment 5 score: new bins, minus a penalty on radially long chips. */
function score(c: Candidate, wanted: (bin: number) => boolean): { gain: number; score: number } {
  let gain = 0;
  for (const b of c.bins) if (wanted(b)) gain++;
  return { gain, score: gain - 20 * Math.max(0, c.radialRatio - 1.25) };
}

function pickBest(cands: readonly Candidate[], wanted: (bin: number) => boolean): Candidate | null {
  let best: Candidate | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const c of cands) {
    const { gain, score: value } = score(c, wanted);
    if (gain > 0 && value > bestScore) {
      best = c;
      bestScore = value;
    }
  }
  return best;
}

/** Cover every direction whose ray starts in the picture, or mark it infeasible. */
export function coverRim(s: Cluster): void {
  const unc: boolean[] = new Array<boolean>(s.bins).fill(false);
  // Each pass either covers at least one new bin or marks one infeasible, so
  // this ends within `bins` passes; the bound is a belt over the braces.
  for (let pass = 0; pass <= 2 * s.bins; pass++) {
    let any = false;
    for (let b = 0; b < s.bins; b++) {
      const u = s.needsRim(b) && s.cov(b, 0) === 0 && s.infeasible[b * s.runStride] === 0;
      unc[b] = u;
      any ||= u;
    }
    if (!any) return;
    const span = widestSpan(unc);
    const theta = (span.start + span.length / 2) * s.dth;
    const wanted = (b: number): boolean => unc[b] === true;
    const chip = largeRimChip(s, theta, wanted) ?? smallRimChip(s, theta, wanted);
    if (chip) {
      s.place(chip);
      continue;
    }
    const stick = slimRimChip(s, theta, wanted);
    if (stick) {
      s.place(stick);
      s.sticks++;
      continue;
    }
    // None of the ~1000 candidates drawn round this bin covered any
    // uncovered bin; they were drawn densest within a bin either side,
    // so those are given up with it rather than swept again one by one.
    const bin = (span.start + Math.floor(span.length / 2)) % s.bins;
    for (const d of span.length >= 3 ? [-1, 0, 1] : [0]) {
      s.infeasible[((bin + d + s.bins) % s.bins) * s.runStride] = 1;
    }
  }
}

/** The better scoring of two chips; the first when level. */
function better(
  a: Candidate | null,
  b: Candidate | null,
  wanted: (bin: number) => boolean,
): Candidate | null {
  if (!a || !b) return a ?? b;
  return score(b, wanted).score > score(a, wanted).score ? b : a;
}

/**
 * Full-size chips first, at the nominal depth and then staggered in or out (a
 * sliver between two placed chips is wider in mm further in, and a chip
 * further out clears them); only then smaller ones. Trying the sizes first
 * filled every sliver with a 7–10 mm crumb.
 */
function largeRimChip(
  s: Cluster,
  theta: number,
  wanted: (bin: number) => boolean,
): Candidate | null {
  for (const shrink of RIM_SHRINKS) {
    let best = pickBest(rimCandidates(s, theta, shrink), wanted);
    if (!best && shrink >= RIM_STAGGER_SHRINK) {
      for (const depth of RIM_SWEEP)
        best = better(best, pickBest(rimCandidates(s, theta, shrink, depth), wanted), wanted);
    }
    if (best) return best;
  }
  return null;
}

/** The smaller sizes at staggered depths, once none fits at the nominal one. */
function smallRimChip(
  s: Cluster,
  theta: number,
  wanted: (bin: number) => boolean,
): Candidate | null {
  let best: Candidate | null = null;
  for (const depth of RIM_SWEEP) {
    for (const shrink of RIM_SHRINKS) {
      if (shrink >= RIM_STAGGER_SHRINK) continue;
      best = better(best, pickBest(rimCandidates(s, theta, shrink, depth), wanted), wanted);
    }
  }
  return best;
}

/**
 * A slim chip pointing at the lamp, only when nothing else fits: several of
 * those read as the spokes of a rosette.
 */
function slimRimChip(
  s: Cluster,
  theta: number,
  wanted: (bin: number) => boolean,
): Candidate | null {
  const smallest = RIM_SHRINKS[RIM_SHRINKS.length - 1] ?? 0.4;
  let best: Candidate | null = null;
  for (const depth of RIM_SWEEP)
    best = better(best, pickBest(rimCandidates(s, theta, smallest, depth, true), wanted), wanted);
  return best;
}

/**
 * Raise bins at the seam between two chips to coverage ≥ 2 with a chip a
 * little further in or out, so a small Lz or placement error opens no crack.
 */
export function coverSeams(s: Cluster, cap: number): void {
  const seam = new Array<boolean>(s.bins).fill(false);
  for (let b = 0; b < s.bins; b++) {
    if (s.cov(b, 0) !== 1) continue;
    for (const nb of [(b + s.bins - 1) % s.bins, (b + 1) % s.bins]) {
      if (s.needsRim(nb) && s.owner[nb] !== s.owner[b]) {
        seam[b] = true;
        seam[nb] = true;
      }
    }
  }
  const tried = new Set<number>();
  for (let b = 0; b < s.bins; b++) {
    if (!seam[b] || s.placed.length >= cap || s.cov(b, 0) >= 2 || tried.has(b)) continue;
    tried.add(b);
    const wanted = (x: number): boolean => seam[x] === true && s.cov(x, 0) < 2;
    // Full-size chips first: small seam chips sprinkled outside the rim
    // read as debris, not as part of the heap.
    seam: for (const shrink of [1, 0.8]) {
      for (const depth of SEAM_DEPTHS) {
        const best = pickBest(rimCandidates(s, binAngle(s.bins, b), shrink, depth), wanted);
        if (best) {
          s.place(best);
          break seam;
        }
      }
    }
  }
}
