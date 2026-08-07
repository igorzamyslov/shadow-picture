/**
 * Fill the face-on silhouette with stones the picture does not need.
 *
 * Only half of `B` is reachable, and the half that is not is worth naming. A
 * stone standing on the board casts its own footprint at `m = 1`, so its shadow
 * *begins* where it stands: its base must start at its run's inner radius and
 * there is no choice about where it sits. Structural stones therefore cannot be
 * moved into an arbitrary silhouette.
 *
 * What is free is everything that costs the picture nothing. A stone whose
 * sweep lands entirely inside already-dark area adds no error, so it can go
 * wherever `B` wants it. That is the slack this module spends.
 *
 * `B` also has no inherent size or position — the user drew a shape, not a
 * placement — so its scale and offset are searched for the fit that the stones
 * already standing come closest to satisfying.
 */

import { area as ringArea, smooth } from './polygon';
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
import { heightForMagnification, magnificationAt, maxHeightAtRadius } from './scene';
import { type Piece, type Ring, type SceneConfig, type Vec2 } from './types';

export interface FillOptions {
  readonly scene: SceneConfig;
  readonly grid: GridSpec;
  /** The picture. A decorative stone's sweep must land inside this. */
  readonly target: Mask;
  /** The silhouette, in its own image coordinates. */
  readonly silhouette: Mask;
  readonly existing: readonly Piece[];
  readonly stoneMm: number;
  readonly gapMm: number;
  readonly minFeatureMm: number;
  readonly maxMagnification: number;
  readonly maxPieces?: number;
}

/** How much of a decorative stone's sweep may stray outside the picture. */
const SPILL_TOLERANCE = 0.05;
/** Height samples when checking a sweep. */
const SWEEP_SLICES = 6;
/** Scales tried when fitting the silhouette to the cluster. */
const SCALE_STEPS = [0.8, 0.95, 1.1, 1.3, 1.55, 1.85] as const;

function blobRing(centre: Vec2, radius: number, rng: () => number): Ring {
  const points: Vec2[] = [];
  const a1 = (rng() * 2 - 1) * 0.15;
  const b1 = (rng() * 2 - 1) * 0.15;
  const a2 = (rng() * 2 - 1) * 0.1;
  for (let i = 0; i < 12; i++) {
    const t = (2 * Math.PI * i) / 12;
    // Perturb inward only. An outward bulge exceeds the radius the clearance
    // was computed from, and the stone ends up intersecting its neighbour.
    const k = Math.min(1, Math.max(0.6, 1 + a1 * Math.cos(t) + b1 * Math.sin(t) + a2 * Math.cos(2 * t)));
    points.push({ x: centre.x + radius * k * Math.cos(t), y: centre.y + radius * k * Math.sin(t) });
  }
  return smooth(points, 2);
}

/** Paint the silhouette onto the grid at a given centre and scale. */
function project(
  grid: GridSpec,
  silhouette: Mask,
  centre: Vec2,
  widthMm: number,
): Mask {
  const out = createMask(grid.width, grid.height);
  const heightMm = (widthMm * silhouette.height) / silhouette.width;
  if (widthMm <= 0 || heightMm <= 0) return out;
  for (let py = 0; py < grid.height; py++) {
    for (let px = 0; px < grid.width; px++) {
      const w = pixelToWorld(grid, px, py);
      const u = (w.x - centre.x) / widthMm + 0.5;
      const v = 0.5 - (w.y - centre.y) / heightMm;
      if (u < 0 || u >= 1 || v < 0 || v >= 1) continue;
      const sx = Math.min(silhouette.width - 1, Math.floor(u * silhouette.width));
      const sy = Math.min(silhouette.height - 1, Math.floor(v * silhouette.height));
      if (silhouette.data[sy * silhouette.width + sx] === 1) out.data[py * grid.width + px] = 1;
    }
  }
  return out;
}

/**
 * Place the silhouette where the stones already standing fit it best.
 *
 * Scored by containment — what fraction of the existing footprints falls inside
 * — because those stones cannot move. Anything the search cannot satisfy has to
 * be made up by decorative stones, so the fewer left over the better.
 */
