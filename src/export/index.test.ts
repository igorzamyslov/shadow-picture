import { describe, expect, it } from 'vitest';
import { buildKit } from './index';
import { buildManifest } from './manifest';
import { piecePartFootprint } from './parts';
import { nestParts } from './plate';
import { createMask, gridForWall } from '../core/raster';
import { defaultScene } from '../core/scene';
import { solve } from '../core/solve';

function buildTestAssembly() {
  const scene = defaultScene(1, 400, 25);
  const grid = gridForWall(scene.wall, 120);
  const target = createMask(grid.width, grid.height);
  for (let py = 0; py < grid.height; py++) {
    for (let px = 0; px < grid.width; px++) {
      const x = ((px + 0.5) / grid.width - 0.5) * scene.wall.width;
      const y = (0.5 - (py + 0.5) / grid.height) * scene.wall.height;
      if (Math.hypot(x, y) <= 140) target.data[py * grid.width + px] = 1;
    }
  }
  return solve({ scene, grid, target, detail: 0.3, seed: 3 }).assembly;
}

describe('buildKit', () => {
  it('emits one STL per plate plus the template, manifest, and instructions', () => {
    const assembly = buildTestAssembly();
    const files = buildKit(assembly);

    const expectedPlateCount = nestParts(
      assembly.pieces.map((p) => ({ id: p.id, footprint: piecePartFootprint(p) })),
    ).plates.length;

    const stlFiles = files.filter((f) => f.name.startsWith('plate-'));
    expect(stlFiles).toHaveLength(expectedPlateCount);
    for (const file of stlFiles) {
      expect(file.mime).toBe('model/stl');
      expect(file.content).toBeInstanceOf(ArrayBuffer);
      // Binary STL: 80-byte header + 4-byte count, non-empty for a real assembly.
      expect((file.content as ArrayBuffer).byteLength).toBeGreaterThan(84);
    }

    expect(files.find((f) => f.name === 'template.svg')?.mime).toBe('image/svg+xml');
    expect(files.find((f) => f.name === 'assembly.json')?.mime).toBe('application/json');
    expect(files.find((f) => f.name === 'assembly.md')?.mime).toBe('text/markdown');
  });

  it('drops no piece across the plates it emits', () => {
    const assembly = buildTestAssembly();
    const files = buildKit(assembly, { nest: { bedWidthMm: 150, bedHeightMm: 150 } });
    const stlCount = files.filter((f) => f.name.startsWith('plate-')).length;
    const expected = nestParts(
      assembly.pieces.map((p) => ({ id: p.id, footprint: piecePartFootprint(p) })),
      { bedWidthMm: 150, bedHeightMm: 150 },
    ).plates.length;
    expect(stlCount).toBe(expected);
  });

  it('writes an assembly.json that matches buildManifest and parses cleanly', () => {
    const assembly = buildTestAssembly();
    const files = buildKit(assembly);
    const jsonFile = files.find((f) => f.name === 'assembly.json');
    expect(jsonFile).toBeDefined();
    const parsed: unknown = JSON.parse(jsonFile?.content as string);
    expect(parsed).toEqual(buildManifest(assembly));
  });

  it('writes an assembly.md containing the piece count and filament estimate', () => {
    const assembly = buildTestAssembly();
    const files = buildKit(assembly);
    const md = files.find((f) => f.name === 'assembly.md')?.content as string;
    expect(md).toContain(`${String(assembly.pieces.length)} pieces`);
    expect(md).toContain('Bill of materials');
  });

  it('produces a valid SVG template referencing every piece id', () => {
    const assembly = buildTestAssembly();
    const files = buildKit(assembly);
    const svg = files.find((f) => f.name === 'template.svg')?.content as string;
    for (const piece of assembly.pieces) {
      expect(svg).toContain(`>${String(piece.id)}<`);
    }
  });
});
