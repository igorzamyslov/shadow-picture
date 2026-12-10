/**
 * Solving off the main thread.
 *
 * A solve is a few hundred milliseconds of dense array work; on the main
 * thread it froze the page on every slider release. Each request carries a
 * sequence number so the UI can drop a reply that was superseded in flight.
 *
 * Besides the assembly the worker renders the lit board at ~1 mm/px: the
 * solver scores its own shadow but does not hand the field back, and the
 * view needs it as a texture.
 */

import { rasterizeAssembly } from '../core/heightfield';
import { type RasterImage } from '../core/raster';
import { DEFAULT_SHADOW_SAMPLES, renderShadow } from '../core/simulate';
import { type SolveOptions, solve } from '../core/solve';
import { type Assembly } from '../core/types';
import { litBoardRgba } from './litBoard';

/** Preview pitch: fine enough that the penumbra (several mm) is resolved. */
const PREVIEW_MM_PER_PX = 1;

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
}

export type WorkerMessage = SolveResponse | SolveError;

function handle(request: SolveRequest): SolveResponse {
  const started = performance.now();
  const assembly = solve(request.options);
  // `assembly.scene` — not the request's — carries the lamp the solver chose.
  const hf = rasterizeAssembly(assembly.scene, assembly.profile, assembly.pieces, PREVIEW_MM_PER_PX);
  const field = renderShadow(assembly.scene, hf, hf.grid, { samples: DEFAULT_SHADOW_SAMPLES });
  return {
    kind: 'solved',
    id: request.id,
    assembly,
    litBoard: litBoardRgba(assembly.scene, field),
    elapsedMs: performance.now() - started,
  };
}

self.onmessage = (event: MessageEvent<SolveRequest>): void => {
  const request = event.data;
  try {
    const response = handle(request);
    self.postMessage(response, { transfer: [response.litBoard.data.buffer] });
  } catch (error) {
    self.postMessage({
      kind: 'error',
      id: request.id,
      message: error instanceof Error ? error.message : String(error),
    } satisfies SolveError);
  }
};
