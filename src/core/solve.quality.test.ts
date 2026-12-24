import { describe, expect, it } from 'vitest';
import { fixtureMask, silhouetteMask } from './fixtures';
import { gridAtResolution } from './raster';
import { defaultScene } from './scene';
import { defaultSolveOptions, solve } from './solve';

describe('quality over several seeds', () => {
  const scene = defaultScene(1, 400);
  const grid = gridAtResolution(scene.board, 0.5);
  /** Means over seeds 1–8, at the default pitches: one seed's luck swings each number by a sixth or more. */
  const means = (name: 'bird' | 'star'): { lit: number; wing: number; iou: number; p95: number } => {
    const target = fixtureMask(name, grid);
    const sum = { lit: 0, wing: 0, iou: 0, p95: 0 };
    for (let seed = 1; seed <= 8; seed++) {
      const { metrics: m } = solve({ ...defaultSolveOptions(scene, target), seed });
      sum.lit += m.litBeyondClusterPct / 8;
      sum.wing += (m.runCoverage[1]?.darkFraction ?? 1) / 8;
      sum.iou += m.iouBeyondCluster / 8;
      sum.p95 += m.outlineErrorP95Mm / 8;
    }
    return sum;
  };

  it('bird: the repair pass earns its place', () => {
    // Without the pass these are 1.91 % lit and a wing 83 % dark; with it,
    // 1.39 % and 88 %.
    const m = means('bird');
    expect(m.lit).toBeLessThanOrEqual(1.5);
    expect(m.wing).toBeGreaterThanOrEqual(0.865);
    expect(m.iou).toBeGreaterThanOrEqual(0.945);
  });

  it('star: twelve points stay points', () => {
    // Filtered at 0.35 of the penumbra the points were rounded off: 2.12 %
    // lit, p95 3.5 mm, overlap 0.907.
    const m = means('star');
    expect(m.lit).toBeLessThanOrEqual(1.5);
    expect(m.p95).toBeLessThanOrEqual(2.9);
    expect(m.iou).toBeGreaterThanOrEqual(0.918);
  });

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
        ...defaultSolveOptions(scene, fixtureMask(silhouette ? 'head' : 'bird', grid)),
        metricsMmPerPx: 2,
        ...(silhouette ? { silhouette } : {}),
      };
      expect(solve(options)).toEqual(solve(options));
    }
  });
});
