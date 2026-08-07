/**
 * Fill the face-on silhouette `B` with tiles that cost the picture nothing.
 *
 * A tile whose shadow lands entirely inside already-dark area adds no error to
 * the picture — it is free, as far as `A` is concerned. That is the slack this
 * pass spends: it looks for places in `B` that no tile covers yet, and hangs a
 * tile there at whatever height makes its shadow land safely inside `A`.
 *
 * A tile's face-on footprint does not depend on its height (the viewer sees it
 * orthographically), but its shadow scales by `m`. So the height is the only
 * free variable, and searching it is a one-dimensional scan.
 */

import { approximateMinFeature, area as ringArea, ringsOverlap, scaleAbout } from './polygon';
import { decompose } from './decompose';
import {
  type GridSpec,
  type Mask,
  countTrue,
  createMask,
  distanceTransform,
  mmPerPixel,
  pixelToWorld,
  rasterizeRing,
} from './raster';
import {
  heightForMagnification,
  magnificationBand,
  penumbraRadius,
  radiusFromAxis,
} from './scene';
import { type SceneConfig, type Tile } from './types';

/**
 * Map the silhouette image onto the region the tiles actually occupy.
 *
 * `B` describes what the cluster should look like, not what the wall should
 * look like — and the cluster is a fraction of the wall's size, sitting
 * wherever the bulb is. So `B` is fitted (aspect-preserving, contained) into
 * the structural tiles' own bounding box, grown by `marginMm` to leave the
 * silhouette a little room to breathe.
 */
export function projectSilhouette(
  grid: GridSpec,
  silhouette: Mask,
  tiles: readonly Tile[],
  marginMm = 0,
): Mask {
  const out = createMask(grid.width, grid.height);
  if (tiles.length === 0) return out;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const tile of tiles) {
    for (const p of tile.outline) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
  }
  minX -= marginMm;
  minY -= marginMm;
  maxX += marginMm;
  maxY += marginMm;
  const boxW = maxX - minX;
  const boxH = maxY - minY;
  if (boxW <= 0 || boxH <= 0) return out;

  // Contain: scale so the whole silhouette fits, centred in the box.
  const scale = Math.min(boxW / silhouette.width, boxH / silhouette.height);
  const drawW = silhouette.width * scale;
  const drawH = silhouette.height * scale;
  const originX = (minX + maxX) / 2 - drawW / 2;
  const originY = (minY + maxY) / 2 + drawH / 2; // world +y is up, image v is down

  for (let py = 0; py < grid.height; py++) {
    for (let px = 0; px < grid.width; px++) {
      const world = pixelToWorld(grid, px, py);
      const u = (world.x - originX) / drawW;
      const v = (originY - world.y) / drawH;
      if (u < 0 || u >= 1 || v < 0 || v >= 1) continue;
      const sx = Math.min(silhouette.width - 1, Math.floor(u * silhouette.width));
      const sy = Math.min(silhouette.height - 1, Math.floor(v * silhouette.height));
      if (silhouette.data[sy * silhouette.width + sx] === 1) out.data[py * grid.width + px] = 1;
    }
  }
  return out;
}

export interface FillOptions {
  readonly scene: SceneConfig;
  readonly grid: GridSpec;
  /** The picture. A decorative tile's shadow must land inside this. */
  readonly target: Mask;
  /** The face-on silhouette to fill. */
  readonly silhouette: Mask;
  readonly existing: readonly Tile[];
  readonly gapMm: number;
  readonly thicknessMm: number;
  readonly minFeatureMm: number;
  readonly blurBudgetMm: number;
  /** Cap on how many decorative tiles to add. */
  readonly maxTiles?: number;
  readonly seed?: number;
}

/** How many magnifications to try per candidate patch. */
const MAGNIFICATION_STEPS = 24;

/**
 * Can a tile with this footprint hang at this magnification without its shadow
 * — penumbra included — straying outside the target?
 *
 * `targetDistance` is the distance transform of the target, so the test is:
 * every shadow pixel must be at least its own penumbra radius away from the
 * target's edge.
 */
