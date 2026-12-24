import { describe, expect, it } from 'vitest';
import { fixtureMask } from './fixtures';
import { gridAtResolution } from './raster';
import { USUAL_CLUSTER_POSITION } from './sizes';
import { BED, checkPrintable, mosaic, run, sceneOf } from './sizes.testutil';
import { defaultSolveOptions, solve } from './solve';

describe('maxPieceMm', () => {
  it('changes nothing where nothing is that large', () => {
    const s = sceneOf(400);
    for (const over of [{}, mosaic('masonry', s)]) {
      const { maxPieceMm: _limit, ...free } = {
        ...defaultSolveOptions(s, fixtureMask('head', gridAtResolution(s.board, 1))),
        solverMmPerPx: 1,
        metricsSamples: 8,
        clusterPosition: USUAL_CLUSTER_POSITION,
        ...over,
      };
      expect(run(s, 'head', { ...over, solverMmPerPx: 1 }).pieces).toEqual(solve(free).pieces);
    }
  });

  it('holds for a small, oblong bed too', () => {
    const limit = { width: 60, depth: 110, height: 60 };
    const s = sceneOf(1200, 60);
    for (const over of [{}, mosaic('shards', s), mosaic('masonry', s)]) {
      const a = run(s, 'head', { ...over, maxPieceMm: limit, solverMmPerPx: 3 });
      expect(a.status).toBe('ok');
      checkPrintable(a, limit);
    }
  });

  it('names the lamp or printer height that would do, and it does', () => {
    const limit = { ...BED, height: 60 };
    const quick = { solverMmPerPx: 3 };
    const a = run(sceneOf(1200, 200), 'head', { ...quick, maxPieceMm: limit });
    const r = a.reasons.find((x) => x.code === 'printer-too-low');
    if (r?.code !== 'printer-too-low') throw new Error(JSON.stringify(a.reasons));
    expect(r.bedHeightMm).toBe(60);
    expect(r.neededBedHeightMm).toBeGreaterThan(60);
    expect(r.maxLampHeightMm).toBeLessThan(200);
    const taller = run(sceneOf(1200, 200), 'head', {
      ...quick,
      maxPieceMm: { ...BED, height: r.neededBedHeightMm + 1 },
    });
    const lower = run(sceneOf(1200, r.maxLampHeightMm), 'head', { ...quick, maxPieceMm: limit });
    for (const fixed of [taller, lower]) {
      expect(fixed.reasons.map((x) => x.code)).not.toContain('printer-too-low');
      expect(fixed.metrics.iouBeyondCluster).toBeGreaterThan(0.97);
    }
  });

  it('must have a size', () => {
    expect(() => run(sceneOf(400), 'head', { maxPieceMm: { ...BED, width: 0 } })).toThrow(
      'must have a size',
    );
  });
});
