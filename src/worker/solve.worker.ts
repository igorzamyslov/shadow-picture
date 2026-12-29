/**
 * Solving off the main thread.
 *
 * A solve is a few hundred milliseconds of dense array work; on the main
 * thread it froze the page on every slider release. Each request carries a
 * sequence number so the UI can drop a reply that was superseded in flight.
 *
 * Besides the assembly the worker bakes the lit board as a texture for the
 * view, from the very shadow the solver scored, so what is shown is what the
 * numbers describe.
 */

import { type LampMemory, solveWell } from '../core/automatic';
import { type RasterImage, createField, gridAtResolution } from '../core/raster';
import { metricsPitchFor } from '../core/scale';
import { SolveInputError, type SolveOptions } from '../core/solve';
import { type Assembly } from '../core/types';
import { litBoardRgba } from './litBoard';

export interface SolveRequest {
  readonly kind: 'solve';
  readonly id: number;
  readonly options: SolveOptions;
}

export interface SolveResponse {
  readonly kind: 'solved';
  readonly id: number;
  readonly assembly: Assembly;
  /** The board under the lamp, top row first, ready for a texture. */
  readonly litBoard: RasterImage;
  readonly elapsedMs: number;
}

export interface SolveError {
  readonly kind: 'error';
  readonly id: number;
  readonly message: string;
  /** Which input was at fault, when that is what failed. */
  readonly code?: SolveInputError['code'];
}

export type WorkerMessage = SolveResponse | SolveError;

const lampMemory: LampMemory = {};

function handle(request: SolveRequest): SolveResponse {
  const started = performance.now();
  const assembly = solveWell(request.options, lampMemory);
  let field = assembly.shadow?.field;
  if (!field) {
    // Nothing to simulate: an evenly lit board, as coarse as a scored one, so a ceiling is no 10 000 px raster.
    const bare = gridAtResolution(assembly.scene.board, metricsPitchFor(assembly.scene.board));
    field = createField(bare.width, bare.height);
  }
  return {
    kind: 'solved',
    id: request.id,
    assembly,
    // `assembly.scene` — not the request's — carries the lamp the solver chose.
    litBoard: litBoardRgba(assembly.scene, field),
    elapsedMs: performance.now() - started,
  };
}

self.onmessage = (event: MessageEvent<SolveRequest>): void => {
  const request = event.data;
  try {
    const response = handle(request);
    const shadow = response.assembly.shadow;
    // Both rasters are ours alone from here: hand them over, do not copy.
    self.postMessage(response, {
      transfer: [response.litBoard.data.buffer, ...(shadow ? [shadow.field.data.buffer] : [])],
    });
  } catch (error) {
    self.postMessage({
      kind: 'error',
      id: request.id,
      message: error instanceof Error ? error.message : String(error),
      ...(error instanceof SolveInputError ? { code: error.code } : {}),
    } satisfies SolveError);
  }
};
