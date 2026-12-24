/**
 * The limits a size puts on a design: how compact the blocks may stand, how
 * tall they may be, and how high the lamp should hang.
 */

import { firstRunRadii, percentile } from './profile';
import { REFERENCE_BOARD_MM } from './scale';
import { DEFAULT_EMITTER_AXIAL_MM, DEFAULT_GLASS_DIAMETER_MM, LAMP_HEADROOM_MM, minLampHeight } from './scene';
import { type PieceLimit, type PolarProfile, type Scene } from './types';

/**
 * Median distance from the lamp to the picture's outline, mm: the
 * `pictureRadiusMm` of {@link clusterRange}. 0 when no ray from the lamp meets
 * the picture. Before the first solve, 0.3 × the longer board side is a fair
 * guess.
 */
export function pictureRadius(profile: PolarProfile): number {
  const radii: number[] = [];
  for (const v of firstRunRadii(profile)) if (!Number.isNaN(v)) radii.push(v);
  return radii.length > 0 ? percentile(radii, 50) : 0;
}

/** Tallest block that may be made here, mm: under the lamp by its headroom, and inside the printer. */
export function maxPieceHeight(scene: Scene, limit?: PieceLimit): number {
  // The hair keeps a block cut to exactly the limit from failing on rounding.
  return Math.min(scene.lamp.heightMm - LAMP_HEADROOM_MM, (limit?.height ?? Number.POSITIVE_INFINITY) - 0.05);
}

/**
 * The most blocks one design may have. On a small printer they cannot grow
 * with the picture, so their number goes with its area: a 10 m ceiling from a
 * 100 mm bed asked for over 5000, which nobody prints or places. This many are
 * worked out in about 3 s.
 */
export const MAX_BLOCKS = 1500;

/** The cluster sizes that work on a 400 mm picture with the standard bulb. */
const REFERENCE_CLUSTER_MIN = 0.45;
const REFERENCE_CLUSTER_MAX = 0.7;
/** A cluster larger than this hides the picture it casts. */
const CLUSTER_CEILING = 0.95;
/**
 * Penumbra over outline radius at ρ = 0.45 on the 400 mm picture (outline at
 * 120 mm, lamp at 40 mm, 8 × 4 mm glow): the blur a compact cluster may have.
 */
const MAX_RELATIVE_BLUR = (8 / 120 + 4 / 40) * (1 / REFERENCE_CLUSTER_MIN - 1);
/**
 * Tallest rim block that stands, over its distance from the lamp. Blocks are
 * scaled to the cluster and may be 3 × as tall as they are wide, so a cluster
 * of radius r is good for blocks of about this times r.
 */
const HEIGHT_PER_RADIUS = 0.57;
/** Rim blocks reach in to about this share of ρ·b, where they are tallest. */
export const RIM_INNER = 0.9;

/**
 * How much smaller than usual a cluster of size ρ is, 1 from the smallest that
 * works at 400 mm up. What fills or images the cluster shrinks with it.
 */
export function compactness(rho: number): number {
  return Math.min(1, rho / REFERENCE_CLUSTER_MIN);
}

/** Smallest ρ at which rim blocks are no taller than `heightMm`. */
export function clusterForHeight(lampHeightMm: number, heightMm: number): number {
  return Math.max(0, (1 - heightMm / lampHeightMm) / RIM_INNER);
}

/**
 * The cluster sizes ρ that work for a picture whose outline is
 * `pictureRadiusMm` from the lamp (see {@link pictureRadius}), under this lamp
 * and, when given, on this printer.
 *
 * On a big picture the bulb's blur is relatively small, so the blocks may
 * stand far closer round the lamp than on a small one. `min` is where the
 * first of these gives out: the blur grows past what it is at 0.45 on a 400 mm
 * picture; blocks tall enough to reach the outline are too slender to stand;
 * they touch the clearance round the glass; they no longer fit under the lamp
 * or in the printer. Only the last can push it above 0.45 (and `max` with it).
 * `solve` brings a cluster size outside the range to its nearer end.
 */
