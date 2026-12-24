/** Quick solves on a 400 mm board and a way to pick one reason out, for the tests of the verdicts. */
import { type Mask, gridAtResolution } from './raster';
import { defaultScene } from './scene';
import { type SolveOptions, defaultSolveOptions, solve } from './solve';
import { type Assembly, type Scene, type SolveReason } from './types';

export const scene = defaultScene(1, 400);
// Twice the solver's usual pitch: the causes do not depend on it.
export const grid = gridAtResolution(scene.board, 1);

/** A quick solve: the verdicts do not need the fine scoring pitch. */
export function run(target: Mask, over: Partial<SolveOptions> = {}, s: Scene = scene): Assembly {
  return solve({
    ...defaultSolveOptions(s, target),
    solverMmPerPx: s.board.width / grid.width,
    metricsMmPerPx: 2,
    ...over,
  });
}

export function reason<C extends SolveReason['code']>(
  a: Assembly,
  code: C,
): Extract<SolveReason, { code: C }> {
  const r = a.reasons.find((x): x is Extract<SolveReason, { code: C }> => x.code === code);
  if (!r) throw new Error(`no ${code} in ${JSON.stringify(a.reasons)}`);
  return r;
}

export function withLamp(lamp: Partial<Scene['lamp']>): Scene {
  return { ...scene, lamp: { ...scene.lamp, ...lamp } };
}
