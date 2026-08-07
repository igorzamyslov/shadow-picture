/**
 * Soft-shadow simulation under a finite bulb.
 *
 * Two paths that must agree:
 *
 * - {@link renderSoftShadow} — the solver's inner loop. Tiles are bucketed by
 *   blur radius, each bucket's hard shadows are unioned and then convolved once
 *   with its disc. Exact for abutting tiles that share a bucket, which is the
 *   common case since neighbouring patches get similar feature sizes.
 * - {@link renderSampledShadow} — ground truth. Samples the bulb's disc and
 *   unions every tile's hard shadow per sample, so inter-tile occlusion is
 *   handled exactly. Slower; used for validation and the final render.
 *
 * Both return a field where `0` is fully lit and `1` is fully shadowed.
 */

import { convexHull, scaleAbout } from './polygon';
import {
  type Field,
  type GridSpec,
  type Mask,
  createField,
  createMask,
  discBlur,
  maskToField,
  mmPerPixel,
  rasterizeRing,
} from './raster';
import { magnificationAt, penumbraRadius } from './scene';
import { type Ring, type SceneConfig, type Standoff, type Tile, type Vec2 } from './types';

/** How many distinct blur radii the fast path quantises to. */
const DEFAULT_BLUR_BUCKETS = 6;
/** Source samples for the ground-truth path. 64 keeps banding below ~1.5 %. */
const DEFAULT_SOURCE_SAMPLES = 64;

/**
 * The two rings a tile's prism casts: its front face (nearer the bulb) and its
 * back face. Their union is the prism's silhouette from the bulb centre.
 */
export function tileShadowRings(scene: SceneConfig, tile: Tile, from?: Vec2): readonly Ring[] {
  const bulbZ = scene.bulb.center.z;
  const origin = from ?? { x: scene.bulb.center.x, y: scene.bulb.center.y };
  const half = tile.thickness / 2;
  const rings: Ring[] = [];
  for (const z of [tile.z + half, tile.z - half]) {
    const m = magnificationAt(bulbZ, z);
    if (!Number.isFinite(m) || m <= 0) continue;
    rings.push(scaleAbout(tile.outline, origin, m));
  }
  return rings;
}

/** Points on a circle, for building peg silhouettes. */
function circlePoints(center: Vec2, radius: number, segments: number): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < segments; i++) {
    const t = (2 * Math.PI * i) / segments;
    out.push({ x: center.x + radius * Math.cos(t), y: center.y + radius * Math.sin(t) });
  }
  return out;
}

/**
 * The silhouette a perpendicular peg casts: the convex hull of the discs its
 * two ends project to.
 *
 * A vertical cylinder's projected centre and radius both scale linearly in `m`
 * along its length, so the swept shadow is exactly the hull of the end discs —
 * a tapered radial streak running outward from the peg's own position to the
 * tile it holds.
 */
export function standoffShadowRing(
  scene: SceneConfig,
  standoff: Standoff,
  topZ: number,
  from?: Vec2,
): Ring | null {
  const bulbZ = scene.bulb.center.z;
  const origin = from ?? { x: scene.bulb.center.x, y: scene.bulb.center.y };
  const mTop = magnificationAt(bulbZ, topZ);
  if (!Number.isFinite(mTop) || mTop <= 0) return null;
  const radius = standoff.diameter / 2;
  const base = circlePoints(standoff.wallPoint, radius, 12);
  const tipCenter = {
    x: origin.x + mTop * (standoff.wallPoint.x - origin.x),
    y: origin.y + mTop * (standoff.wallPoint.y - origin.y),
  };
  const tip = circlePoints(tipCenter, radius * mTop, 12);
  return convexHull([...base, ...tip]);
}

/**
 * Everything that blocks light, flattened to rings plus the blur each one gets.
 *
 * Treating tiles and pegs uniformly means the bucketing and the ground-truth
 * path share one code path, so the peg shadows can never silently diverge
 * between the two.
 */
interface Occluder {
  readonly rings: readonly Ring[];
  /** Penumbra radius on the wall, in mm. */
  readonly blurMm: number;
}

