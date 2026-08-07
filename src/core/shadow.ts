/**
 * Soft-shadow simulation under a finite bulb.
 *
 * A piece stands on the board and occupies `z ∈ [0, top]`, so it blocks light
 * across a range of heights. Its shadow is the union of its cross-section
 * scaled from `m = 1` at the board up to `m_top` — a radial sweep outward from
 * its own footprint, not a single scaled copy. Sampling that sweep is what the
 * two renderers below do; they differ only in how the bulb's size is handled.
 *
 * - {@link renderSoftShadow} — the solver's inner loop. Slices are bucketed by
 *   their own penumbra radius and each bucket is convolved once with its disc.
 *   The convolution is exact for a uniform disc source (CONCEPT.md §2).
 * - {@link renderSampledShadow} — ground truth. Samples the bulb's disc and
 *   unions every slice per sample, so inter-piece occlusion is handled exactly.
 *
 * Both return a field where `0` is fully lit and `1` is fully shadowed.
 */

import { centroid, scaleAbout } from './polygon';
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
import { type Piece, type Ring, type SceneConfig, type Vec2 } from './types';

/** How many distinct blur radii the fast path quantises to. */
const DEFAULT_BLUR_BUCKETS = 8;
/** Height samples per piece. The slices overlap heavily, so this is plenty. */
const DEFAULT_SLICES = 10;
/** Source samples for the ground-truth path. 64 keeps banding below ~1.5 %. */
const DEFAULT_SOURCE_SAMPLES = 64;

/**
 * A piece's cross-section at height `z`, in world coordinates.
 *
 * The section is the base scaled about its own centroid toward `taper` and
 * shifted toward `lean`, both interpolated linearly with height.
 */
export function crossSectionAt(piece: Piece, z: number): Ring {
  if (piece.top <= 0) return piece.base;
  const t = Math.min(1, Math.max(0, z / piece.top));
  const scale = 1 + (piece.taper - 1) * t;
  const dx = piece.lean.x * t;
  const dy = piece.lean.y * t;
  const c = centroid(piece.base);
  return piece.base.map((p) => ({
    x: c.x + scale * (p.x - c.x) + dx,
    y: c.y + scale * (p.y - c.y) + dy,
  }));
}

/**
 * The shadow of one height slice, as seen from `from` (the bulb centre by
 * default). Returns `null` above the source plane, where no shadow is cast.
 */
export function sliceShadow(
  scene: SceneConfig,
  piece: Piece,
  z: number,
  from?: Vec2,
): { ring: Ring; magnification: number } | null {
  const m = magnificationAt(scene.bulb.center.z, z);
  if (!Number.isFinite(m) || m <= 0) return null;
  const origin = from ?? { x: scene.bulb.center.x, y: scene.bulb.center.y };
  return { ring: scaleAbout(crossSectionAt(piece, z), origin, m), magnification: m };
}

/** Every slice of every piece, flattened, with the blur each one earns. */
interface Slice {
  readonly ring: Ring;
  readonly blurMm: number;
}

function slicesFor(
  scene: SceneConfig,
  pieces: readonly Piece[],
  count: number,
  from?: Vec2,
): Slice[] {
  const out: Slice[] = [];
  for (const piece of pieces) {
    // A flat piece still blocks light: one slice at the board.
    const steps = piece.top <= 0 ? 0 : count;
    for (let s = 0; s <= steps; s++) {
      const z = steps === 0 ? 0 : (piece.top * s) / steps;
      const slice = sliceShadow(scene, piece, z, from);
      if (!slice) continue;
      out.push({
        ring: slice.ring,
        blurMm: penumbraRadius(scene.bulb.radius, slice.magnification),
      });
    }
  }
  return out;
}

function rasterizeSlices(spec: GridSpec, slices: readonly Slice[]): Mask {
  const mask = createMask(spec.width, spec.height);
  for (const slice of slices) rasterizeRing(spec, slice.ring, mask);
  return mask;
}

export interface SoftShadowOptions {
  readonly buckets?: number;
  readonly slices?: number;
}

