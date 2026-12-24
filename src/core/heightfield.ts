/**
 * Rasterise an assembly to a height map for the simulator and the previews.
 *
 * Heights are evaluated analytically per pixel centre from each piece's top
 * formula, so the only error the raster adds is the footprint's staircase.
 */

import { coneHeight, planeHeight } from './cone';
import { type GridSpec, forEachPixelInRing, gridAtResolution, pixelToWorld } from './raster';
import { glassClearHeight } from './scene';
import { type Piece, type PolarProfile, type Scene } from './types';

export interface Heightfield {
  readonly grid: GridSpec;
  /** Solid height above each pixel centre, mm; 0 on bare board. */
  readonly heights: Float32Array;
  /** Index into the pieces array covering each pixel, −1 on bare board. */
  readonly ids: Int32Array;
  /**
   * Radius about the lamp axis that no solid stands beyond: the picture's
   * farthest dark point, or a footprint's if one stands further out. The
   * simulator sizes its ray table from it. Taken from the picture rather than
   * from the solids present, it does not change when a piece is added or
   * stretched, so a shadow patched up window by window (the repair pass)
   * equals a fresh render of the final pieces.
   */
  readonly reachMm?: number;
}

/** Default raster pitch; the spec asks for ≤ 0.5 mm. */
export const HEIGHTFIELD_MM_PER_PX = 0.5;

export function rasterizeAssembly(
  scene: Scene,
  profile: PolarProfile,
  pieces: readonly Piece[],
  mmPerPx = HEIGHTFIELD_MM_PER_PX,
): Heightfield {
  const grid = gridAtResolution(scene.board, mmPerPx);
  return rasterizeOnto(scene, profile, pieces, grid);
}

export function rasterizeOnto(
  scene: Scene,
  profile: PolarProfile,
  pieces: readonly Piece[],
  grid: GridSpec,
): Heightfield {
  let reachMm = 0;
  for (const runs of profile.runs) reachMm = Math.max(reachMm, runs[runs.length - 1]?.b ?? 0);
  for (const p of pieces) {
    for (const v of p.footprint) reachMm = Math.max(reachMm, Math.hypot(v.x - profile.center.x, v.y - profile.center.y));
  }
  const hf: Heightfield = {
    grid,
    heights: new Float32Array(grid.width * grid.height),
    ids: new Int32Array(grid.width * grid.height).fill(-1),
    reachMm,
  };
  pieces.forEach((piece, index) => {
    rasterizePiece(scene, profile, piece, index, hf);
  });
  return hf;
}

/** Write one piece's pixels, as `index`, into a heightfield (over whatever was there). */
export function rasterizePiece(
  scene: Scene,
  profile: PolarProfile,
  piece: Piece,
  index: number,
  hf: Heightfield,
): void {
  const { grid, heights, ids } = hf;
  forEachPixelInRing(grid, piece.footprint, (i, px, py) => {
    const w = pixelToWorld(grid, px, py);
    const r = Math.hypot(w.x - scene.lamp.x, w.y - scene.lamp.y);
    const h = Math.max(
      piece.minHeightMm,
      Math.min(
        coneHeight(scene, profile, w.x, w.y),
        planeHeight(piece.plane, w.x, w.y),
        glassClearHeight(scene, r),
      ),
    );
    heights[i] = h;
    ids[i] = index;
    return true;
  });
}

/** Tallest solid in the field. */
export function maxHeight(hf: Heightfield): number {
  let m = 0;
  for (const h of hf.heights) if (h > m) m = h;
  return m;
}