export function clusterRange(scene: Scene, pictureRadiusMm: number, maxPieceMm?: PieceLimit): { min: number; max: number } {
  const { heightMm: lz, glassDiameterMm, emitterLateralMm, emitterAxialMm } = scene.lamp;
  const b = pictureRadiusMm;
  let min = REFERENCE_CLUSTER_MIN;
  if (b > 0) {
    const blur = 1 / (1 + MAX_RELATIVE_BLUR / Math.max(emitterLateralMm / b + emitterAxialMm / lz, 1e-9));
    const slender = lz / (lz + HEIGHT_PER_RADIUS * b);
    // The room `lampGate` asks for round the glass.
    const glass = (glassDiameterMm / 2 + 14) / b;
    min = Math.min(min, Math.max(blur, slender, glass));
  }
  min = Math.min(CLUSTER_CEILING, Math.max(min, clusterForHeight(lz, maxPieceHeight(scene, maxPieceMm))));
  return { min, max: Math.max(REFERENCE_CLUSTER_MAX, min) };
}

/** Where on the compact–spread dial the usual cluster sits. */
export const USUAL_CLUSTER_POSITION = 0.4;
/** The usual cluster over the least one, as at 400 mm: 0.55 against 0.45. */
const USUAL_OVER_LEAST = 0.55 / REFERENCE_CLUSTER_MIN;

/**
 * The cluster size at a place on the dial, 0 the most compact and 1 the most
 * spread that `range` allows.
 *
 * Even steps at 400 mm. On a larger picture the range reaches much further
 * down, and what the blocks cost goes with their cluster (at 10 m the head
 * takes 15 kg at the least one and 93 kg at 0.55) while the match does not
 * change, so the dial is bent: its usual place stays the same fifth above the
 * least at every size, and the dear end is left to whoever turns it up.
 */
export function clusterAt(
  range: { readonly min: number; readonly max: number },
  position: number,
): number {
  const { min, max } = range;
  if (!(max > min)) return min;
  const p = Math.min(1, Math.max(0, position));
  const usual = Math.min((USUAL_OVER_LEAST - 1) * min, USUAL_CLUSTER_POSITION * (max - min));
  const bend = Math.log(usual / (max - min)) / Math.log(USUAL_CLUSTER_POSITION);
  return min + (max - min) * p ** bend;
}

const USUAL_MOSAIC = 0.65;
/** Under this a silhouette is so small in its picture that its few blocks leave light through the outline. */
const LEAST_MOSAIC = 0.35;

/**
 * How large to fit a silhouette in its picture: 0.65 at 400 mm, less on a
 * larger picture as the blocks may stand closer (`leastCluster` is the `min` of
 * {@link clusterRange}).
 */
export function mosaicClusterFor(leastCluster: number): number {
  const size = USUAL_MOSAIC * (leastCluster / REFERENCE_CLUSTER_MIN);
  // To three places: the range is worked out, and 0.65 must not become 0.64999.
  return Math.min(USUAL_MOSAIC, Math.max(LEAST_MOSAIC, Math.round(size * 1000) / 1000));
}

/** Lamp height of the reference 400 mm board, mm. */
const REFERENCE_LAMP_MM = 40;
/** The tallest block a solve makes stands up to this share of the lamp's height (steep parts of the outline). */
export const TALLEST_SHARE = 0.83;

/**
 * A good lamp height for a board this long, whole mm: how far the glowing part
 * of a standard bulb (45 mm glass, 8 × 4 mm glow) stands off the board, or
 * hangs below the ceiling. With `bedHeightMm` the blocks it asks for fit the
 * printer too.
 *
 * Measured from 400 mm to 10 m the match hardly depends on the height (within
 * 1 % from 40 mm to over 200 mm), so the rest decides. A low lamp needs low
 * blocks and little plastic but blurs more; a high one needs tall blocks,
 * which cannot stand slim. Both limits on how close the blocks may gather
 * ({@link clusterRange}) meet at a height that grows with the square root of
 * the size, which is this one.
 */
export function suggestLampHeight(boardLongMm: number, bedHeightMm = Number.POSITIVE_INFINITY): number {
  const lowest = Math.ceil(minLampHeight(DEFAULT_GLASS_DIAMETER_MM, DEFAULT_EMITTER_AXIAL_MM));
  const best = REFERENCE_LAMP_MM * Math.sqrt(Math.max(0, boardLongMm) / REFERENCE_BOARD_MM);
  return Math.max(lowest, Math.floor(Math.min(Math.round(best), bedHeightMm / TALLEST_SHARE)));
}
