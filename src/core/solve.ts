/**
 * The solver: turn a target picture into a set of physical tiles.
 *
 * The inverse problem is easy in this model, which is the whole point of it.
 * A tile at magnification `m` casts its own outline scaled by `m`, so to make a
 * patch of shadow you take the patch, divide it by `m`, and hang it there.
 * Every patch is therefore satisfiable *exactly*; the only real question is
 * which `m` to pick, and that is a trade between three things:
 *
 *   material  ∝ 1/m²        cheaper high up
 *   blur      ∝ (m − 1)     sharper low down
 *   clearance               a tile cannot be inside the bulb
 *
 * The blur budget is set per patch from the local feature size of the target,
 * so thin limbs stay low and sharp while solid interiors ride high and cheap.
 * That is also what makes the heights vary organically, which is what the
 * reference pieces look like.
 */

import { type Patch, decompose } from './decompose';
import { fillSilhouette, projectSilhouette } from './fill';
import { insetRing } from './mesh';
import {
  approximateMinFeature,
  area as ringArea,
  boundingCircle,
  centroid as ringCentroid,
  ringsOverlap,
  scaleAbout,
} from './polygon';
import {
  type Field,
  type GridSpec,
  type Mask,
  countTrue,
  createMask,
  distanceTransform,
  mmPerPixel,
  pixelToWorld,
  rasterizeRing,
  worldToPixel,
} from './raster';
import {
  DEFAULT_BLUR_BUDGET_MM,
  heightForMagnification,
  magnificationAt,
  magnificationBand,
  penumbraRadius,
  radiusFromAxis,
  unshadeableRadius,
} from './scene';
import { renderSoftShadow, shadowMetrics, tileShadowRings } from './shadow';
import { type Assembly, type Ring, type SceneConfig, type Standoff, type Tile, type Vec2 } from './types';

export interface SolveOptions {
  readonly scene: SceneConfig;
  readonly grid: GridSpec;
  /** The picture the shadow should form. */
  readonly target: Mask;
  /** Optional face-on silhouette the tile cluster should fill. */
  readonly silhouette?: Mask;
  readonly tileCount?: number;
  /** Physical separation between neighbouring tiles, in mm. */
  readonly gapMm?: number;
  /** Softest shadow edge the user accepts, in mm on the wall. */
  readonly blurBudgetMm?: number;
  readonly thicknessMm?: number;
  /** Smallest printable feature, from the nozzle. */
  readonly minFeatureMm?: number;
  readonly rodDiameterMm?: number;
  /** How deep each peg sits in the backboard hole. */
  readonly insertDepthMm?: number;
  readonly seed?: number;
  /** Leakage-driven refinement rounds. Two is plenty. */
  readonly refineIterations?: number;
}

export const DEFAULT_THICKNESS_MM = 4;
export const DEFAULT_MIN_FEATURE_MM = 2.5;
export const DEFAULT_ROD_DIAMETER_MM = 3;
export const DEFAULT_INSERT_DEPTH_MM = 6;
export const DEFAULT_TILE_COUNT = 55;
export const DEFAULT_GAP_MM = 2;

/**
 * How much of a local feature the blur may eat. At 0.6 a 10 mm-wide limb is
 * allowed a 6 mm edge ramp, which still reads as a limb.
 */
const BLUR_FEATURE_FRACTION = 0.6;
/** A tile whose blurred shadow leaks more than this outside the target is lowered. */
const LEAK_TOLERANCE = 0.22;
/** A tile leaving more than this much of the target around it lit is raised. */
const MISS_TOLERANCE = 0.12;
/** How hard each round pulls a leaking tile down, or pushes a missing one up. */
const LEAK_STEP = 0.75;
const RAISE_STEP = 1.35;
/** Drop a tile whose shadow is this fraction hidden behind tiles in front of it. */
const OCCLUSION_DROP = 0.95;
/** How far past its own shadow a tile looks when measuring missed coverage. */
const NEIGHBOURHOOD_SCALE = 1.4;

/**
 * What the refinement loop maximises.
 *
 * IoU alone rewards a washed-out blur that technically overlaps the target, so
 * contrast — how much darker the picture is than its surroundings — carries
 * equal weight. A result nobody can make out is not a better result.
 */
