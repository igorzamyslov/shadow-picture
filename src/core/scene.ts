/**
 * Scene physics.
 *
 * Every relation in this module follows from one number: the magnification
 *
 *     m = Lz / (Lz - z)
 *
 * of a tile whose mid-plane sits at height `z` under a bulb centred at height
 * `Lz`. A tile's shadow is its own outline scaled by `m` about the bulb axis,
 * softened by a disc of radius `(m - 1) · R_bulb`.
 *
 * See CONCEPT.md §1–§2 for the derivation.
 */

import { type Bulb, type SceneConfig, type Vec2, type Vec3 } from './types';

/** Default bulb: a 25 mm LED globe. */
export const DEFAULT_BULB_DIAMETER_MM = 25;
/** Default blur budget: how soft a shadow edge the user accepts, in mm. */
export const DEFAULT_BLUR_BUDGET_MM = 30;
/** Shortest piece worth printing. */
export const DEFAULT_MIN_PIECE_HEIGHT_MM = 3;
/** Keep-out between a piece and the bulb's glass. */
export const DEFAULT_BULB_CLEARANCE_MM = 6;

/**
 * Magnification of a tile at height `z`.
 *
 * Returns `Infinity` at or above the bulb plane — callers must treat that as
 * infeasible rather than propagating it.
 */
export function magnificationAt(bulbZ: number, z: number): number {
  const gap = bulbZ - z;
  if (gap <= 0) return Number.POSITIVE_INFINITY;
  return bulbZ / gap;
}

/** Inverse of {@link magnificationAt}: the height that produces magnification `m`. */
export function heightForMagnification(bulbZ: number, m: number): number {
  if (m <= 1) return 0;
  return bulbZ * (1 - 1 / m);
}

/**
 * Radius of the penumbra disc a tile at magnification `m` produces, in mm on
 * the wall. The soft shadow is the hard shadow convolved with this disc, which
 * is exact for a uniform disc source.
 */
export function penumbraRadius(bulbRadius: number, m: number): number {
  return Math.max(0, bulbRadius * (m - 1));
}

/** Full 0–100 % width of a shadow edge's blur, in mm. Twice the disc radius. */
export function penumbraWidth(bulbRadius: number, m: number): number {
  return 2 * penumbraRadius(bulbRadius, m);
}

/**
 * Largest magnification whose blur still fits the budget.
 *
 * Inverting `blur = 2·R·(m - 1)`. Never returns less than 1 — a tile lying on
 * the board has `m = 1` and casts a perfectly sharp shadow of its own size.
 */
export function maxMagnificationForBlur(bulbRadius: number, blurBudgetMm: number): number {
  if (bulbRadius <= 0) return Number.POSITIVE_INFINITY;
  return 1 + Math.max(0, blurBudgetMm) / (2 * bulbRadius);
}

/**
 * The feasible band of *top* magnifications for a piece standing on the board.
 *
 * The lower bound is the shortest piece worth printing — effectively a flat
 * plate, whose shadow is its own footprint. The upper bound is whichever bites
 * first: the blur budget, the frame depth, or the bulb keep-out.
 */
export function magnificationBand(
  scene: SceneConfig,
  blurBudgetMm: number,
): { readonly min: number; readonly max: number } {
  const bulbZ = scene.bulb.center.z;
  const min = magnificationAt(bulbZ, Math.min(scene.minPieceHeight, bulbZ * 0.5));
  const ceiling = Math.min(scene.frameDepth, bulbZ - scene.bulb.radius - scene.bulbClearance);
  const byDepth = magnificationAt(bulbZ, Math.max(scene.minPieceHeight, ceiling));
  const byBlur = maxMagnificationForBlur(scene.bulb.radius, blurBudgetMm);
  return { min, max: Math.max(min, Math.min(byDepth, byBlur)) };
}

/**
 * Radius of the bright disc around the bulb axis that nothing can shadow.
 *
 * For pieces standing on the board this is essentially zero, and that is worth
 * stating: a piece at the board casts its own footprint, so even the area right
 * under the bulb can be darkened by laying something flat there. The bright
 * halo was a consequence of floating tiles, which had to sit at `ρ/m` and so
 * could never reach inward past the glass.
 *
 * What remains is the radius within which a piece of usable height would foul
 * the bulb.
 */
export function unshadeableRadius(scene: SceneConfig): number {
  const keepOut = scene.bulb.radius + scene.bulbClearance;
  const gap = scene.bulb.center.z - scene.minPieceHeight;
  if (gap >= keepOut) return 0;
  return Math.sqrt(Math.max(0, keepOut * keepOut - gap * gap));
}

/**
 * Tallest piece allowed at this distance from the bulb axis, in mm.
 *
 * Near the axis the bulb is directly overhead, so a piece has to stay short to
 * clear the glass; further out it can rise to the full frame depth.
 */
