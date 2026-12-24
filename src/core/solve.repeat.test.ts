import { describe, expect, it } from 'vitest';
import { fixtureMask, silhouetteMask } from './fixtures';
import { gridAtResolution } from './raster';
import { defaultScene } from './scene';
import { defaultSolveOptions, solve } from './solve';

describe('the same again', () => {
  const scene = defaultScene(1, 400);

  it('a solve does not depend on what was solved before it', () => {
    const options = (name: 'bird' | 'head', mosaic: boolean) => ({
      ...defaultSolveOptions(scene, fixtureMask(name, gridAtResolution(scene.board, 1))),
      solverMmPerPx: 1,
      metricsMmPerPx: 2,
      ...(mosaic ? { silhouette: silhouetteMask('heart', 180, 165) } : {}),
    });
    const all = [options('bird', false), options('head', false), options('head', true)];
    const forth = all.map((o) => solve(o).pieces);
    const back = [...all].reverse().map((o) => solve(o).pieces);
    expect(back.reverse()).toEqual(forth);
  });

  it('the same input gives the same assembly, down to the shadow', () => {
    for (const silhouette of [undefined, silhouetteMask('heart', 180, 165)]) {
      const options = {
        ...defaultSolveOptions(scene, fixtureMask(silhouette ? 'head' : 'bird', gridAtResolution(scene.board, 1))),
        solverMmPerPx: 1,
        metricsMmPerPx: 2,
        ...(silhouette ? { silhouette } : {}),
      };
      expect(solve(options)).toEqual(solve(options));
    }
  });
});
