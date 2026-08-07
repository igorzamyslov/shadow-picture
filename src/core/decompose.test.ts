import { describe, it, expect } from 'vitest';
import { decompose, patchesToMask } from './decompose';
import { area } from './polygon';
import { type GridSpec, type Mask, countTrue, createMask, gridForWall } from './raster';

const spec: GridSpec = gridForWall({ width: 300, height: 300 }, 150);

function discMask(radiusMm: number): Mask {
  const mask = createMask(spec.width, spec.height);
  for (let y = 0; y < spec.height; y++) {
    for (let x = 0; x < spec.width; x++) {
      const wx = ((x + 0.5) / spec.width - 0.5) * 300;
      const wy = (0.5 - (y + 0.5) / spec.height) * 300;
      if (Math.hypot(wx, wy) <= radiusMm) mask.data[y * spec.width + x] = 1;
    }
  }
  return mask;
}

/** A long thin bar plus a big blob: two very different local feature scales. */
function barAndBlobMask(): Mask {
  const mask = createMask(spec.width, spec.height);
  for (let y = 0; y < spec.height; y++) {
    for (let x = 0; x < spec.width; x++) {
      const wx = ((x + 0.5) / spec.width - 0.5) * 300;
      const wy = (0.5 - (y + 0.5) / spec.height) * 300;
      const inBar = Math.abs(wy - 90) <= 5 && Math.abs(wx) <= 100;
      const inBlob = Math.hypot(wx, wy + 40) <= 70;
      if (inBar || inBlob) mask.data[y * spec.width + x] = 1;
    }
  }
  return mask;
}

describe('decompose', () => {
  it('produces roughly the requested number of patches', () => {
    const patches = decompose(spec, discMask(120), { count: 40, gapMm: 3, seed: 7 }).patches;
    expect(patches.length).toBeGreaterThan(30);
    expect(patches.length).toBeLessThanOrEqual(40);
  });

  it('covers most of the target, less the gaps', () => {
    const target = discMask(120);
    const patches = decompose(spec, target, { count: 40, gapMm: 3, seed: 7 }).patches;
    const covered = countTrue(patchesToMask(spec, patches)) / countTrue(target);
    expect(covered).toBeGreaterThan(0.7);
    expect(covered).toBeLessThanOrEqual(1.02);
  });

  it('a bigger gap removes more area', () => {
    const target = discMask(120);
    const tight = decompose(spec, target, { count: 40, gapMm: 1, seed: 7 }).patches;
    const loose = decompose(spec, target, { count: 40, gapMm: 8, seed: 7 }).patches;
    const tightArea = tight.reduce((a, p) => a + p.areaMm2, 0);
    const looseArea = loose.reduce((a, p) => a + p.areaMm2, 0);
    expect(looseArea).toBeLessThan(tightArea);
  });

  it('is deterministic for a given seed and varies with it', () => {
    const target = discMask(120);
    const a = decompose(spec, target, { count: 20, gapMm: 3, seed: 42 }).patches;
    const b = decompose(spec, target, { count: 20, gapMm: 3, seed: 42 }).patches;
    const c = decompose(spec, target, { count: 20, gapMm: 3, seed: 43 }).patches;
    expect(a.map((p) => p.centroid)).toEqual(b.map((p) => p.centroid));
    expect(a.map((p) => p.centroid)).not.toEqual(c.map((p) => p.centroid));
  });

  it('spreads patches evenly rather than clumping', () => {
    const patches = decompose(spec, discMask(120), { count: 30, gapMm: 2, seed: 3 }).patches;
    const areas = patches.map((p) => p.areaMm2);
    const mean = areas.reduce((a, b) => a + b, 0) / areas.length;
    // Lloyd relaxation should keep every cell within a factor of ~3 of the mean.
    for (const a of areas) {
      expect(a).toBeGreaterThan(mean / 4);
      expect(a).toBeLessThan(mean * 4);
    }
  });

  it('reports a smaller feature size on a thin bar than inside a blob', () => {
    const patches = decompose(spec, barAndBlobMask(), { count: 40, gapMm: 1, seed: 11 }).patches;
    const onBar = patches.filter((p) => p.centroid.y > 70);
    const inBlob = patches.filter((p) => p.centroid.y < -20 && Math.abs(p.centroid.x) < 30);
    expect(onBar.length).toBeGreaterThan(0);
    expect(inBlob.length).toBeGreaterThan(0);
    const barFeature = Math.max(...onBar.map((p) => p.featureSizeMm));
    const blobFeature = Math.min(...inBlob.map((p) => p.featureSizeMm));
    // The bar is 10 mm thick; the blob is 140 mm across.
    expect(barFeature).toBeLessThan(20);
    expect(blobFeature).toBeGreaterThan(barFeature * 2);
  });

  it('handles a target with a hole without leaking patches into it', () => {
    const target = discMask(120);
    for (let y = 0; y < spec.height; y++) {
      for (let x = 0; x < spec.width; x++) {
        const wx = ((x + 0.5) / spec.width - 0.5) * 300;
        const wy = (0.5 - (y + 0.5) / spec.height) * 300;
        if (Math.hypot(wx, wy) <= 50) target.data[y * spec.width + x] = 0;
      }
    }
    const patches = decompose(spec, target, { count: 30, gapMm: 2, seed: 5 }).patches;
    for (const p of patches) {
      expect(Math.hypot(p.centroid.x, p.centroid.y)).toBeGreaterThan(40);
    }
  });

  it('returns nothing for an empty target', () => {
    expect(decompose(spec, createMask(spec.width, spec.height), { count: 20, gapMm: 2 }).patches).toEqual([]);
  });

  it('drops patches below the minimum area', () => {
    const patches = decompose(spec, discMask(120), {
      count: 60,
      gapMm: 2,
      seed: 9,
      minAreaMm2: 2000,
    }).patches;
    for (const p of patches) expect(area(p.ring)).toBeGreaterThanOrEqual(2000);
  });

  it('never asks for more patches than there are pixels', () => {
    const tiny = createMask(spec.width, spec.height);
    tiny.data[100 * spec.width + 100] = 1;
    expect(() => decompose(spec, tiny, { count: 500, gapMm: 0 })).not.toThrow();
  });
});
