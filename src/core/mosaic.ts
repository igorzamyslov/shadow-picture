/**
 * Mosaic mode (spec §6): the cluster *is* a second picture B, tiled.
 *
 * Not implemented yet. The signature is fixed here so `solve.ts` can dispatch
 * to it and whoever implements it does not have to touch any caller.
 */

import { type GridSpec, type Mask } from './raster';
import { type Rng } from './random';
import { type Piece, type PolarProfile, type Scene, type SolveReport } from './types';

export type TileStyle = 'shards' | 'masonry';

export interface MosaicOptions {
  /** Few (0) ↔ many (1) tiles. */
  readonly pieces: number;
  readonly gapMm: number;
  readonly tileStyle: TileStyle;
}

export interface MosaicResult {
  readonly pieces: Piece[];
  readonly report: Partial<SolveReport>;
}

export type MosaicSolver = (
  scene: Scene,
  grid: GridSpec,
  target: Mask,
  profile: PolarProfile,
  silhouette: Mask,
  options: MosaicOptions,
  rng: Rng,
) => MosaicResult;

export function solveMosaic(..._args: Parameters<MosaicSolver>): never {
  throw new Error('mosaic mode not implemented yet');
}