function objectiveScore(metrics: { softIou: number; contrast: number }): number {
  return metrics.softIou + metrics.contrast;
}

interface Candidate {
  readonly patch: Patch;
  m: number;
  readonly maxM: number;
  readonly minM: number;
  /** Re-cut this patch with a given shadow-plane gap. See `DecomposeResult`. */
  readonly withGap: (gapMm: number) => Ring | null;
}

/**
 * The magnification band available to one patch, after the geometric limits
 * that apply to it specifically.
 */
function patchBand(
  scene: SceneConfig,
  patch: Patch,
  global: { min: number; max: number },
  minFeatureMm: number,
): { min: number; max: number } | null {
  const keepOut = scene.bulb.radius + scene.bulbClearance;
  // Every point of the tile sits at its patch radius over m, so the constraint
  // is set by the patch's *nearest* point to the axis. Using the centroid here
  // let tiles reach inward past the bulb and foul the glass.
  let rho = Number.POSITIVE_INFINITY;
  for (const p of patch.ring) rho = Math.min(rho, radiusFromAxis(scene.bulb, p));
  const byClearance = rho / keepOut;
  // Scaling down by m must not take the tile below the nozzle's limit.
  const feature = approximateMinFeature(patch.ring);
  const byFeature = feature > 0 ? feature / minFeatureMm : global.max;
  const max = Math.min(global.max, byClearance, byFeature);
  // Only genuine impossibilities drop a patch: no height clears the bulb, or
  // the tile would be finer than the nozzle can print at any height.
  if (max < global.min) return null;
  return { min: global.min, max };
}

/**
 * The starting magnification for a patch, before measurement refines it.
 *
 * Blur grows as `(m − 1)`, so a patch drawing a thin feature has to stay low
 * while one deep inside a solid region can ride high and cheap. This is only a
 * starting point: the refinement loop below moves it based on what the shadow
 * actually does.
 */
function preferredMagnification(
  scene: SceneConfig,
  patch: Patch,
  band: { min: number; max: number },
  blurBudgetMm: number,
): number {
  const allowedBlur = Math.min(blurBudgetMm, BLUR_FEATURE_FRACTION * patch.featureSizeMm);
  const byBlur = 1 + allowedBlur / (2 * scene.bulb.radius);
  return Math.max(band.min, Math.min(band.max, byBlur));
}

/**
 * A candidate's outline, as the physical tile.
 *
 * The clearance the user asks for is between the physical pieces, so the patch
 * is re-cut with a shadow-plane gap of `clearance · m` and then divided by `m`
 * — which lands the tiles exactly `clearance` apart whatever their height.
 *
 * Doing it this way rather than insetting the finished tile matters twice over.
 * The re-cut only erodes boundaries *between* patches, so the picture keeps its
 * full outer size; and the gap scales with `m`, so the low-magnification tiles
 * that draw thin features give up almost no shadow.
 */
function tileOutline(scene: SceneConfig, candidate: Candidate, clearanceMm: number): Ring {
  const axis = { x: scene.bulb.center.x, y: scene.bulb.center.y };
  const source =
    clearanceMm > 0
      ? candidate.withGap(clearanceMm * candidate.m) ?? candidate.patch.ring
      : candidate.patch.ring;
  return scaleAbout(source, axis, 1 / candidate.m);
}

/** Build the tile a candidate currently describes. */
function makeTile(
  scene: SceneConfig,
  candidate: Candidate,
  id: number,
  thickness: number,
  clearanceMm: number,
): Tile {
  return {
    id,
    outline: tileOutline(scene, candidate, clearanceMm),
    z: heightForMagnification(scene.bulb.center.z, candidate.m),
    thickness,
    magnification: candidate.m,
    decorative: false,
  };
}

/**
 * Nudge magnifications until no two tiles physically intersect.
 *
 * Collisions are rare by construction — two tiles can only touch if their
 * heights are within one thickness of each other, and tiles at similar heights
 * came from a partition of the target, so they tile rather than overlap. The
 * pass exists because "rare" is not "never" and a colliding pair cannot be
 * built.
 */