function shadowFitsInside(
  grid: GridSpec,
  scene: SceneConfig,
  footprint: readonly { x: number; y: number }[],
  m: number,
  targetDistance: Float32Array,
): boolean {
  const axis = { x: scene.bulb.center.x, y: scene.bulb.center.y };
  const mask = createMask(grid.width, grid.height);
  rasterizeRing(grid, scaleAbout(footprint, axis, m), mask);
  const needed = penumbraRadius(scene.bulb.radius, m) / mmPerPixel(grid);
  let any = false;
  for (let i = 0; i < mask.data.length; i++) {
    if (mask.data[i] !== 1) continue;
    any = true;
    if ((targetDistance[i] ?? 0) < needed) return false;
  }
  return any;
}

/**
 * Add decorative tiles until the silhouette is as full as it can get.
 *
 * Returns only the new tiles; ids continue from the existing set.
 */
export function fillSilhouette(options: FillOptions): Tile[] {
  const {
    scene,
    grid,
    target,
    silhouette,
    existing,
    gapMm,
    thicknessMm,
    minFeatureMm,
    blurBudgetMm,
  } = options;

  // What is still bare, after the tiles the picture already needs.
  const occupied = createMask(grid.width, grid.height);
  for (const tile of existing) rasterizeRing(grid, tile.outline, occupied);
  const gapPx = gapMm / mmPerPixel(grid);
  const bare = createMask(grid.width, grid.height);
  const occupiedDistance = distanceTransform(
    (() => {
      const inverted = createMask(grid.width, grid.height);
      for (let i = 0; i < inverted.data.length; i++) inverted.data[i] = occupied.data[i] === 1 ? 0 : 1;
      return inverted;
    })(),
  ).data;
  for (let i = 0; i < bare.data.length; i++) {
    // Keep clear of the tiles already placed, by the same gap used elsewhere.
    if (silhouette.data[i] === 1 && (occupiedDistance[i] ?? 0) > gapPx) bare.data[i] = 1;
  }
  if (countTrue(bare) === 0) return [];

  // Size the decorative patches like the tiles already in the scene, so the
  // cluster reads as one family of shapes rather than two.
  const meanArea =
    existing.length > 0
      ? existing.reduce((sum, t) => sum + ringArea(t.outline), 0) / existing.length
      : 400;
  const bareArea = countTrue(bare) * mmPerPixel(grid) ** 2;
  const wanted = Math.max(1, Math.min(options.maxTiles ?? 60, Math.round(bareArea / meanArea)));

  // Here the patch *is* the tile footprint — decorative tiles are placed
  // face-on, not scaled down — so the gap applies directly.
  const { patches } = decompose(grid, bare, {
    count: wanted,
    gapMm,
    ...(options.seed === undefined ? {} : { seed: options.seed + 977 }),
  });

  const band = magnificationBand(scene, blurBudgetMm);
  const targetDistance = distanceTransform(target).data;
  const keepOut = scene.bulb.radius + scene.bulbClearance;
  const placed: Tile[] = [];
  let nextId = existing.reduce((max, t) => Math.max(max, t.id), -1) + 1;

  for (const patch of patches) {
    // The footprint is fixed by B; only the height is free.
    if (radiusFromAxis(scene.bulb, patch.centroid) < keepOut) continue;
    if (approximateMinFeature(patch.ring) < minFeatureMm) continue;

    // Prefer the lowest workable height: shallower frame, less crowding round
    // the bulb, and the redundant shadow stays compact.
    let chosen: number | null = null;
    for (let step = 0; step <= MAGNIFICATION_STEPS; step++) {
      const m = band.min + ((band.max - band.min) * step) / MAGNIFICATION_STEPS;
      if (shadowFitsInside(grid, scene, patch.ring, m, targetDistance)) {
        chosen = m;
        break;
      }
    }
    if (chosen === null) continue;

    const tile: Tile = {
      id: nextId,
      outline: patch.ring,
      z: heightForMagnification(scene.bulb.center.z, chosen),
      thickness: thicknessMm,
      magnification: chosen,
      decorative: true,
    };
    // Never let a decorative tile intersect something structural.
    const clashes = [...existing, ...placed].some(
      (other) =>
        Math.abs(other.z - tile.z) < thicknessMm && ringsOverlap(other.outline, tile.outline),
    );
    if (clashes) continue;
    placed.push(tile);
    nextId++;
  }
  return placed;
}
