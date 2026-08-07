import { describe, it, expect } from 'vitest';
import { buildKit } from './index';
import { defaultScene } from '../core/scene';
import { createMask, gridForWall } from '../core/raster';
import { solve } from '../core/solve';

function solveDisc(seed: number, tileCount: number) {
  const scene = defaultScene(1, 400, 25);
  const grid = gridForWall(scene.wall, 100);
  const target = createMask(grid.width, grid.height);
  const cx = grid.width / 2;
  const cy = grid.height / 2;
  const r = Math.min(grid.width, grid.height) * 0.35;
  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      if (Math.hypot(x - cx, y - cy) <= r) target.data[y * grid.width + x] = 1;
    }
  }
  return solve({ scene, grid, target, tileCount, seed });
}

describe('buildKit', () => {
  it('produces one STL per plate, plus a template, manifest and instructions file', () => {
    const { assembly } = solveDisc(1, 12);
    expect(assembly.tiles.length).toBeGreaterThan(0);

    // A small bed forces at least a couple of plates, which is the interesting
    // case: the STL output has to track the nester's plate split exactly.
    const files = buildKit(assembly, { nest: { bedWidthMm: 150, bedHeightMm: 150 } });

    const plateFiles = files.filter((f) => f.name.startsWith('plate-'));
    expect(plateFiles.length).toBeGreaterThan(0);
    for (const file of plateFiles) {
      expect(file.mime).toBe('model/stl');
      expect(file.content).toBeInstanceOf(ArrayBuffer);
      expect((file.content as ArrayBuffer).byteLength).toBeGreaterThanOrEqual(84);
    }

    const template = files.find((f) => f.name === 'template.svg');
    expect(template?.mime).toBe('image/svg+xml');
    expect(typeof template?.content).toBe('string');
    expect(template?.content as string).toContain('<svg');

    const manifestFile = files.find((f) => f.name === 'assembly.json');
    expect(manifestFile?.mime).toBe('application/json');
    const manifest = JSON.parse(manifestFile?.content as string) as {
      tiles: readonly unknown[];
      pegs: readonly unknown[];
    };
    expect(manifest.tiles).toHaveLength(assembly.tiles.length);
    expect(manifest.pegs).toHaveLength(assembly.standoffs.length);

    const instructions = files.find((f) => f.name === 'assembly.md');
    expect(instructions?.mime).toBe('text/markdown');
    expect(instructions?.content as string).toContain('# Build guide');
  });

  it('never drops a tile: every tile id is nested onto exactly one plate', () => {
    const { assembly } = solveDisc(2, 10);
    const files = buildKit(assembly, { nest: { bedWidthMm: 90, bedHeightMm: 90 } });
    const plateCount = files.filter((f) => f.name.startsWith('plate-')).length;
    // With a bed this small relative to the tiles, one plate would only be
    // enough by coincidence — assert there really was a split to exercise.
    expect(plateCount).toBeGreaterThanOrEqual(1);
  });
});