function resolveCollisions(
  scene: SceneConfig,
  candidates: Candidate[],
  thickness: number,
  clearanceMm: number,
): number {
  const axis = { x: scene.bulb.center.x, y: scene.bulb.center.y };
  // Patches partition the target, so their un-gapped tiles touch by
  // construction and every neighbour would read as a collision. Approximate the
  // real gapped tile with a cheap bisector inset instead — the exact re-cut is
  // a full-grid erosion and would run once per probe.
  const outlineOf = (c: Candidate): Ring => {
    const scaled = scaleAbout(c.patch.ring, axis, 1 / c.m);
    return clearanceMm > 0 ? insetRing(scaled, clearanceMm / 2) ?? scaled : scaled;
  };
  const zOf = (c: Candidate): number => heightForMagnification(scene.bulb.center.z, c.m);

  // Outermost first: those tiles have the least freedom, so they get to keep
  // their preferred height.
  const order = [...candidates].sort(
    (a, b) =>
      radiusFromAxis(scene.bulb, b.patch.centroid) - radiusFromAxis(scene.bulb, a.patch.centroid),
  );
  const placed: { outline: readonly Vec2[]; z: number }[] = [];
  let moved = 0;

  for (const candidate of order) {
    const collides = (m: number): boolean => {
      const probe = { ...candidate, m };
      const outline = outlineOf(probe);
      const z = zOf(probe);
      for (const other of placed) {
        if (Math.abs(other.z - z) >= thickness) continue;
        if (ringsOverlap(outline, other.outline)) return true;
      }
      return false;
    };
    if (collides(candidate.m)) {
      // Walk outward from the preferred value in both directions.
      const span = candidate.maxM - candidate.minM;
      const step = Math.max(1e-3, span / 24);
      let found = false;
      for (let d = step; d <= span && !found; d += step) {
        for (const m of [candidate.m + d, candidate.m - d]) {
          if (m < candidate.minM || m > candidate.maxM) continue;
          if (!collides(m)) {
            candidate.m = m;
            found = true;
            moved++;
            break;
          }
        }
      }
    }
    placed.push({ outline: outlineOf(candidate), z: zOf(candidate) });
  }
  return moved;
}

interface TileSignal {
  /** Fraction of this tile's shadow that spills past the edge it draws. */
  readonly leak: number;
  /** Fraction of the target around this tile that is still lit. */
  readonly miss: number;
}

/**
 * The two measurements the refinement loop balances.
 *
 * They pull in opposite directions, and both are real. Raising a tile spreads
 * its penumbra: that *closes the seams* between neighbouring tiles, which is
 * the main source of missing coverage — a razor-sharp layout leaves every gap
 * as a visible bright line. But it also spills shadow past the edge the tile
 * was meant to draw. Measuring both beats any closed-form guess; an earlier
 * attempt to predict the trade from patch geometry alone scored worse than
 * doing nothing.
 */
function tileSignals(
  grid: GridSpec,
  scene: SceneConfig,
  tiles: readonly Tile[],
  target: Mask,
  targetDistance: Float32Array,
  shadow: Field,
): TileSignal[] {
  const mmPx = mmPerPixel(grid);
  return tiles.map((tile) => {
    const rings = tileShadowRings(scene, tile);
    const mask = createMask(grid.width, grid.height);
    for (const ring of rings) rasterizeRing(grid, ring, mask);
    const blurPx = penumbraRadius(scene.bulb.radius, tile.magnification) / mmPx;
    // Look a little beyond the hard shadow: the seams live just outside it.
    // Scaling the ring about its own centre costs O(vertices); a morphological
    // dilation would be a full-grid distance transform, and this runs once per
    // tile per refinement round.
    const neighbourhood = createMask(grid.width, grid.height);
    for (const ring of rings) {
      rasterizeRing(grid, scaleAbout(ring, ringCentroid(ring), NEIGHBOURHOOD_SCALE), neighbourhood);
    }
    let shadowPixels = 0;
    let outside = 0;
    let nearby = 0;
    let lit = 0;
    for (let i = 0; i < mask.data.length; i++) {
      if (mask.data[i] === 1) {
        shadowPixels++;
        if ((targetDistance[i] ?? 0) < blurPx) outside++;
      }
      if (neighbourhood.data[i] === 1 && target.data[i] === 1) {
        nearby++;
        if ((shadow.data[i] ?? 0) < 0.5) lit++;
      }
    }
    return {
      leak: shadowPixels === 0 ? 0 : outside / shadowPixels,
      miss: nearby === 0 ? 0 : lit / nearby,
    };
  });
}