function occludersFor(
  scene: SceneConfig,
  tiles: readonly Tile[],
  standoffs: readonly Standoff[],
  from?: Vec2,
): Occluder[] {
  const byId = new Map(tiles.map((t) => [t.id, t]));
  const out: Occluder[] = tiles.map((tile) => ({
    rings: tileShadowRings(scene, tile, from),
    blurMm: penumbraRadius(scene.bulb.radius, tile.magnification),
  }));
  for (const standoff of standoffs) {
    const tile = byId.get(standoff.tileId);
    if (!tile) continue;
    const topZ = tile.z - tile.thickness / 2;
    const ring = standoffShadowRing(scene, standoff, topZ, from);
    if (!ring) continue;
    // A peg spans z from 0 to its tile, so its magnification — and therefore
    // its blur — averages to roughly half the tile's along its length.
    out.push({
      rings: [ring],
      blurMm: penumbraRadius(scene.bulb.radius, 1 + (tile.magnification - 1) / 2),
    });
  }
  return out;
}

/** Hard shadow of every occluder, unioned, as seen from a single source point. */
function hardShadowMask(spec: GridSpec, occluders: readonly Occluder[]): Mask {
  const mask = createMask(spec.width, spec.height);
  for (const occluder of occluders) {
    for (const ring of occluder.rings) rasterizeRing(spec, ring, mask);
  }
  return mask;
}

export interface SoftShadowOptions {
  /** Distinct blur radii to quantise to. More buckets, more convolutions. */
  readonly buckets?: number;
}

/**
 * Fast soft shadow.
 *
 * Tiles are grouped by their own penumbra radius `(m - 1)·R_bulb`; each group's
 * unioned hard shadow is blurred once. Groups are combined probabilistically,
 * which is exact wherever only one group contributes and errs slightly dark
 * where two overlap.
 */
export function renderSoftShadow(
  spec: GridSpec,
  scene: SceneConfig,
  tiles: readonly Tile[],
  standoffs: readonly Standoff[] = [],
  options: SoftShadowOptions = {},
): Field {
  const out = createField(spec.width, spec.height);
  const occluders = occludersFor(scene, tiles, standoffs);
  if (occluders.length === 0) return out;

  const bucketCount = Math.max(1, options.buckets ?? DEFAULT_BLUR_BUCKETS);
  const mmPx = mmPerPixel(spec);
  const radii = occluders.map((o) => o.blurMm);
  const minR = Math.min(...radii);
  const span = Math.max(...radii) - minR;

  const groups = new Map<number, Occluder[]>();
  for (const occluder of occluders) {
    const bucket =
      span < 1e-6
        ? 0
        : Math.min(bucketCount - 1, Math.floor(((occluder.blurMm - minR) / span) * bucketCount));
    const list = groups.get(bucket);
    if (list) list.push(occluder);
    else groups.set(bucket, [occluder]);
  }

  // Accumulate transmittance, so combining groups is a product rather than a
  // clamped sum: lit = Π (1 - coverage_g).
  const transmittance = new Float32Array(out.data.length).fill(1);
  for (const group of groups.values()) {
    // Use the group's mean radius rather than the bucket edge, so a bucket
    // holding a narrow range reproduces it almost exactly.
    let sum = 0;
    for (const occluder of group) sum += occluder.blurMm;
    const radiusMm = sum / group.length;
    const blurred = discBlur(maskToField(hardShadowMask(spec, group)), radiusMm / mmPx);
    for (let i = 0; i < transmittance.length; i++) {
      transmittance[i] = (transmittance[i] ?? 1) * (1 - Math.min(1, Math.max(0, blurred.data[i] ?? 0)));
    }
  }
  for (let i = 0; i < out.data.length; i++) out.data[i] = 1 - (transmittance[i] ?? 1);
  return out;
}

/**
 * Sample points on the bulb's disc as seen from the wall.
 *
 * A sunflower (Vogel) spiral: equal-area, low-discrepancy, and deterministic,
 * so renders are reproducible.
 */
