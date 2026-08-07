import { describe, it, expect } from 'vitest';
import { buildInstructions, buildManifest } from './manifest';
import { defaultScene } from '../core/scene';
import { createMask, gridForWall, type GridSpec, type Mask } from '../core/raster';
import { solve } from '../core/solve';

/** A filled disc target, big enough that the solver has real tiles to place. */
function discTarget(grid: GridSpec, radiusFraction = 0.35): Mask {
  const mask = createMask(grid.width, grid.height);
  const cx = grid.width / 2;
  const cy = grid.height / 2;
  const r = Math.min(grid.width, grid.height) * radiusFraction;
  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      if (Math.hypot(x - cx, y - cy) <= r) mask.data[y * grid.width + x] = 1;
    }
  }
  return mask;
}

function solveFixture(seed: number, tileCount: number) {
  const scene = defaultScene(1, 400, 25);
  const grid = gridForWall(scene.wall, 140);
  const target = discTarget(grid);
  return solve({ scene, grid, target, tileCount, seed });
}

describe('buildManifest', () => {
  const { assembly } = solveFixture(3, 20);

  it('has at least one tile to describe', () => {
    expect(assembly.tiles.length).toBeGreaterThan(0);
  });

  it('carries the scene, every tile and every peg', () => {
    const manifest = buildManifest(assembly);
    expect(manifest.scene.wall).toEqual(assembly.scene.wall);
    expect(manifest.scene.bulb.radius).toBe(assembly.scene.bulb.radius);
    expect(manifest.scene.frameDepth).toBe(assembly.scene.frameDepth);
    expect(manifest.tiles).toHaveLength(assembly.tiles.length);
    expect(manifest.pegs).toHaveLength(assembly.standoffs.length);
    for (const tile of manifest.tiles) {
      expect(tile.areaMm2).toBeGreaterThan(0);
    }
    expect(manifest.metrics).toEqual(assembly.metrics);
  });

  it('round-trips through JSON.parse(JSON.stringify(...)) unchanged', () => {
    const manifest = buildManifest(assembly);
    const roundTripped: unknown = JSON.parse(JSON.stringify(manifest));
    expect(roundTripped).toEqual(manifest);
  });
});

describe('buildInstructions', () => {
  it('reports the bulb height, peg count, filament volume, and the unshadeable-disc honesty note', () => {
    const { assembly } = solveFixture(7, 15);
    const manifest = buildManifest(assembly);
    const md = buildInstructions(assembly, manifest);

    expect(md).toContain(`${assembly.scene.bulb.center.z.toFixed(1)} mm`);
    expect(md).toContain(String(manifest.pegs.length));
    expect(md).toMatch(/cm³/);
    expect(md).toContain('bright disc');
    expect(md).toContain('not a defect');
    expect(md).toContain(assembly.metrics.unshadeableRadius.toFixed(1));
  });
});