/**
 * Drop tiles hidden behind tiles nearer the bulb.
 *
 * Their shadow is already produced by whatever is in front of them, so they
 * cost material and print time for nothing.
 */
function dropOccluded(grid: GridSpec, scene: SceneConfig, tiles: readonly Tile[]): Tile[] {
  const byHeight = [...tiles].sort((a, b) => b.z - a.z);
  const covered = createMask(grid.width, grid.height);
  const kept: Tile[] = [];
  for (const tile of byHeight) {
    const own = createMask(grid.width, grid.height);
    for (const ring of tileShadowRings(scene, tile)) rasterizeRing(grid, ring, own);
    let total = 0;
    let already = 0;
    for (let i = 0; i < own.data.length; i++) {
      if (own.data[i] !== 1) continue;
      total++;
      if (covered.data[i] === 1) already++;
    }
    if (total > 0 && already / total >= OCCLUSION_DROP) continue;
    kept.push(tile);
    for (let i = 0; i < own.data.length; i++) if (own.data[i] === 1) covered.data[i] = 1;
  }
  return kept.sort((a, b) => a.id - b.id);
}

/**
 * Where to put a tile's peg.
 *
 * A perpendicular peg casts a radial streak running outward from its own
 * position to the tile it holds. That streak is harmless where it lands inside
 * the picture and ugly where it does not, and the anchor is free to be anywhere
 * inside the tile — so try a handful of candidates and keep the one whose
 * streak strays outside the target least.
 */
export function chooseAnchor(
  scene: SceneConfig,
  grid: GridSpec,
  tile: Tile,
  target: Mask,
): Vec2 {
  const centre = ringCentroid(tile.outline);
  const axis = { x: scene.bulb.center.x, y: scene.bulb.center.y };

  // Candidates: the centroid, plus points pulled part-way toward each of a few
  // evenly spaced vertices. All are inside a convex-ish pebble by construction.
  const candidates: Vec2[] = [centre];
  const step = Math.max(1, Math.floor(tile.outline.length / 6));
  for (let i = 0; i < tile.outline.length; i += step) {
    const v = tile.outline[i];
    if (!v) continue;
    candidates.push({ x: centre.x + 0.5 * (v.x - centre.x), y: centre.y + 0.5 * (v.y - centre.y) });
  }

  const leakOf = (anchor: Vec2): number => {
    // Walk the streak from the peg's own position out to the tile's shadow.
    let outside = 0;
    let total = 0;
    const steps = 24;
    for (let s = 0; s <= steps; s++) {
      const m = 1 + ((tile.magnification - 1) * s) / steps;
      const p = { x: axis.x + m * (anchor.x - axis.x), y: axis.y + m * (anchor.y - axis.y) };
      const px = worldToPixel(grid, p);
      const ix = Math.floor(px.x);
      const iy = Math.floor(px.y);
      total++;
      if (ix < 0 || iy < 0 || ix >= grid.width || iy >= grid.height) continue;
      if (target.data[iy * grid.width + ix] !== 1) outside++;
    }
    return total === 0 ? 0 : outside / total;
  };

  let best = centre;
  let bestLeak = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    const leak = leakOf(candidate);
    if (leak < bestLeak) {
      bestLeak = leak;
      best = candidate;
    }
  }
  return best;
}

/**
 * The peg for a tile: perpendicular to the board, so it prints as part of the
 * tile without support and pushes into a drilled hole.
 */
export function standoffFor(
  scene: SceneConfig,
  grid: GridSpec,
  tile: Tile,
  target: Mask,
  diameter: number,
  insertDepth: number,
): Standoff {
  const anchor = chooseAnchor(scene, grid, tile, target);
  return {
    tileId: tile.id,
    wallPoint: anchor,
    length: tile.z - tile.thickness / 2,
    diameter,
    insertDepth,
  };
}

/** Total printed volume of tiles plus pegs, in mm³. */
function printedVolume(tiles: readonly Tile[], standoffs: readonly Standoff[]): number {
  let volume = 0;
  for (const tile of tiles) volume += ringArea(tile.outline) * tile.thickness;
  for (const peg of standoffs) {
    volume += Math.PI * (peg.diameter / 2) ** 2 * (peg.length + peg.insertDepth);
  }
  return volume;
}

