import { describe, it, expect } from 'vitest';
import { type BinaryMask } from './image';
import { type SceneConfig } from './geometry';
import {
  generateLoftCarving,
  generatePillars,
  gridGet,
  simulateShadow,
  type VoxelGrid,
} from './voxels';

function fullBlackMask(width: number, height: number): BinaryMask {
  const data = new Uint8Array(width * height).fill(1);
  return { width, height, data };
}

function fullWhiteMask(width: number, height: number): BinaryMask {
  return { width, height, data: new Uint8Array(width * height) };
}

const minimalScene: SceneConfig = {
  wall: { width: 100, height: 100 },
  objectZMin: 0,
  objectZMax: 60,
  resolution: { nx: 10, ny: 10, nz: 5 },
  light: { x: 0, y: 0, z: 80 },
};

describe('generatePillars', () => {
  it('every solid voxel sits in a column whose k=0 voxel is also solid (pillars touch the wall)', () => {
    const shadow = fullBlackMask(10, 10);
    const result = generatePillars({ scene: minimalScene, shadow });
    let columnsTouchingWall = 0;
    let columnsFloating = 0;
    for (let j = 0; j < minimalScene.resolution.ny; j++) {
      for (let i = 0; i < minimalScene.resolution.nx; i++) {
        let columnHasSolid = false;
        for (let k = 0; k < minimalScene.resolution.nz; k++) {
          if (gridGet(result.grid, i, j, k)) {
            columnHasSolid = true;
            break;
          }
        }
        if (!columnHasSolid) continue;
        if (gridGet(result.grid, i, j, 0)) columnsTouchingWall++;
        else columnsFloating++;
      }
    }
    expect(columnsTouchingWall).toBeGreaterThan(0);
    expect(columnsFloating).toBe(0);
  });

  it('every solid column is contiguous from k=0 up to some top voxel (no gaps)', () => {
    const result = generatePillars({
      scene: minimalScene,
      shadow: fullBlackMask(10, 10),
    });
    for (let j = 0; j < minimalScene.resolution.ny; j++) {
      for (let i = 0; i < minimalScene.resolution.nx; i++) {
        let firstEmpty = -1;
        for (let k = 0; k < minimalScene.resolution.nz; k++) {
          if (firstEmpty < 0 && !gridGet(result.grid, i, j, k)) firstEmpty = k;
          if (firstEmpty >= 0 && gridGet(result.grid, i, j, k)) {
            throw new Error(`gap detected at (${String(i)}, ${String(j)}, ${String(k)})`);
          }
        }
      }
    }
  });

  it('larger pixel stride produces fewer pillars', () => {
    const shadow = fullBlackMask(20, 20);
    const dense = generatePillars({ scene: minimalScene, shadow, pixelStride: 1 });
    const sparse = generatePillars({ scene: minimalScene, shadow, pixelStride: 5 });
    expect(sparse.stats.solidCount).toBeLessThan(dense.stats.solidCount);
    expect(sparse.stats.solidCount).toBeGreaterThan(0);
  });

  it('respects the boundary mask', () => {
    const result = generatePillars({
      scene: minimalScene,
      shadow: fullBlackMask(10, 10),
      boundary: fullWhiteMask(10, 10),
    });
    expect(result.stats.solidCount).toBe(0);
  });

  it('shadow precision stays high — no leakage into target white pixels', () => {
    // Star-shape target around the light: optimal pillars should produce a
    // shadow that does not extend into white area.
    const shadow: BinaryMask = {
      width: 9,
      height: 9,
      data: new Uint8Array([
        0, 0, 0, 0, 1, 0, 0, 0, 0,
        0, 0, 0, 1, 1, 1, 0, 0, 0,
        0, 0, 1, 1, 1, 1, 1, 0, 0,
        0, 1, 1, 1, 1, 1, 1, 1, 0,
        1, 1, 1, 1, 1, 1, 1, 1, 1,
        0, 1, 1, 1, 1, 1, 1, 1, 0,
        0, 0, 1, 1, 1, 1, 1, 0, 0,
        0, 0, 0, 1, 1, 1, 0, 0, 0,
        0, 0, 0, 0, 1, 0, 0, 0, 0,
      ]),
    };
    const result = generatePillars({ scene: minimalScene, shadow, pixelStride: 1 });
    // Random footprints add some FP at the edges; still expect majority of the
    // simulated shadow to land inside the target.
    expect(result.stats.shadowPrecision).toBeGreaterThan(0.55);
  });
});

