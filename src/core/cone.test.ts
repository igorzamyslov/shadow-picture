import { describe, expect, it } from 'vitest';
import { coneHeight, pieceHeight, pieceMaxHeight } from './cone';
import { buildProfile } from './profile';
import { createMask, gridAtResolution, rasterizeRing } from './raster';
import { defaultScene, glassClearHeight } from './scene';
import { type Piece, type Ring } from './types';

const scene = defaultScene(1, 200);
const grid = gridAtResolution(scene.board, 0.5);
const disc: Ring = Array.from({ length: 240 }, (_, i) => ({
  x: 80 * Math.cos((i * 2 * Math.PI) / 240),
  y: 80 * Math.sin((i * 2 * Math.PI) / 240),
}));
const m = createMask(grid.width, grid.height);
rasterizeRing(grid, disc, m);
const profile = buildProfile(grid, m, { x: 0, y: 0 }, { filterRadiusMm: 0 });
const b = profile.runs[0]?.[0]?.b ?? 0;

function box(r0: number, r1: number, w: number): Ring {
  return [
    { x: r0, y: -w / 2 },
    { x: r1, y: -w / 2 },
    { x: r1, y: w / 2 },
    { x: r0, y: w / 2 },
  ];
}

describe('cone', () => {
  it('is Lz·(1 − r/b) inside the target and 0 outside', () => {
    expect(coneHeight(scene, profile, 40, 0.01)).toBeCloseTo(
      40 * (1 - Math.hypot(40, 0.01) / b),
      9,
    );
    expect(coneHeight(scene, profile, 90, 0)).toBe(0);
  });

  it('caps a piece by the cone, its plane and the glass, never below h_min', () => {
    const rim: Piece = {
      id: 0,
      footprint: box(40, 50, 8),
      role: 'rim',
      plane: null,
      minHeightMm: 1.5,
    };
    expect(pieceHeight(scene, profile, rim, 45, 0.01)).toBeCloseTo(
      40 * (1 - Math.hypot(45, 0.01) / b),
      9,
    );
    expect(pieceHeight(scene, profile, rim, 60, 0)).toBe(0);
    const inner: Piece = { ...rim, role: 'inner', plane: { z0: 5, gx: 0, gy: 0 } };
    expect(pieceHeight(scene, profile, inner, 45, 0.01)).toBe(5);
    const low: Piece = { ...rim, plane: { z0: -3, gx: 0, gy: 0 } };
    expect(pieceHeight(scene, profile, low, 45, 0.01)).toBe(1.5);
    const near: Piece = { ...rim, footprint: box(16, 24, 8) };
    expect(pieceHeight(scene, profile, near, 17, 0.01)).toBeCloseTo(
      glassClearHeight(scene, Math.hypot(17, 0.01)),
      9,
    );
  });

  it('a rim piece on the cone peaks innermost', () => {
    const rim: Piece = {
      id: 0,
      footprint: box(40, 50, 4),
      role: 'rim',
      plane: null,
      minHeightMm: 1.5,
    };
    expect(pieceMaxHeight(scene, profile, rim)).toBeGreaterThan(40 * (1 - 40.2 / b));
  });
});

describe('pieceMaxHeight', () => {
  /** Densest practical lattice over the footprint: a lower bound on the true peak. */
  function dense(piece: Piece, step = 0.02): number {
    const xs = piece.footprint.map((p) => p.x);
    const ys = piece.footprint.map((p) => p.y);
    let best = 0;
    for (let y = Math.min(...ys); y <= Math.max(...ys); y += step) {
      for (let x = Math.min(...xs); x <= Math.max(...xs); x += step)
        best = Math.max(best, pieceHeight(scene, profile, piece, x, y));
    }
    return best;
  }
  // Skewed quads across the cone–glass ridge (r* ≈ 26 mm for b ≈ 80), where
  // the peak is a crease the old 0.5 mm lattice missed by up to 0.2 mm.
  const skew: Ring = [
    { x: 17, y: -3 },
    { x: 34, y: -6.3 },
    { x: 31, y: 7.1 },
    { x: 19.4, y: 4.2 },
  ];
  const cases: [string, Piece][] = [
    ['cone and glass', { id: 1, footprint: skew, role: 'rim', plane: null, minHeightMm: 1.5 }],
    [
      'tilted plane too',
      {
        id: 2,
        footprint: skew,
        role: 'inner',
        plane: { z0: 30, gx: -0.25, gy: 0.4 },
        minHeightMm: 1.5,
      },
    ],
  ];
  it.each(cases)('%s: never below the true peak, within 0.02 mm of it', (_, piece) => {
    const exact = pieceMaxHeight(scene, profile, piece);
    const lattice = dense(piece);
    expect(exact).toBeGreaterThanOrEqual(lattice - 1e-9);
    expect(exact - lattice).toBeLessThan(0.02);
  });
});
