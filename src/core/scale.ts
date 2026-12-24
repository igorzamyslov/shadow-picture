/**
 * How the pipeline scales with the picture, from a 150 mm card to a 10 m
 * ceiling.
 *
 * Three kinds of length are kept apart. What a printer, a bulb or a hand sets
 * (narrowest footprint, gap, glass clearance, socket) is in millimetres at any
 * size and lives in `rules.ts` and `scene.ts`. What the eye sets (raster
 * pitches, picture filters, lit patches worth mending) goes with the picture:
 * it was tuned on a 400 mm board and is multiplied by {@link coarseScale}. And
 * the size of a block goes with the cluster until the printer's bed stops it
 * (`sizes.ts`).
 */

import { type BoardExtents, type Scene } from './types';

/** The board every length in the solvers was tuned on. */
export const REFERENCE_BOARD_MM = 400;

export function longSide(board: BoardExtents): number {
  return Math.max(board.width, board.height);
}

/**
 * How much coarser than on the reference board a picture-relative length may
 * be: 1 up to 400 mm, then in proportion. Never below 1: a smaller picture is
 * still printed with the same nozzle.
 */
export function coarseScale(board: BoardExtents): number {
  return Math.max(1, longSide(board) / REFERENCE_BOARD_MM);
}

/**
 * Pitch of the solver's raster when the caller names none, mm: 0.5 mm up to a
 * 400 mm board, then 800 pixels along the longer side, so a solve costs about
 * the same at any size. Masks handed to `solve` need no more detail than this.
 */
export function solverPitchFor(board: BoardExtents): number {
  return Math.max(0.5, longSide(board) / 800);
}

/** Pitch of the shadow the metrics are scored on when the caller names none, mm: 1 mm, or 400 pixels. */
export function metricsPitchFor(board: BoardExtents): number {
  return Math.max(1, longSide(board) / 400);
}

/** Pitch of the coarse picture that lamp positions are searched on, mm: 2 mm, or 200 pixels. */
export function lampPitchFor(board: BoardExtents): number {
  return Math.max(2, longSide(board) / 200);
}

/**
 * Sampling pitch for the printed tops, mm, to pass to the kit as
 * `meshPitchMm`: 1 mm up to a 400 mm board, then a 400th of the longer side.
 * Tops curve as gently as the picture is large, so the error of the coarser
 * mesh stays the same share of the picture while the files stop growing.
 */
export function meshPitchFor(scene: Scene): number {
  return Math.max(1, longSide(scene.board) / 400);
}
