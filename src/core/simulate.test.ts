import { describe, expect, it } from 'vitest';
import { rasterizeAssembly } from './heightfield';
import { solveMosaic } from './mosaic';
import { buildProfile } from './profile';
import { createMask, gridAtResolution, rasterizeRing } from './raster';
import { mulberry32 } from './random';
import { defaultScene } from './scene';
import { analyticPointShadow, renderShadow } from './simulate';
import { type Piece, type Ring, type Scene } from './types';

const soft = defaultScene(1, 200);
const point: Scene = { ...soft, lamp: { ...soft.lamp, emitterLateralMm: 0, emitterAxialMm: 0 } };
const grid = gridAtResolution(soft.board, 0.5);
const disc: Ring = Array.from({ length: 240 }, (_, i) => ({
  x: 80 * Math.cos((i * 2 * Math.PI) / 240),
  y: 80 * Math.sin((i * 2 * Math.PI) / 240),
}));
const m = createMask(grid.width, grid.height);
rasterizeRing(grid, disc, m);
const profile = buildProfile(grid, m, { x: 0, y: 0 }, { filterRadiusMm: 0 });

// A wedge-ish chip on +x, top on the cone.
const chip: Piece = {
  id: 0,
  footprint: [
    { x: 38, y: -8 },
    { x: 50, y: -9 },
    { x: 50, y: 9 },
    { x: 38, y: 8 },
  ],
  role: 'rim',
  plane: null,
  minHeightMm: 1.5,
};

function darkAt(field: { data: Float32Array; width: number }, x: number, y: number): number {
  const px = Math.floor((x + 100) / 0.5);
  const py = Math.floor((100 - y) / 0.5);
  return field.data[py * field.width + px] ?? 0;
}

describe('simulation', () => {
  it('analytic point shadow of a cone-topped chip ends exactly at b', () => {
    const s = analyticPointShadow(point, profile, [chip]);
    let checked = 0;
    for (let bin = 0; bin < 720; bin++) {
      if (!Number.isFinite(s.rIn[bin] ?? Number.POSITIVE_INFINITY)) continue;
      const b = profile.runs[bin]?.[0]?.b ?? 0;
      expect(Math.abs((s.R[bin] ?? 0) - b)).toBeLessThan(1e-6);
      checked++;
    }
    expect(checked).toBeGreaterThan(30);
  });

  it('the heightfield horizon with a point emitter agrees with the analytic path', () => {
    const hf = rasterizeAssembly(point, profile, [chip], 0.5);
    const field = renderShadow(point, hf, hf.grid, { samples: 1 });
    const s = analyticPointShadow(point, profile, [chip]);
    for (let bin = 710; bin < 730; bin++) {
      const b = bin % 720;
      const R = s.R[b] ?? 0;
      if (R === 0) continue;
      const th = ((b + 0.5) * 2 * Math.PI) / 720;
      expect(darkAt(field, (R - 1.5) * Math.cos(th), (R - 1.5) * Math.sin(th))).toBe(1);
      expect(darkAt(field, (R + 1.5) * Math.cos(th), (R + 1.5) * Math.sin(th))).toBe(0);
    }
  });

  it('a soft emitter gives a graded penumbra within [0, 1]', () => {
    const hf = rasterizeAssembly(soft, profile, [chip], 0.5);
    const field = renderShadow(soft, hf, hf.grid, { samples: 32 });
    let partial = 0;
    for (const v of field.data) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1 + 1e-6);
      if (v > 0.05 && v < 0.95) partial++;
    }
    expect(partial).toBeGreaterThan(50);
    expect(darkAt(field, 65, 0)).toBe(1);
    expect(darkAt(field, 100 - 1, 0)).toBe(0);
  });

  it('mosaic is a stub for now', () => {
    expect(() => solveMosaic(soft, grid, m, profile, m, { pieces: 0.5, gapMm: 1, tileStyle: 'shards' }, mulberry32(1))).toThrow(
      'mosaic mode not implemented yet',
    );
  });
});