export function maxHeightAtRadius(scene: SceneConfig, radius: number): number {
  const keepOut = scene.bulb.radius + scene.bulbClearance;
  const ceiling = Math.min(scene.frameDepth, scene.bulb.center.z - 1);
  if (radius >= keepOut) return ceiling;
  // The piece's top corner must stay outside a sphere of `keepOut` about the bulb.
  return Math.min(ceiling, scene.bulb.center.z - Math.sqrt(keepOut * keepOut - radius * radius));
}

/**
 * Project a point onto the wall through the bulb's centre.
 *
 * Returns `null` when the point is at or above the bulb plane, where the ray
 * never reaches the wall going forward.
 */
export function projectToWall(bulb: Bulb, p: Vec3): Vec2 | null {
  const gap = bulb.center.z - p.z;
  if (gap <= 1e-9) return null;
  const m = bulb.center.z / gap;
  return {
    x: bulb.center.x + m * (p.x - bulb.center.x),
    y: bulb.center.y + m * (p.y - bulb.center.y),
  };
}

/** Scale a wall-parallel point about the bulb axis — the shadow of a tile point. */
export function scaleAboutAxis(bulb: Bulb, p: Vec2, m: number): Vec2 {
  return {
    x: bulb.center.x + m * (p.x - bulb.center.x),
    y: bulb.center.y + m * (p.y - bulb.center.y),
  };
}

/**
 * Inverse of {@link scaleAboutAxis}: where a tile must sit for its shadow to
 * land on `wallPoint`.
 */
export function unscaleAboutAxis(bulb: Bulb, wallPoint: Vec2, m: number): Vec2 {
  return {
    x: bulb.center.x + (wallPoint.x - bulb.center.x) / m,
    y: bulb.center.y + (wallPoint.y - bulb.center.y) / m,
  };
}

/** Distance from the bulb axis, in the wall plane. */
export function radiusFromAxis(bulb: Bulb, p: Vec2): number {
  return Math.hypot(p.x - bulb.center.x, p.y - bulb.center.y);
}

/**
 * Build a scene for a target of the given aspect ratio.
 *
 * The bulb sits at the centre by default; callers reposition it once they know
 * where the target is light. Its height is chosen so the frame depth is usable:
 * deep enough that the feasible magnification band is not pinched shut by the
 * bulb keep-out.
 */
export function defaultScene(
  aspect: number,
  maxWallSizeMm = 400,
  bulbDiameterMm: number = DEFAULT_BULB_DIAMETER_MM,
): SceneConfig {
  const width = aspect >= 1 ? maxWallSizeMm : maxWallSizeMm * aspect;
  const height = aspect >= 1 ? maxWallSizeMm / aspect : maxWallSizeMm;
  const radius = Math.max(0.5, bulbDiameterMm / 2);
  // The bulb needs room for its own radius, the keep-out, and a usable band of
  // tile heights below that. 4× the radius plus a fixed margin gives a band
  // that stays open for bulbs from a 5 mm chip up to a 60 mm globe.
  const bulbZ = Math.round(Math.max(60, 4 * radius + 40));
  return {
    wall: { width, height },
    bulb: { center: { x: 0, y: 0, z: bulbZ }, radius },
    frameDepth: bulbZ - radius - DEFAULT_BULB_CLEARANCE_MM,
    minPieceHeight: DEFAULT_MIN_PIECE_HEIGHT_MM,
    bulbClearance: DEFAULT_BULB_CLEARANCE_MM,
  };
}

export function validateScene(s: SceneConfig): void {
  if (s.wall.width <= 0 || s.wall.height <= 0) {
    throw new Error('wall extents must be positive');
  }
  if (s.bulb.radius <= 0) throw new Error('bulb radius must be > 0');
  if (s.bulb.center.z <= 0) throw new Error('bulb must sit above the wall');
  if (s.minPieceHeight <= 0) throw new Error('minPieceHeight must be > 0');
  if (s.frameDepth <= s.minPieceHeight) {
    throw new Error('frameDepth must leave room above minPieceHeight');
  }
  if (s.bulb.center.z <= s.bulb.radius + s.bulbClearance + s.minPieceHeight) {
    throw new Error('bulb sits too low for any piece to clear it');
  }
}

/** Convert a world wall point to image UV. `v` runs top-down. */
export function wallToUv(wall: { width: number; height: number }, p: Vec2): Vec2 {
  return {
    x: (p.x + wall.width / 2) / wall.width,
    y: 1 - (p.y + wall.height / 2) / wall.height,
  };
}

/** Convert image UV (v top-down) to a world wall point. */
export function uvToWall(wall: { width: number; height: number }, uv: Vec2): Vec2 {
  return {
    x: (uv.x - 0.5) * wall.width,
    y: (0.5 - uv.y) * wall.height,
  };
}
