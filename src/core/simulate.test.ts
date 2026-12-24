import { describe, expect, it } from 'vitest';
import { rasterizeAssembly } from './heightfield';
import { buildProfile } from './profile';
import { createMask, gridAtResolution, rasterizeRing } from './raster';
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
    // The chip spans about 10° to either side of +x; these are well inside.
    for (let bin = 710; bin < 730; bin++) {
      const b = bin % 720;
      const R = s.R[b] ?? 0;
      expect(R).toBeGreaterThan(75);
      const th = ((b + 0.5) * 2 * Math.PI) / 720;
      expect(darkAt(field, (R - 1.5) * Math.cos(th), (R - 1.5) * Math.sin(th))).toBe(1);
      expect(darkAt(field, (R + 1.5) * Math.cos(th), (R + 1.5) * Math.sin(th))).toBe(0);
    }
  });

  it('a soft emitter gives a graded penumbra within [0, 1]', () => {
    const hf = rasterizeAssembly(soft, profile, [chip], 0.5);
    const field = renderShadow(soft, hf, hf.grid, { samples: 32 });
    expect(field.data.filter((v) => !(v >= 0 && v <= 1 + 1e-6))).toHaveLength(0);
    const partial = field.data.filter((v) => v > 0.05 && v < 0.95).length;
    expect(partial).toBeGreaterThan(50);
    expect(darkAt(field, 65, 0)).toBe(1);
    expect(darkAt(field, 100 - 1, 0)).toBe(0);
  });
});
