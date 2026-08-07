export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface WallExtents {
  /** Wall width in mm; covers x ∈ [-width/2, width/2] at z = 0. */
  readonly width: number;
  /** Wall height in mm; covers y ∈ [-height/2, height/2] at z = 0. */
  readonly height: number;
}

export interface SceneConfig {
  readonly wall: WallExtents;
  /** Z range of the object voxel volume; must satisfy `0 < zMin < zMax < light.z`. */
  readonly objectZMin: number;
  readonly objectZMax: number;
  readonly resolution: { readonly nx: number; readonly ny: number; readonly nz: number };
  readonly light: Vec3;
}

/** Default voxel edge length in mm when the caller doesn't specify one. */
export const DEFAULT_VOXEL_SIZE_MM = 2;

/**
 * Hard ceiling on each axis of the voxel grid so a user picking a very
 * small voxel size on a large wall can't accidentally allocate gigabytes.
 * At 600 the worst case is `600^3 ≈ 216 M` voxels (~216 MB), which still
 * fits in browser memory; meanwhile the per-axis effective voxel size
 * `wall / MAX_GRID_AXIS` stays small enough to feel "fine" up to roughly
 * 600 mm walls. When the cap *does* bite, the App surfaces a warning
 * comparing the requested voxel size to the effective one.
 */
export const MAX_GRID_AXIS = 600;

/**
 * Sensible defaults for a wall whose larger side is `maxSize` mm with the given
 * aspect. `materialHeightMm` caps how high material can sit above the wall —
 * pass it to force a maximum (e.g. 20 mm tall pillars under a 50 mm bulb).
 */
export function defaultScene(
  aspect: number,
  maxSize = 200,
  voxelSizeMm: number = DEFAULT_VOXEL_SIZE_MM,
  materialHeightMm?: number,
): SceneConfig {
  const width = aspect >= 1 ? maxSize : maxSize * aspect;
  const height = aspect >= 1 ? maxSize / aspect : maxSize;
  // Wall-anchored pillars start at z = 0. The material height is either an
  // explicit override or the wall-proportional default.
  const objectZMax =
    materialHeightMm !== undefined
      ? Math.max(1, Math.round(materialHeightMm))
      : Math.max(40, Math.round(maxSize / 3));
  // Resolution derives from voxel edge length × wall size. Clamp each axis
  // to [4, MAX_GRID_AXIS] — the lower bound keeps the loft non-trivial even
  // with very large voxels, the upper bound prevents runaway memory.
  const vox = Math.max(0.05, voxelSizeMm);
  const nx = clampInt(4, MAX_GRID_AXIS, Math.round(width / vox));
  const ny = clampInt(4, MAX_GRID_AXIS, Math.round(height / vox));
  const nz = clampInt(4, MAX_GRID_AXIS, Math.round(objectZMax / vox));
  return {
    wall: { width, height },
    objectZMin: 0,
    objectZMax,
    resolution: { nx, ny, nz },
    // Bulb roughly centred over the cluster, just above object top.
    light: { x: 0, y: 0, z: Math.round(objectZMax * 1.15) },
  };
}

function clampInt(lo: number, hi: number, value: number): number {
  if (!Number.isFinite(value)) return lo;
  return Math.max(lo, Math.min(hi, Math.round(value)));
}

/**
 * Reasonable light height when the user hasn't picked one — just above the
 * tallest possible pillar so shadows fan out across the wall around the bulb.
 */
export function autoLightZ(s: SceneConfig): number {
  return Math.max(1.1 * s.objectZMax, s.objectZMax + 5);
}

export function validateScene(s: SceneConfig): void {
  if (s.objectZMin < 0) throw new Error('objectZMin must be >= 0');
  if (s.objectZMax <= s.objectZMin) throw new Error('objectZMax must be > objectZMin');
  if (s.light.z <= 0) throw new Error('light.z must be > 0');
  if (s.wall.width <= 0 || s.wall.height <= 0) throw new Error('wall extents must be positive');
  const { nx, ny, nz } = s.resolution;
  if (nx < 1 || ny < 1 || nz < 1) throw new Error('resolution components must be >= 1');
}

/**
 * Central projection from the light source through a 3D point onto the wall (z = 0).
 *
 * Returns the (x, y) intersection on the wall plane, or `null` when the ray does not
 * reach the wall in the forward direction (e.g. point at/above the light, or behind it).
 */
export function projectToWall(light: Vec3, p: Vec3): { x: number; y: number } | null {
  const dz = light.z - p.z;
  if (dz <= 1e-9) return null;
  const s = light.z / dz;
  return {
    x: light.x + s * (p.x - light.x),
    y: light.y + s * (p.y - light.y),
  };
}

/** Convert world (x, y) on the wall to image UV. `v` is flipped (top-down). */
export function wallToUV(wall: WallExtents, x: number, y: number): { u: number; v: number } {
  return {
    u: (x + wall.width / 2) / wall.width,
    v: 1 - (y + wall.height / 2) / wall.height,
  };
}

/**
 * Voxel index → world position of its centre.
 *
 * `i, j, k` all increase with world `+x, +y, +z` respectively. When sampling
 * top-down image pixels for the same voxel column, flip `v`.
 */
export function voxelCenter(scene: SceneConfig, i: number, j: number, k: number): Vec3 {
  const { wall, objectZMin, objectZMax, resolution } = scene;
  return {
    x: -wall.width / 2 + ((i + 0.5) / resolution.nx) * wall.width,
    y: -wall.height / 2 + ((j + 0.5) / resolution.ny) * wall.height,
    z: objectZMin + ((k + 0.5) / resolution.nz) * (objectZMax - objectZMin),
  };
}

/** Step (in mm) between adjacent voxel centres along each axis. */
export function voxelSize(scene: SceneConfig): Vec3 {
  return {
    x: scene.wall.width / scene.resolution.nx,
    y: scene.wall.height / scene.resolution.ny,
    z: (scene.objectZMax - scene.objectZMin) / scene.resolution.nz,
  };
}

/** Origin (lowest corner) of the voxel grid in world space. */
export function voxelOrigin(scene: SceneConfig): Vec3 {
  return {
    x: -scene.wall.width / 2,
    y: -scene.wall.height / 2,
    z: scene.objectZMin,
  };
}