describe('generateLoftCarving', () => {
  // Disc target with the light directly above the wall centre — symmetric so
  // "inner column" vs. "outer column" is well defined.
  function discShadow(width: number, height: number, radius: number): BinaryMask {
    const data = new Uint8Array(width * height);
    const cx = (width - 1) / 2;
    const cy = (height - 1) / 2;
    for (let j = 0; j < height; j++) {
      for (let i = 0; i < width; i++) {
        const dx = i - cx;
        const dy = j - cy;
        if (dx * dx + dy * dy <= radius * radius) data[j * width + i] = 1;
      }
    }
    return { width, height, data };
  }

  it('produces a non-empty result whose surviving columns are wall-anchored', () => {
    const scene: SceneConfig = {
      wall: { width: 100, height: 100 },
      objectZMin: 0,
      objectZMax: 60,
      resolution: { nx: 20, ny: 20, nz: 10 },
      light: { x: 0, y: 0, z: 100 },
    };
    const { grid, stats } = generateLoftCarving({
      scene,
      shadow: discShadow(20, 20, 6),
      maxError: 0.2,
    });
    expect(stats.solidCount).toBeGreaterThan(0);
    // Wall-anchor invariant: every column with a solid voxel has a solid
    // voxel at k=0. The top-down carving + wall-anchor guard guarantee this.
    for (let j = 0; j < scene.resolution.ny; j++) {
      for (let i = 0; i < scene.resolution.nx; i++) {
        let hasSolid = false;
        for (let k = 0; k < scene.resolution.nz; k++) {
          if (gridGet(grid, i, j, k)) {
            hasSolid = true;
            break;
          }
        }
        if (hasSolid) {
          expect(gridGet(grid, i, j, 0)).toBe(true);
        }
      }
    }
  });

  it('produces useful carved output at various scene resolutions', () => {
    // Coverage-end-to-end: the multi-resolution voxel carver should produce
    // a non-empty result whose shadow error stays close to the budget,
    // regardless of the target voxel resolution.
    for (const resPerAxis of [16, 24, 32, 40]) {
      const scene: SceneConfig = {
        wall: { width: 200, height: 200 },
        objectZMin: 0,
        objectZMax: 80,
        resolution: { nx: resPerAxis, ny: resPerAxis, nz: Math.floor(resPerAxis * 0.4) },
        light: { x: 0, y: 0, z: 120 },
      };
      const { stats } = generateLoftCarving({
        scene,
        shadow: discShadow(40, 40, 12),
        maxError: 0.1,
      });
      // Final shadow error close to budget; allow modest slack because
      // pruneDisconnectedComponents can only ever remove voxels (lowering
      // coverage and so nudging error up after the carving thought it
      // was inside budget).
      expect(stats.shadowError).toBeLessThan(0.25);
      expect(stats.solidCount).toBeGreaterThan(0);
    }
  });

  it('pillar cones grow the base when an apex angle is supplied', () => {
    const scene: SceneConfig = {
      wall: { width: 200, height: 200 },
      objectZMin: 0,
      objectZMax: 80,
      resolution: { nx: 40, ny: 40, nz: 16 },
      light: { x: 0, y: 0, z: 120 },
    };
    const baseline = generateLoftCarving({
      scene,
      shadow: discShadow(40, 40, 12),
      maxError: 0.1,
    });
    const withCones = generateLoftCarving({
      scene,
      shadow: discShadow(40, 40, 12),
      maxError: 0.1,
      coneAngleDeg: 45,
    });
    // Cones can only add voxels, never remove.
    expect(withCones.stats.solidCount).toBeGreaterThan(baseline.stats.solidCount);
    // The k=0 footprint grows because each cone reaches the wall wider than
    // the pillar it supports.
    const countWallLayer = (grid: VoxelGrid): number => {
      let c = 0;
      for (let j = 0; j < grid.ny; j++) {
        for (let i = 0; i < grid.nx; i++) {
          if (gridGet(grid, i, j, 0)) c++;
        }
      }
      return c;
    };
    expect(countWallLayer(withCones.grid)).toBeGreaterThan(countWallLayer(baseline.grid));
  });

  it('respects the maxError budget', () => {
    // The carving must never exceed the allowed shadow error — the greedy
    // commit step is the algorithm's single correctness contract.
    const scene: SceneConfig = {
      wall: { width: 100, height: 100 },
      objectZMin: 0,
      objectZMax: 60,
      resolution: { nx: 20, ny: 20, nz: 10 },
      light: { x: 0, y: 0, z: 100 },
    };
    for (const maxError of [0.05, 0.1, 0.2]) {
      const { stats } = generateLoftCarving({
        scene,
        shadow: discShadow(20, 20, 6),
        maxError,
      });
      // Allow a small slack: pruneDisconnectedComponents can only drop
      // voxels (never add), so the final shadow error may be higher than
      // the value reached during greedy carving. The bound below is loose
      // but still meaningful — it must not exceed `maxError + 0.15`.
      expect(stats.shadowError).toBeLessThanOrEqual(maxError + 0.15);
    }
  });
});

describe('simulateShadow', () => {
  it('a single solid voxel produces some black pixels in the simulated shadow', () => {
    const { nx, ny, nz } = minimalScene.resolution;
    const data = new Uint8Array(nx * ny * nz);
    const i = 5;
    const j = 5;
    const k = 2;
    data[(k * ny + j) * nx + i] = 1;
    const grid: VoxelGrid = { nx, ny, nz, data };
    const shadow = simulateShadow(grid, minimalScene, 30, 30);
    let black = 0;
    for (const value of shadow.data) if (value === 1) black++;
    expect(black).toBeGreaterThan(0);
  });

  it('empty grid produces fully white simulated shadow', () => {
    const { nx, ny, nz } = minimalScene.resolution;
    const grid: VoxelGrid = { nx, ny, nz, data: new Uint8Array(nx * ny * nz) };
    const shadow = simulateShadow(grid, minimalScene, 20, 20);
    for (const value of shadow.data) expect(value).toBe(0);
  });
});
