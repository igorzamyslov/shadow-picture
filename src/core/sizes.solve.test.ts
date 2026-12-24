import { describe, expect, it } from 'vitest';
import { clusterRange, pictureRadius } from './sizes';
import { BED, checkPrintable, mosaic, run, sceneOf } from './sizes.testutil';

describe('any size solves, as the app sets it up', () => {
  it.each([
    [150, 0.92],
    [1200, 0.975],
    [3000, 0.975],
    [10_000, 0.975],
  ])('scatter, %i mm', (long, iou) => {
    const a = run(sceneOf(long), 'head');
    // At 150 mm the bulb is half the picture and its blur shows.
    expect(a.status).toBe('ok');
    expect(a.metrics.iouBeyondCluster).toBeGreaterThan(iou);
    checkPrintable(a);
  });

  it.each([
    ['masonry', 1200],
    ['shards', 3000],
    ['shards', 10_000],
  ] as const)('mosaic, %s, %i mm', (style, long) => {
    const s = sceneOf(long);
    const a = run(s, 'head', mosaic(style, s));
    expect(a.status).toBe('ok');
    expect(a.metrics.iouBeyondCluster).toBeGreaterThan(0.97);
    checkPrintable(a);
  });

  it('the least cluster of a large picture matches as well as 0.45 does at 400 mm', () => {
    const small = run(sceneOf(400), 'head', { clusterPosition: 0 });
    const a = run(sceneOf(1200), 'head', { clusterPosition: 0 });
    expect(small.clusterSize).toBeCloseTo(0.45, 2);
    expect(a.clusterSize).toBeCloseTo(clusterRange(a.scene, pictureRadius(a.profile), BED).min, 1);
    expect(a.clusterSize).toBeLessThan(0.33);
    expect(a.status).toBe('ok');
    expect(a.metrics.iouBeyondCluster).toBeGreaterThan(small.metrics.iouBeyondCluster - 0.01);
    expect(a.metrics.litBeyondClusterPct).toBeLessThan(small.metrics.litBeyondClusterPct + 0.5);
  });

  it('a mosaic does not fit round the bulb at 150 mm, and says so', () => {
    const s = sceneOf(150);
    const a = run(s, 'head', mosaic('shards', s));
    expect(a.status).toBe('not-scorable');
    expect(a.reasons.map((r) => r.code)).toContain('cluster-covers-picture');
  });
});