export interface SolveResult {
  readonly assembly: Assembly;
  /** Patches dropped because no feasible height clears the bulb. */
  readonly unreachablePatches: number;
  /** Tiles moved off their preferred height to resolve a collision. */
  readonly collisionsResolved: number;
  /** Tiles dropped because something in front already casts their shadow. */
  readonly occludedDropped: number;
}

export function solve(options: SolveOptions): SolveResult {
  const {
    scene,
    grid,
    target,
    tileCount = DEFAULT_TILE_COUNT,
    gapMm = DEFAULT_GAP_MM,
    blurBudgetMm = DEFAULT_BLUR_BUDGET_MM,
    thicknessMm = DEFAULT_THICKNESS_MM,
    minFeatureMm = DEFAULT_MIN_FEATURE_MM,
    rodDiameterMm = DEFAULT_ROD_DIAMETER_MM,
    insertDepthMm = DEFAULT_INSERT_DEPTH_MM,
  } = options;
  const refineIterations = options.refineIterations ?? 3;
  const globalBand = magnificationBand(scene, blurBudgetMm);

  // Nothing can shadow the disc around the bulb — the material would have to be
  // inside the glass — so cut it out before decomposing rather than spending
  // tiles on it and dropping them later. The metrics still score against the
  // untouched target, so the shortfall stays visible.
  const reachable = createMask(grid.width, grid.height);
  const holeRadius = unshadeableRadius(scene, globalBand.min);
  for (let py = 0; py < grid.height; py++) {
    for (let px = 0; px < grid.width; px++) {
      const i = py * grid.width + px;
      if (target.data[i] !== 1) continue;
      const world = pixelToWorld(grid, px, py);
      if (radiusFromAxis(scene.bulb, world) <= holeRadius) continue;
      reachable.data[i] = 1;
    }
  }

  // An exact partition of the reachable target: no shadow is thrown away here.
  // The physical separation between pieces is applied to the tiles themselves.
  const { patches, withGap } = decompose(grid, reachable, {
    count: tileCount,
    gapMm: 0,
    ...(options.seed === undefined ? {} : { seed: options.seed }),
  });

  const candidates: Candidate[] = [];
  let unreachablePatches = 0;
  for (const [index, patch] of patches.entries()) {
    const band = patchBand(scene, patch, globalBand, minFeatureMm);
    if (!band) {
      unreachablePatches++;
      continue;
    }
    candidates.push({
      patch,
      m: preferredMagnification(scene, patch, band, blurBudgetMm),
      minM: band.min,
      maxM: band.max,
      withGap: (gapMm: number) => withGap(index, gapMm),
    });
  }

  const collisionsResolved = resolveCollisions(scene, candidates, thicknessMm, gapMm);

  // Refinement: lower whichever tiles are spilling past the edge they draw.
  const targetDistance = distanceTransform(target).data;
  // Hill-climb on the real objective. Each round nudges every tile from its two
  // measured signals, then the whole configuration is scored; the best one wins.
  // Scoring the result rather than trusting the step rule matters — the signals
  // genuinely oppose each other, and a round that helps most tiles can still
  // come out behind.
  let bestScore = -Infinity;
  let bestHeights: number[] = candidates.map((c) => c.m);
  for (let iteration = 0; iteration <= refineIterations; iteration++) {
    const probe = candidates.map((c, i) => makeTile(scene, c, i, thicknessMm, 0));
    const shadow = renderSoftShadow(grid, scene, probe);
    const score = objectiveScore(shadowMetrics(shadow, target));
    if (score > bestScore) {
      bestScore = score;
      bestHeights = candidates.map((c) => c.m);
    }
    if (iteration === refineIterations) break;

    const signals = tileSignals(grid, scene, probe, target, targetDistance, shadow);
    let changed = false;
    for (let i = 0; i < candidates.length; i++) {
      const candidate = candidates[i];
      const signal = signals[i];
      if (!candidate || !signal) continue;
      // Leaking is the more damaging failure, so it wins when both fire.
      let next = candidate.m;
      if (signal.leak > LEAK_TOLERANCE) {
        next = Math.max(candidate.minM, 1 + (candidate.m - 1) * LEAK_STEP);
      } else if (signal.miss > MISS_TOLERANCE) {
        next = Math.min(candidate.maxM, 1 + (candidate.m - 1) * RAISE_STEP);
      }
      if (Math.abs(next - candidate.m) > 1e-6) {
        candidate.m = next;
        changed = true;
      }
    }
    if (!changed) break;
  }
  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    const height = bestHeights[i];
    if (candidate && height !== undefined) candidate.m = height;
  }
  const collisionsAfterRefine = resolveCollisions(scene, candidates, thicknessMm, gapMm);

  let tiles = candidates.map((c, i) => makeTile(scene, c, i, thicknessMm, gapMm));
  const beforeOcclusion = tiles.length;
  tiles = dropOccluded(grid, scene, tiles);
  const occludedDropped = beforeOcclusion - tiles.length;
  tiles = tiles.map((tile, i) => ({ ...tile, id: i }));

  // Spend the slack: tiles whose shadow lands inside already-dark area are free
  // as far as the picture is concerned, so they can go wherever `B` wants them.
  let projectedSilhouette: Mask | null = null;
  if (options.silhouette && tiles.length > 0) {
    projectedSilhouette = projectSilhouette(grid, options.silhouette, tiles, gapMm);
    const decorative = fillSilhouette({
      scene,
      grid,
      target,
      silhouette: projectedSilhouette,
      existing: tiles,
      gapMm,
      thicknessMm,
      minFeatureMm,
      blurBudgetMm,
      ...(options.seed === undefined ? {} : { seed: options.seed }),
    });
    tiles = [...tiles, ...decorative];
  }

  const standoffs = tiles.map((tile) =>
    standoffFor(scene, grid, tile, target, rodDiameterMm, insertDepthMm),
  );
  const shadow = renderSoftShadow(grid, scene, tiles, standoffs);
  const metrics = shadowMetrics(shadow, target);

  const maxBlur = tiles.reduce(
    (worst, tile) => Math.max(worst, 2 * penumbraRadius(scene.bulb.radius, tile.magnification)),
    0,
  );

  return {
    assembly: {
      scene,
      tiles,
      standoffs,
      metrics: {
        ...metrics,
        tileCount: tiles.length,
        decorativeCount: tiles.filter((t) => t.decorative).length,
        volumeMm3: printedVolume(tiles, standoffs),
        unshadeableRadius: unshadeableRadius(scene, globalBand.min),
        maxBlur,
        silhouetteFill: projectedSilhouette
          ? silhouetteFillFraction(grid, tiles, projectedSilhouette)
          : 1,
      },
    },
    unreachablePatches,
    collisionsResolved: collisionsResolved + collisionsAfterRefine,
    occludedDropped,
  };
}