export function renderSoftShadow(
  spec: GridSpec,
  scene: SceneConfig,
  pieces: readonly Piece[],
  options: SoftShadowOptions = {},
): Field {
  const out = createField(spec.width, spec.height);
  const slices = slicesFor(scene, pieces, options.slices ?? DEFAULT_SLICES);
  if (slices.length === 0) return out;

  const bucketCount = Math.max(1, options.buckets ?? DEFAULT_BLUR_BUCKETS);
  const mmPx = mmPerPixel(spec);
  let minR = Infinity;
  let maxR = -Infinity;
  for (const slice of slices) {
    if (slice.blurMm < minR) minR = slice.blurMm;
    if (slice.blurMm > maxR) maxR = slice.blurMm;
  }
  const span = maxR - minR;

  const groups = new Map<number, Slice[]>();
  for (const slice of slices) {
    const bucket =
      span < 1e-6
        ? 0
        : Math.min(bucketCount - 1, Math.floor(((slice.blurMm - minR) / span) * bucketCount));
    const list = groups.get(bucket);
    if (list) list.push(slice);
    else groups.set(bucket, [slice]);
  }

  // Accumulate transmittance so buckets combine as a product rather than a
  // clamped sum: lit = Π (1 - coverage_b).
  const transmittance = new Float32Array(out.data.length).fill(1);
  for (const group of groups.values()) {
    let sum = 0;
    for (const slice of group) sum += slice.blurMm;
    const radiusMm = sum / group.length;
    const blurred = discBlur(maskToField(rasterizeSlices(spec, group)), radiusMm / mmPx);
    for (let i = 0; i < transmittance.length; i++) {
      transmittance[i] =
        (transmittance[i] ?? 1) * (1 - Math.min(1, Math.max(0, blurred.data[i] ?? 0)));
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

export function renderSampledShadow(
  spec: GridSpec,
  scene: SceneConfig,
  pieces: readonly Piece[],
  samples: number = DEFAULT_SOURCE_SAMPLES,
  slices: number = DEFAULT_SLICES,
): Field {
  const out = createField(spec.width, spec.height);
  if (pieces.length === 0) return out;
  const points = bulbSamples(scene, samples);
  for (const point of points) {
    const mask = rasterizeSlices(spec, slicesFor(scene, pieces, slices, point));
    for (let i = 0; i < out.data.length; i++) {
      if (mask.data[i] === 1) out.data[i] = (out.data[i] ?? 0) + 1;
    }
  }
  const inv = 1 / points.length;
  for (let i = 0; i < out.data.length; i++) out.data[i] = (out.data[i] ?? 0) * inv;
  return out;
}

/** Footprints of every piece where they meet the board. */
export function footprintMask(spec: GridSpec, pieces: readonly Piece[]): Mask {
  const mask = createMask(spec.width, spec.height);
  for (const piece of pieces) rasterizeRing(spec, piece.base, mask);
  return mask;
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
 * `softIou` uses continuous min/max so partial shadow counts partially — a hard
 * threshold would hide exactly the blur this project has to manage. `contrast`
 * is the part that catches a technically-accurate but invisible result: a
 * picture blurred into uniform grey scores a fine IoU and a contrast near zero.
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
 * How much the unlit object gives away, in `[0, 1]`.
 *
 * The fraction of the shadow's area that the footprints sit on top of. A flat
 * plate cut to the target's shape scores 1 — the object *is* the picture. A
 * small cluster near the bulb throwing a large shadow scores near 0, which is
 * the whole point of building it this way.
 */
export function tellTaleScore(spec: GridSpec, pieces: readonly Piece[], shadow: Field): number {
  const footprints = footprintMask(spec, pieces);
  let shadowArea = 0;
  let overlap = 0;
  for (let i = 0; i < footprints.data.length; i++) {
    const s = Math.min(1, Math.max(0, shadow.data[i] ?? 0));
    shadowArea += s;
    if (footprints.data[i] === 1) overlap += s;
  }
  return shadowArea === 0 ? 0 : overlap / shadowArea;
}

/** Render a shadow field as greyscale RGBA, warm-tinted like a real bulb. */
export function shadowToRgba(
  shadow: Field,
  wallTint: readonly [number, number, number] = [242, 236, 226],
): Uint8ClampedArray {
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