export function fitSilhouette(
  grid: GridSpec,
  silhouette: Mask,
  existing: readonly Piece[],
): Mask {
  const footprints = createMask(grid.width, grid.height);
  for (const piece of existing) rasterizeRing(grid, piece.base, footprints);
  const painted = countTrue(footprints);
  if (painted === 0 || countTrue(silhouette) === 0) {
    return createMask(grid.width, grid.height);
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const piece of existing) {
    for (const p of piece.base) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
  }
  const centre = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
  const span = Math.max(maxX - minX, maxY - minY);

  let best = createMask(grid.width, grid.height);
  let bestScore = -1;
  for (const scale of SCALE_STEPS) {
    const candidate = project(grid, silhouette, centre, span * scale);
    let inside = 0;
    for (let i = 0; i < footprints.data.length; i++) {
      if (footprints.data[i] === 1 && candidate.data[i] === 1) inside++;
    }
    // Containment, lightly penalised for a silhouette much larger than needed:
    // a huge one contains everything and asks for an absurd number of stones.
    const score = inside / painted - 0.12 * Math.max(0, scale - 1);
    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  return best;
}

/** Does a stone of this footprint, risen to `m`, keep its sweep inside the picture? */
function sweepFits(
  grid: GridSpec,
  axis: Vec2,
  base: Ring,
  m: number,
  target: Mask,
  scratch: Mask,
): boolean {
  scratch.data.fill(0);
  const steps = m <= 1.001 ? 0 : SWEEP_SLICES;
  for (let i = 0; i <= steps; i++) {
    const scale = 1 + ((m - 1) * i) / Math.max(1, steps);
    rasterizeRing(
      grid,
      base.map((p) => ({
        x: axis.x + scale * (p.x - axis.x),
        y: axis.y + scale * (p.y - axis.y),
      })),
      scratch,
    );
  }
  let swept = 0;
  let outside = 0;
  for (let i = 0; i < scratch.data.length; i++) {
    if (scratch.data[i] !== 1) continue;
    swept++;
    if (target.data[i] !== 1) outside++;
  }
  return swept > 0 && outside / swept <= SPILL_TOLERANCE;
}

/**
 * Add decorative stones over the parts of `projected` no stone covers yet.
 *
 * Greedy disc packing: repeatedly take the bare point furthest from anything
 * already placed and put a stone there, sized by how much room it has. Each one
 * rises as far as its sweep can while staying inside the picture; a stone that
 * cannot even stand flat without spilling is skipped rather than fudged.
 */
export function fillSilhouette(options: FillOptions, rng: () => number): Piece[] {
  const { scene, grid, target, existing, stoneMm, gapMm, minFeatureMm, maxMagnification } = options;
  const projected = options.silhouette;
  const maxPieces = options.maxPieces ?? 120;
  const axis: Vec2 = { x: scene.bulb.center.x, y: scene.bulb.center.y };
  const mmPx = mmPerPixel(grid);

  const occupied = createMask(grid.width, grid.height);
  for (const piece of existing) rasterizeRing(grid, piece.base, occupied);

  const scratch = createMask(grid.width, grid.height);
  const placed: Piece[] = [];
  let nextId = existing.reduce((max, p) => Math.max(max, p.id), -1) + 1;

  for (let iteration = 0; iteration < maxPieces; iteration++) {
    // Bare silhouette = wanted, minus what is already there and its clearance.
    const bare = createMask(grid.width, grid.height);
    for (let i = 0; i < bare.data.length; i++) {
      if (projected.data[i] === 1 && occupied.data[i] !== 1) bare.data[i] = 1;
    }
    if (countTrue(bare) === 0) break;

    // The roomiest bare spot, and how much room it has.
    const room = distanceTransform(bare).data;
    let bestIndex = -1;
    let bestRoom = 0;
    for (let i = 0; i < room.length; i++) {
      const r = room[i] ?? 0;
      if (r > bestRoom) {
        bestRoom = r;
        bestIndex = i;
      }
    }
    const radiusMm = bestRoom * mmPx - gapMm / 2;
    if (bestIndex < 0 || radiusMm * 2 < minFeatureMm * 2) break;

    const centre = pixelToWorld(grid, bestIndex % grid.width, Math.floor(bestIndex / grid.width));
    const base = blobRing(centre, Math.min(radiusMm, stoneMm / 2), rng);
    if (ringArea(base) < minFeatureMm * minFeatureMm) break;

    // Rise as far as the picture allows. Flat is the fallback, and even that
    // has to fit — a footprint outside the picture would show as a bright hole.
    const distance = Math.hypot(centre.x - axis.x, centre.y - axis.y);
    const ceiling = Math.min(
      maxMagnification,
      magnificationAt(scene.bulb.center.z, maxHeightAtRadius(scene, distance)),
    );
    let chosen = 0;
    for (let step = 6; step >= 0; step--) {
      const m = 1 + (ceiling - 1) * (step / 6);
      if (sweepFits(grid, axis, base, m, target, scratch)) {
        chosen = m;
        break;
      }
    }
    // Reserve the spot either way, so the search moves on instead of retrying.
    rasterizeRing(grid, blobRing(centre, Math.min(radiusMm, stoneMm / 2) + gapMm, rng), occupied);
    if (chosen === 0) continue;

    const top = Math.max(scene.minPieceHeight, heightForMagnification(scene.bulb.center.z, chosen));
    placed.push({
      id: nextId++,
      base,
      top,
      taper: 1 - 0.2 * rng(),
      lean: { x: 0, y: 0 },
      topMagnification: magnificationAt(scene.bulb.center.z, top),
      decorative: true,
    });
  }
  return placed;
}