/** Fraction of the face-on silhouette that tile footprints actually cover. */
export function silhouetteFillFraction(
  grid: GridSpec,
  tiles: readonly Tile[],
  silhouette: Mask,
): number {
  const wanted = countTrue(silhouette);
  if (wanted === 0) return 1;
  const footprints = createMask(grid.width, grid.height);
  for (const tile of tiles) rasterizeRing(grid, tile.outline, footprints);
  let hit = 0;
  for (let i = 0; i < silhouette.data.length; i++) {
    if (silhouette.data[i] === 1 && footprints.data[i] === 1) hit++;
  }
  return hit / wanted;
}

/** Re-derive a tile's height from its magnification. Exported for the exporters. */
export function tileHeight(scene: SceneConfig, tile: Tile): number {
  return heightForMagnification(scene.bulb.center.z, tile.magnification);
}

/** The magnification a tile at this height would have. Exported for the UI. */
export function heightToMagnification(scene: SceneConfig, z: number): number {
  return magnificationAt(scene.bulb.center.z, z);
}

/** Bounding circle of the whole tile cluster, for framing the 3D view. */
export function clusterExtent(tiles: readonly Tile[]): { center: Vec2; radius: number } {
  if (tiles.length === 0) return { center: { x: 0, y: 0 }, radius: 1 };
  const all = tiles.flatMap((t) => [...t.outline]);
  return boundingCircle(all);
}
