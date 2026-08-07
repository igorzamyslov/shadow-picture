/**
 * Solving off the main thread.
 *
 * A solve is a few hundred milliseconds of dense array work. Running it in a
 * `useMemo` — as the previous implementation did — froze the whole page on
 * every slider tick. Here each request carries a sequence number so stale
 * results from superseded requests can be dropped rather than flickering into
 * the view.
 */

import { type Mask } from '../core/raster';
import { gridForWall } from '../core/raster';
import { renderSampledShadow, renderSoftShadow, shadowToRgba } from '../core/shadow';
import { type SolveOptions, solve } from '../core/solve';
import { type Assembly, type SceneConfig } from '../core/types';

export interface SolveRequest {
  readonly kind: 'solve';
  readonly id: number;
  readonly scene: SceneConfig;
  readonly target: Mask;
  readonly silhouette: Mask | null;
  readonly gridLongSide: number;
  readonly previewLongSide: number;
  readonly tileCount: number;
  readonly gapMm: number;
  readonly blurBudgetMm: number;
  readonly thicknessMm: number;
  readonly seed: number;
  /**
   * Render the final preview with the sampled ground-truth path rather than the
   * fast one. Slower, and only worth it once the user stops moving sliders.
   */
  readonly accuratePreview: boolean;
}

export interface SolveResponse {
  readonly kind: 'solved';
  readonly id: number;
  readonly assembly: Assembly;
  readonly unreachablePatches: number;
  readonly collisionsResolved: number;
  readonly occludedDropped: number;
  /** RGBA of the soft-shadow render, ready for `putImageData`. */
  readonly preview: { width: number; height: number; data: Uint8ClampedArray };
  readonly elapsedMs: number;
}

export interface SolveError {
  readonly kind: 'error';
  readonly id: number;
  readonly message: string;
}

export type WorkerMessage = SolveResponse | SolveError;

function handle(request: SolveRequest): WorkerMessage {
  const started = performance.now();
  const grid = gridForWall(request.scene.wall, request.gridLongSide);
  const options: SolveOptions = {
    scene: request.scene,
    grid,
    target: request.target,
    ...(request.silhouette ? { silhouette: request.silhouette } : {}),
    tileCount: request.tileCount,
    gapMm: request.gapMm,
    blurBudgetMm: request.blurBudgetMm,
    thicknessMm: request.thicknessMm,
    seed: request.seed,
  };
  const result = solve(options);

  const previewGrid = gridForWall(request.scene.wall, request.previewLongSide);
  const shadow = request.accuratePreview
    ? renderSampledShadow(
        previewGrid,
        request.scene,
        result.assembly.tiles,
        result.assembly.standoffs,
        64,
      )
    : renderSoftShadow(previewGrid, request.scene, result.assembly.tiles, result.assembly.standoffs);

  return {
    kind: 'solved',
    id: request.id,
    assembly: result.assembly,
    unreachablePatches: result.unreachablePatches,
    collisionsResolved: result.collisionsResolved,
    occludedDropped: result.occludedDropped,
    preview: {
      width: previewGrid.width,
      height: previewGrid.height,
      data: shadowToRgba(shadow),
    },
    elapsedMs: performance.now() - started,
  };
}

self.onmessage = (event: MessageEvent<SolveRequest>): void => {
  const request = event.data;
  try {
    self.postMessage(handle(request));
  } catch (error) {
    self.postMessage({
      kind: 'error',
      id: request.id,
      message: error instanceof Error ? error.message : String(error),
    } satisfies SolveError);
  }
};
