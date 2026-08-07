/**
 * Cut a target silhouette into organic patches, one per future tile.
 *
 * Lloyd-relaxed Voronoi cells clipped to the silhouette, traced and smoothed
 * into pebble shapes. Working on the raster means holes, disconnected regions
 * and concave outlines all come out right without a general polygon clipper;
 * the smoothing afterwards is what removes every trace of the grid.
 */

import { type ContourOptions, largestRing } from './contour';
import { area, centroid as ringCentroid } from './polygon';
import {
  type GridSpec,
  type Mask,
  countTrue,
  createMask,
  distanceTransform,
  labelToMask,
  mmPerPixel,
  nearestSeedLabels,
  pixelToWorld,
  rasterizeRing,
} from './raster';
import { mulberry32 } from './random';
import { type Ring, type Vec2 } from './types';

export interface Patch {
  /** Smooth outline on the wall plane, in mm. This is where the *shadow* goes. */
  readonly ring: Ring;
  readonly areaMm2: number;
  readonly centroid: Vec2;
  /**
   * Local feature scale of the target here, in mm — twice the mean distance
   * from the patch to the nearest edge of the silhouette.
   *
   * This is the blur budget driver: a patch deep inside a solid region has a
   * large feature size and tolerates a soft edge; a patch on a thin limb has a
   * small one and must stay sharp.
   */
  readonly featureSizeMm: number;
}

export interface DecomposeOptions {
  /** How many patches to aim for. The user's main aesthetic dial. */
  readonly count: number;
  /** Visible separation between neighbouring tiles, in mm. */
  readonly gapMm: number;
  readonly seed?: number;
  readonly relaxIterations?: number;
  /** Drop patches smaller than this, in mm². */
  readonly minAreaMm2?: number;
  /**
   * Exponent linking tile size to local feature size. `0` gives uniform tiles;
   * higher values make interior tiles larger and thin-feature tiles smaller.
   */
  readonly sizeVariation?: number;
  readonly contour?: ContourOptions;
}

const DEFAULT_RELAX_ITERATIONS = 8;
/**
 * Ceiling on the half-gap as a fraction of the local half-width of the target.
 * Keeps thin limbs continuous instead of dashing them into beads.
 */
const GAP_FEATURE_FRACTION = 0.25;
const DEFAULT_MIN_AREA_MM2 = 12;
/**
 * How strongly tile size follows local feature size.
 *
 * Off by default, on the evidence: grading cell size by distance-to-edge sounds
 * right but measures worse. Distance-to-edge is small at *every* boundary, so
 * it shrinks the rim tiles that define the silhouette while enlarging only the
 * deep interior — the opposite of what helps. Tried at exponent 4 on four
 * targets and it cost 10–15 points of IoU on each. Kept as a knob because it is
 * a real aesthetic choice, but the default is uniform.
 */
const DEFAULT_SIZE_VARIATION = 0;

/**
 * Seeds per unit area, as `1 / featureSize^k`.
 *
 * Broad interiors get few, large tiles — which keeps their shadows overlapping
 * instead of leaving a grid of bright seams — while thin limbs get many small
 * ones that can actually follow the shape. It is also simply what the reference
 * pieces look like: the tile sizes vary a lot.
 */
function seedDensity(mask: Mask, distance: Float32Array, exponent: number): Float32Array {
  const out = new Float32Array(mask.data.length);
  for (let i = 0; i < out.length; i++) {
    if (mask.data[i] !== 1) continue;
    const feature = Math.max(1, 2 * (distance[i] ?? 0));
    out[i] = 1 / Math.pow(feature, exponent);
  }
  return out;
}

/**
 * Scatter `count` seeds inside the mask using Mitchell's best-candidate
 * sampling: each new seed is the farthest of a handful of random candidates
 * from the seeds already placed. Cheap, and it gives Lloyd relaxation a head
 * start on even spacing.
 */
