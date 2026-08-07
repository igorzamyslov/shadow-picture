import { describe, expect, it } from 'vitest';
import { buildInstructions, buildManifest } from './manifest';
import { area } from '../core/polygon';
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

describe('buildManifest', () => {
  it('survives a JSON.parse(JSON.stringify(...)) round trip', () => {
    const assembly = buildTestAssembly();
    const manifest = buildManifest(assembly);
    const roundTripped: unknown = JSON.parse(JSON.stringify(manifest));
    expect(roundTripped).toEqual(manifest);
  });

  it('carries scene, every piece, and the metrics', () => {
    const assembly = buildTestAssembly();
    const manifest = buildManifest(assembly);
    expect(manifest.scene.wall).toEqual(assembly.scene.wall);
    expect(manifest.scene.bulb).toEqual(assembly.scene.bulb);
    expect(manifest.scene.frameDepth).toBe(assembly.scene.frameDepth);
    expect(manifest.pieces).toHaveLength(assembly.pieces.length);
    expect(manifest.metrics).toEqual(assembly.metrics);

    for (let i = 0; i < assembly.pieces.length; i++) {
      const piece = assembly.pieces[i];
      const entry = manifest.pieces[i];
      if (!piece || !entry) continue;
      expect(entry.id).toBe(piece.id);
      expect(entry.top).toBe(piece.top);
      expect(entry.taper).toBe(piece.taper);
      expect(entry.lean).toEqual(piece.lean);
      expect(entry.topMagnification).toBe(piece.topMagnification);
      expect(entry.decorative).toBe(piece.decorative);
      expect(entry.base).toEqual(piece.base);
      expect(entry.baseAreaMm2).toBeCloseTo(area(piece.base), 6);
    }
  });
});

describe('buildInstructions', () => {
  it('reports filament from filamentMm3, not the larger enclosed volume', () => {
    const assembly = buildTestAssembly();
    const manifest = buildManifest(assembly);
    const md = buildInstructions(assembly, manifest);
    const filamentCm3 = assembly.metrics.filamentMm3 / 1000;
    expect(md).toContain(`${filamentCm3.toFixed(1)} cm³`);
    // The enclosed-volume figure would be noticeably larger; make sure it is
    // not the number that ended up in the text.
    const volumeCm3 = assembly.metrics.volumeMm3 / 1000;
    if (Math.abs(volumeCm3 - filamentCm3) > 0.1) {
      expect(md).not.toContain(`${volumeCm3.toFixed(1)} cm³`);
    }
  });

  it('states the bulb diameter and its exact mounting height', () => {
    const assembly = buildTestAssembly();
    const manifest = buildManifest(assembly);
    const md = buildInstructions(assembly, manifest);
    expect(md).toContain(`${(assembly.scene.bulb.radius * 2).toFixed(1)} mm diameter`);
    expect(md).toContain(`${assembly.scene.bulb.center.z.toFixed(1)} mm in front of the board`);
  });

  it('includes numbered build steps and the measured performance figures', () => {
    const assembly = buildTestAssembly();
    const manifest = buildManifest(assembly);
    const md = buildInstructions(assembly, manifest);
    expect(md).toContain('## Assembly');
    expect(md).toMatch(/1\..*plate/);
    expect(md).toContain('## Measured performance');
    expect(md).toContain(`${(assembly.metrics.softIou * 100).toFixed(1)}%`);
    expect(md).toContain(`${(assembly.metrics.tellTale * 100).toFixed(1)}%`);
    expect(md.toLowerCase()).toContain('lower is better');
  });
});
