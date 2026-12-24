import { describe, expect, it } from 'vitest';
import { buildProfile, chooseLamp, colourDistance, lampGate, runAt } from './profile';
import {
  type GridSpec,
  type Mask,
  createMask,
  gridAtResolution,
  pixelToWorld,
  rasterizeRing,
} from './raster';
import { solverPitchFor } from './scale';
import { defaultScene, keepOutRadius } from './scene';
import { type Ring } from './types';

const grid = gridAtResolution({ width: 200, height: 200 }, 0.5);

function circle(cx: number, cy: number, r: number, k = 180): Ring {
  return Array.from({ length: k }, (_, i) => ({
    x: cx + r * Math.cos((i * 2 * Math.PI) / k),
    y: cy + r * Math.sin((i * 2 * Math.PI) / k),
  }));
}

function mask(...rings: Ring[]): Mask {
  const m = createMask(grid.width, grid.height);
  for (const r of rings) rasterizeRing(grid, r, m);
  return m;
}

describe('buildProfile', () => {
  it('finds b = R for a disc about its centre', () => {
    const p = buildProfile(grid, mask(circle(0, 0, 60)), { x: 0, y: 0 });
    expect(p.bins).toBe(720);
    for (const runs of p.runs) {
      expect(runs).toHaveLength(1);
      expect(runs[0]?.a).toBe(0);
      expect(Math.abs((runs[0]?.b ?? 0) - 60)).toBeLessThan(0.6);
    }
  });

  it('finds the same runs when it may skip through one colour', () => {
    const m = mask(circle(-10, 5, 40), circle(60, 60, 12), circle(-70, -40, 9), circle(75, -20, 3));
    const clear = colourDistance(m);
    for (const axis of [
      { x: -10, y: 5 },
      { x: 10.3, y: -7.7 },
      { x: -48, y: 5 },
      { x: 60, y: 62 },
    ]) {
      for (const rStepMm of [0.25, 1]) {
        const plain = buildProfile(grid, m, axis, { filterRadiusMm: 0, mergeGapMm: 1, rStepMm });
        expect(
          buildProfile(grid, m, axis, { filterRadiusMm: 0, mergeGapMm: 1, rStepMm, clear }),
        ).toEqual(plain);
      }
    }
  });

  it('clamps a run that leaves the board at the board edge', () => {
    const full = createMask(grid.width, grid.height).data.fill(1);
    const p = buildProfile(
      grid,
      { width: grid.width, height: grid.height, data: full },
      { x: 0, y: 0 },
      {
        filterRadiusMm: 0,
      },
    );
    // Bin 0 points along +x (just above it): the edge is 100 mm away.
    expect(p.runs[0]?.[0]?.b).toBeCloseTo(100 / Math.cos(Math.PI / 720), 6);
  });

  it('keeps separate runs apart and merges near ones (amendment 3)', () => {
    // Disc to 40, annulus 45–70 (5 mm gap), annulus 85–95 (15 mm gap).
    const m = mask(circle(0, 0, 40));
    const add = (r0: number, r1: number): void => {
      for (let py = 0; py < grid.height; py++) {
        for (let px = 0; px < grid.width; px++) {
          const x = (px + 0.5) * 0.5 - 100;
          const y = 100 - (py + 0.5) * 0.5;
          const r = Math.hypot(x, y);
          if (r >= r0 && r <= r1) m.data[py * grid.width + px] = 1;
        }
      }
    };
    add(45, 70);
    add(85, 95);
    const p = buildProfile(grid, m, { x: 0, y: 0 }, { filterRadiusMm: 0, mergeGapMm: 10 });
    const runs = p.runs[100] ?? [];
    expect(runs).toHaveLength(2);
    expect(runs[0]?.b).toBeCloseTo(70, 0);
    expect(runs[1]?.a).toBeCloseTo(85, 0);
    const hit = runAt(p, 90 * Math.cos(1.2), 90 * Math.sin(1.2));
    expect(hit?.index).toBe(1);
    expect(runAt(p, 78, 0)).toBeNull();
  });
});

describe('chooseLamp', () => {
  const scene = defaultScene(1, 200);
  const off = mask(circle(-20, 10, 70));

  it('picks a point inside the target, clear of the edge, deterministically', () => {
    const a = chooseLamp(grid, off, scene);
    if (!a) throw new Error('no spot for the lamp');
    expect(Math.hypot(a.x + 20, a.y - 10)).toBeLessThanOrEqual(70 - 28.5 + 1);
    expect(a.visibleFraction).toBeGreaterThan(0.99);
    expect(chooseLamp(grid, off, scene)).toEqual(a);
  });

  it('returns null when nothing clears the glass', () => {
    expect(chooseLamp(grid, mask(circle(0, 0, 20)), scene)).toBeNull();
  });
});

describe('chooseLamp in a thin band', () => {
  /** A band across the board, `half` mm to either side of a line off the raster's own. */
  function band(long: number, half: number): { grid: GridSpec; target: Mask } {
    const board = { width: long, height: long };
    const g = gridAtResolution(board, solverPitchFor(board));
    const target = createMask(g.width, g.height);
    for (let y = 0; y < g.height; y++) {
      for (let x = 0; x < g.width; x++) {
        const w = pixelToWorld(g, x, y);
        if (Math.abs(w.y - 7) < half && Math.abs(w.x) < 0.4 * long)
          target.data[y * g.width + x] = 1;
      }
    }
    return { grid: g, target };
  }

  // The coarse raster's pixel is 6 mm at 1.2 m and 50 mm at 10 m.
  it.each([400, 1200, 5000, 10_000])(
    'finds the room there is on a %i mm board, and only that',
    (long) => {
      const scene = defaultScene(1, long);
      const need = keepOutRadius(scene);
      const pitch = solverPitchFor(scene.board);
      const wide = band(long, need + pitch);
      const choice = chooseLamp(wide.grid, wide.target, scene);
      expect(choice).not.toBeNull();
      expect(Math.abs((choice?.y ?? Number.NaN) - 7)).toBeLessThanOrEqual(1.5 * pitch);
      const thin = band(long, need - 1.5 * pitch);
      expect(chooseLamp(thin.grid, thin.target, scene)).toBeNull();
    },
  );
});

describe('lampGate', () => {
  it('fires on a target too small round the lamp', () => {
    const scene = defaultScene(1, 200);
    const small = buildProfile(grid, mask(circle(0, 0, 45)), { x: 0, y: 0 });
    const gate = lampGate(small, scene, 0.55);
    expect(gate.pass).toBe(false);
    expect(gate.scaleNeeded).toBeGreaterThan(1.4);
    const big = buildProfile(grid, mask(circle(0, 0, 90)), { x: 0, y: 0 });
    expect(lampGate(big, scene, 0.55).pass).toBe(true);
  });
});