function seedPoints(
  spec: GridSpec,
  mask: Mask,
  count: number,
  rng: () => number,
  density: Float32Array,
): Vec2[] {
  const inside: number[] = [];
  for (let i = 0; i < mask.data.length; i++) if (mask.data[i] === 1) inside.push(i);
  if (inside.length === 0) return [];
  // Draw pixels in proportion to the seed density, so thin features get more
  // seeds — and therefore smaller tiles — than broad interiors.
  const cumulative = new Float64Array(inside.length);
  let running = 0;
  for (let i = 0; i < inside.length; i++) {
    running += density[inside[i] ?? 0] ?? 0;
    cumulative[i] = running;
  }
  const total = running;
  const pick = (): Vec2 => {
    let idx: number;
    if (total <= 0) {
      idx = inside[Math.floor(rng() * inside.length)] ?? 0;
    } else {
      const wanted = rng() * total;
      let lo = 0;
      let hi = inside.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if ((cumulative[mid] ?? 0) < wanted) lo = mid + 1;
        else hi = mid;
      }
      idx = inside[lo] ?? 0;
    }
    return pixelToWorld(spec, idx % mask.width, Math.floor(idx / mask.width));
  };
  const seeds: Vec2[] = [];
  const wanted = Math.max(1, Math.min(count, inside.length));
  for (let n = 0; n < wanted; n++) {
    if (seeds.length === 0) {
      seeds.push(pick());
      continue;
    }
    const candidates = Math.min(12, 4 + seeds.length);
    let best = pick();
    let bestDist = -1;
    for (let c = 0; c < candidates; c++) {
      const p = c === 0 ? best : pick();
      let nearest = Number.POSITIVE_INFINITY;
      for (const s of seeds) {
        const d = (s.x - p.x) ** 2 + (s.y - p.y) ** 2;
        if (d < nearest) nearest = d;
      }
      if (nearest > bestDist) {
        bestDist = nearest;
        best = p;
      }
    }
    seeds.push(best);
  }
  return seeds;
}

/**
 * One Lloyd step: move each seed to the density-weighted centroid of the pixels
 * it owns. Weighting is what makes the cells shrink over thin features and grow
 * across broad ones, instead of settling at one uniform size.
 */
function relax(
  spec: GridSpec,
  mask: Mask,
  seeds: readonly Vec2[],
  density: Float32Array,
): Vec2[] {
  const labels = nearestSeedLabels(spec, mask, seeds);
  const sumX = new Float64Array(seeds.length);
  const sumY = new Float64Array(seeds.length);
  const weights = new Float64Array(seeds.length);
  for (let y = 0; y < mask.height; y++) {
    for (let x = 0; x < mask.width; x++) {
      const idx = y * mask.width + x;
      const label = labels[idx] ?? -1;
      if (label < 0) continue;
      const weight = density[idx] ?? 0;
      const w = pixelToWorld(spec, x, y);
      sumX[label] = (sumX[label] ?? 0) + w.x * weight;
      sumY[label] = (sumY[label] ?? 0) + w.y * weight;
      weights[label] = (weights[label] ?? 0) + weight;
    }
  }
  return seeds.map((s, i) => {
    const total = weights[i] ?? 0;
    // A seed that lost every pixel keeps its position rather than jumping to
    // the origin; the next round usually gives it territory back.
    if (total <= 0) return s;
    return { x: (sumX[i] ?? 0) / total, y: (sumY[i] ?? 0) / total };
  });
}

/**
 * Distance, in pixels, from every pixel to the nearest boundary *between two
 * patches*. The silhouette's own outer edge is deliberately excluded, so the
 * gap opens up between neighbouring tiles without shrinking the picture.
 */
function distanceToPatchBorders(labels: Int32Array, width: number, height: number): Float32Array {
  const field = createMask(width, height);
  field.data.fill(1);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const label = labels[idx] ?? -1;
      if (label < 0) continue;
      const right = x + 1 < width ? labels[idx + 1] ?? -1 : -1;
      const down = y + 1 < height ? labels[idx + width] ?? -1 : -1;
      if ((right >= 0 && right !== label) || (down >= 0 && down !== label)) {
        field.data[idx] = 0;
        if (right >= 0 && right !== label) field.data[idx + 1] = 0;
        if (down >= 0 && down !== label) field.data[idx + width] = 0;
      }
    }
  }
  return distanceTransform(field).data;
}