export function bulbSamples(scene: SceneConfig, count: number): Vec2[] {
  const n = Math.max(1, count);
  if (n === 1) return [{ x: scene.bulb.center.x, y: scene.bulb.center.y }];
  const golden = Math.PI * (3 - Math.sqrt(5));
  const out: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const r = scene.bulb.radius * Math.sqrt((i + 0.5) / n);
    const theta = i * golden;
    out.push({
      x: scene.bulb.center.x + r * Math.cos(theta),
      y: scene.bulb.center.y + r * Math.sin(theta),
    });
  }
  return out;
}

/**
 * Ground-truth soft shadow: average the hard shadow over samples of the bulb's
 * disc. Inter-tile occlusion is exact because each sample unions all tiles
 * before being accumulated.
 */
export function renderSampledShadow(
  spec: GridSpec,
  scene: SceneConfig,
  tiles: readonly Tile[],
  standoffs: readonly Standoff[] = [],
  samples: number = DEFAULT_SOURCE_SAMPLES,
): Field {
  const out = createField(spec.width, spec.height);
  if (tiles.length === 0) return out;
  const points = bulbSamples(scene, samples);
  for (const point of points) {
    const mask = hardShadowMask(spec, occludersFor(scene, tiles, standoffs, point));
    for (let i = 0; i < out.data.length; i++) {
      if (mask.data[i] === 1) out.data[i] = (out.data[i] ?? 0) + 1;
    }
  }
  const inv = 1 / points.length;
  for (let i = 0; i < out.data.length; i++) out.data[i] = (out.data[i] ?? 0) * inv;
  return out;
}

export interface ShadowMetrics {
  readonly softIou: number;
  readonly coverage: number;
  readonly precision: number;
  readonly contrast: number;
}

/** Illumination below this counts as "in shadow" for coverage and precision. */
const SHADOW_THRESHOLD = 0.5;

/**
 * Score a rendered shadow against the target.
 *
 * `softIou` uses continuous min/max so partial shadow counts partially — a
 * hard threshold would hide exactly the blur this project has to manage.
 * `contrast` is the part that catches a technically-accurate but invisible
 * result: a picture blurred into uniform grey scores a fine IoU and a contrast
 * near zero.
 */
export function shadowMetrics(shadow: Field, target: Mask): ShadowMetrics {
  if (shadow.width !== target.width || shadow.height !== target.height) {
    throw new Error('shadow and target must share a pixel layout');
  }
  let intersection = 0;
  let union = 0;
  let targetCount = 0;
  let shadowCount = 0;
  let hits = 0;
  let insideSum = 0;
  let outsideSum = 0;
  let outsideCount = 0;
  for (let i = 0; i < target.data.length; i++) {
    const s = Math.min(1, Math.max(0, shadow.data[i] ?? 0));
    const t = target.data[i] === 1 ? 1 : 0;
    intersection += Math.min(s, t);
    union += Math.max(s, t);
    if (t === 1) {
      targetCount++;
      insideSum += s;
      if (s >= SHADOW_THRESHOLD) hits++;
    } else {
      outsideCount++;
      outsideSum += s;
    }
    if (s >= SHADOW_THRESHOLD) shadowCount++;
  }
  return {
    softIou: union === 0 ? 1 : intersection / union,
    coverage: targetCount === 0 ? 1 : hits / targetCount,
    precision: shadowCount === 0 ? 1 : hits / shadowCount,
    contrast:
      targetCount === 0 || outsideCount === 0
        ? 0
        : insideSum / targetCount - outsideSum / outsideCount,
  };
}

/**
 * Render a shadow field as greyscale RGBA, warm-tinted like a real bulb.
 * Used by the preview and by the diagnostic renders in `tools/`.
 */
export function shadowToRgba(shadow: Field, wallTint: readonly [number, number, number] = [242, 236, 226]): Uint8ClampedArray {
  const out = new Uint8ClampedArray(shadow.data.length * 4);
  const [r, g, b] = wallTint;
  for (let i = 0; i < shadow.data.length; i++) {
    const lit = 1 - Math.min(1, Math.max(0, shadow.data[i] ?? 0));
    // Shadowed areas keep a little ambient bounce rather than going pure black.
    const k = 0.12 + 0.88 * lit;
    out[i * 4] = r * k;
    out[i * 4 + 1] = g * k;
    out[i * 4 + 2] = b * k;
    out[i * 4 + 3] = 255;
  }
  return out;
}