export interface DecomposeResult {
  readonly patches: readonly Patch[];
  /**
   * Re-derive patch `index`'s outline with a different neighbour gap.
   *
   * The solver needs this because the gap it cares about is between the
   * physical *tiles*, and a tile is the patch divided by its own magnification
   * — which is not known until after the patches exist. So it decomposes with
   * no gap, picks each patch's height, then comes back here asking for a gap of
   * `clearance · m`, which divides down to exactly `clearance` on the tile.
   *
   * Only boundaries *between patches* are eroded; the silhouette's own outer
   * edge is never moved, so the picture keeps its full size.
   */
  readonly withGap: (index: number, gapMm: number) => Ring | null;
}

/**
 * Split `target` into patches.
 *
 * Patches are returned in wall coordinates and describe where each tile's
 * *shadow* should land. Turning them into tiles — choosing each one's height
 * and scaling it down accordingly — is the solver's job.
 */
export function decompose(
  spec: GridSpec,
  target: Mask,
  options: DecomposeOptions,
): DecomposeResult {
  const relaxIterations = options.relaxIterations ?? DEFAULT_RELAX_ITERATIONS;
  const minAreaMm2 = options.minAreaMm2 ?? DEFAULT_MIN_AREA_MM2;
  const rng = mulberry32(options.seed ?? 1);
  const mmPx = mmPerPixel(spec);

  const empty: DecomposeResult = { patches: [], withGap: () => null };
  if (countTrue(target) === 0) return empty;

  const targetDistance = distanceTransform(target).data;
  const density = seedDensity(target, targetDistance, options.sizeVariation ?? DEFAULT_SIZE_VARIATION);

  let seeds = seedPoints(spec, target, options.count, rng, density);
  if (seeds.length === 0) return empty;
  for (let i = 0; i < relaxIterations; i++) seeds = relax(spec, target, seeds, density);

  const labels = nearestSeedLabels(spec, target, seeds);
  const borderDistance = distanceToPatchBorders(labels, target.width, target.height);

  /** The pixels of one label, eroded away from its neighbours by `gapMm`. */
  const cellFor = (label: number, gapMm: number): Mask => {
    const cell = labelToMask(labels, label, target.width, target.height);
    const gapPx = Math.max(0, gapMm / mmPx) / 2;
    if (gapPx <= 0) return cell;
    for (let i = 0; i < cell.data.length; i++) {
      if (cell.data[i] !== 1) continue;
      // Narrow the gap on thin features. A 4 mm slot between tiles is invisible
      // across a broad chest and would destroy a 15 mm wing, so the gap is
      // capped at a fraction of the local half-width of the target.
      const localGap = Math.min(gapPx, GAP_FEATURE_FRACTION * (targetDistance[i] ?? 0));
      if ((borderDistance[i] ?? 0) <= localGap) cell.data[i] = 0;
    }
    return cell;
  };

  const patches: Patch[] = [];
  // Which label each surviving patch came from, so `withGap` can find it again.
  const labelOfPatch: number[] = [];
  for (let label = 0; label < seeds.length; label++) {
    const cell = cellFor(label, options.gapMm);
    const pixels = countTrue(cell);
    if (pixels === 0) continue;

    const ring = largestRing(spec, cell, options.contour);
    if (!ring) continue;
    const ringArea = area(ring);
    if (ringArea < minAreaMm2) continue;

    let distanceSum = 0;
    for (let i = 0; i < cell.data.length; i++) {
      if (cell.data[i] === 1) distanceSum += targetDistance[i] ?? 0;
    }
    patches.push({
      ring,
      areaMm2: ringArea,
      centroid: ringCentroid(ring),
      featureSizeMm: (2 * distanceSum * mmPx) / pixels,
    });
    labelOfPatch.push(label);
  }

  const withGap = (index: number, gapMm: number): Ring | null => {
    const label = labelOfPatch[index];
    if (label === undefined) return null;
    return largestRing(spec, cellFor(label, gapMm), options.contour);
  };

  return { patches, withGap };
}

/** Rasterise a set of patches back into a mask. Used by tests and metrics. */
export function patchesToMask(spec: GridSpec, patches: readonly Patch[]): Mask {
  const mask = createMask(spec.width, spec.height);
  for (const patch of patches) rasterizeRing(spec, patch.ring, mask);
  return mask;
}
