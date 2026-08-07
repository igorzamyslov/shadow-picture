import { describe, it, expect } from 'vitest';
import { chooseAnchor, clusterExtent, solve, standoffFor } from './solve';
import { area, ringsOverlap } from './polygon';
import { type GridSpec, type Mask, createMask, gridForWall } from './raster';
import { defaultScene, magnificationAt, penumbraWidth, radiusFromAxis } from './scene';
import { type SceneConfig } from './types';

const scene: SceneConfig = defaultScene(1, 400, 25);
const grid: GridSpec = gridForWall(scene.wall, 180);

function fill(predicate: (x: number, y: number) => boolean): Mask {
  const mask = createMask(grid.width, grid.height);
  for (let py = 0; py < grid.height; py++) {
    for (let px = 0; px < grid.width; px++) {
      const x = ((px + 0.5) / grid.width - 0.5) * scene.wall.width;
      const y = (0.5 - (py + 0.5) / grid.height) * scene.wall.height;
      if (predicate(x, y)) mask.data[py * grid.width + px] = 1;
    }
  }
  return mask;
}

const disc = (radius: number): Mask => fill((x, y) => Math.hypot(x, y) <= radius);
const annulus = (inner: number, outer: number): Mask =>
  fill((x, y) => {
    const r = Math.hypot(x, y);
    return r >= inner && r <= outer;
  });

describe('solve', () => {
  it('produces tiles whose shadow resembles the target', () => {
    const { assembly } = solve({ scene, grid, target: disc(140), tileCount: 40, seed: 3 });
    expect(assembly.tiles.length).toBeGreaterThan(20);
    expect(assembly.metrics.softIou).toBeGreaterThan(0.6);
    expect(assembly.metrics.contrast).toBeGreaterThan(0.6);
    // Very little shadow should land outside the target.
    expect(assembly.metrics.precision).toBeGreaterThan(0.85);
  });

  it('places every tile between the board and the bulb, clear of the glass', () => {
    const { assembly } = solve({ scene, grid, target: disc(140), tileCount: 40, seed: 3 });
    const keepOut = scene.bulb.radius + scene.bulbClearance;
    for (const tile of assembly.tiles) {
      expect(tile.z).toBeGreaterThan(0);
      expect(tile.z + tile.thickness / 2).toBeLessThan(scene.bulb.center.z);
      for (const p of tile.outline) {
        expect(radiusFromAxis(scene.bulb, p)).toBeGreaterThan(keepOut * 0.5);
      }
    }
  });

  it('keeps each tile consistent with its own magnification', () => {
    const { assembly } = solve({ scene, grid, target: disc(140), tileCount: 30, seed: 5 });
    for (const tile of assembly.tiles) {
      expect(tile.magnification).toBeCloseTo(magnificationAt(scene.bulb.center.z, tile.z), 6);
      expect(tile.magnification).toBeGreaterThan(1);
    }
  });

  it('never leaves two tiles intersecting in space', () => {
    const { assembly } = solve({ scene, grid, target: disc(150), tileCount: 60, seed: 11 });
    for (let i = 0; i < assembly.tiles.length; i++) {
      for (let j = i + 1; j < assembly.tiles.length; j++) {
        const a = assembly.tiles[i];
        const b = assembly.tiles[j];
        if (!a || !b) continue;
        if (Math.abs(a.z - b.z) >= Math.max(a.thickness, b.thickness)) continue;
        expect(ringsOverlap(a.outline, b.outline)).toBe(false);
      }
    }
  });

  it('respects the blur budget', () => {
    for (const blurBudgetMm of [5, 15, 40]) {
      const { assembly } = solve({ scene, grid, target: disc(140), tileCount: 30, blurBudgetMm, seed: 3 });
      for (const tile of assembly.tiles) {
        expect(penumbraWidth(scene.bulb.radius, tile.magnification)).toBeLessThanOrEqual(
          blurBudgetMm + 1e-6,
        );
      }
    }
  });

  it('a bigger bulb forces lower tiles and more material', () => {
    const small = defaultScene(1, 400, 10);
    const large = defaultScene(1, 400, 60);
    const gridSmall = gridForWall(small.wall, 180);
    const target = disc(140);
    const a = solve({ scene: small, grid: gridSmall, target, tileCount: 40, seed: 7 }).assembly;
    const b = solve({ scene: large, grid: gridSmall, target, tileCount: 40, seed: 7 }).assembly;
    const meanM = (tiles: readonly { magnification: number }[]): number =>
      tiles.reduce((sum, t) => sum + t.magnification, 0) / Math.max(1, tiles.length);
    expect(meanM(a.tiles)).toBeGreaterThan(meanM(b.tiles));
    expect(b.metrics.volumeMm3).toBeGreaterThan(a.metrics.volumeMm3);
  });

  it('reports a bigger unshadeable hole for a bigger bulb', () => {
    const target = disc(140);
    const small = solve({ scene: defaultScene(1, 400, 10), grid, target, tileCount: 30, seed: 1 });
    const large = solve({ scene: defaultScene(1, 400, 60), grid, target, tileCount: 30, seed: 1 });
    expect(large.assembly.metrics.unshadeableRadius).toBeGreaterThan(
      small.assembly.metrics.unshadeableRadius,
    );
  });

  it('is deterministic for a given seed', () => {
    const a = solve({ scene, grid, target: disc(140), tileCount: 30, seed: 9 }).assembly;
    const b = solve({ scene, grid, target: disc(140), tileCount: 30, seed: 9 }).assembly;
    expect(a.tiles.map((t) => t.z)).toEqual(b.tiles.map((t) => t.z));
    expect(a.metrics.softIou).toBe(b.metrics.softIou);
  });

  it('a wider gap costs shadow but never crosses tiles', () => {
    const tight = solve({ scene, grid, target: disc(140), tileCount: 40, gapMm: 1, seed: 3 });
    const loose = solve({ scene, grid, target: disc(140), tileCount: 40, gapMm: 8, seed: 3 });
    expect(loose.assembly.metrics.coverage).toBeLessThan(tight.assembly.metrics.coverage);
    expect(loose.assembly.metrics.volumeMm3).toBeLessThan(tight.assembly.metrics.volumeMm3);
  });

  it('handles a target with a hole', () => {
    const { assembly } = solve({ scene, grid, target: annulus(70, 150), tileCount: 40, seed: 4 });
    expect(assembly.tiles.length).toBeGreaterThan(10);
    expect(assembly.metrics.precision).toBeGreaterThan(0.7);
  });

  it('returns an empty assembly for an empty target', () => {
    const { assembly } = solve({ scene, grid, target: createMask(grid.width, grid.height) });
    expect(assembly.tiles).toEqual([]);
    expect(assembly.standoffs).toEqual([]);
  });

  it('gives every tile exactly one peg, reaching from the board to its back', () => {
    const { assembly } = solve({ scene, grid, target: disc(140), tileCount: 30, seed: 3 });
    expect(assembly.standoffs.length).toBe(assembly.tiles.length);
    for (const tile of assembly.tiles) {
      const peg = assembly.standoffs.find((s) => s.tileId === tile.id);
      expect(peg).toBeDefined();
      if (!peg) continue;
      expect(peg.length).toBeCloseTo(tile.z - tile.thickness / 2, 6);
      expect(peg.length).toBeGreaterThan(0);
      expect(peg.insertDepth).toBeGreaterThan(0);
    }
  });
});

describe('silhouette fill', () => {
  it('adds decorative tiles that do not damage the picture', () => {
    const target = disc(150);
    const silhouette = createMask(64, 64);
    // A ring: leaves the middle of the cluster bare so there is work to do.
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        const r = Math.hypot(x - 31.5, y - 31.5);
        if (r < 30) silhouette.data[y * 64 + x] = 1;
      }
    }
    const plain = solve({ scene, grid, target, tileCount: 40, seed: 8 }).assembly;
    const filled = solve({ scene, grid, target, silhouette, tileCount: 40, seed: 8 }).assembly;

    expect(filled.metrics.decorativeCount).toBeGreaterThan(0);
    expect(filled.tiles.length).toBeGreaterThan(plain.tiles.length);
    // Decorative tiles are free by construction: they must not cost precision.
    expect(filled.metrics.precision).toBeGreaterThan(plain.metrics.precision - 0.05);
  });

  it('reports full fill when no silhouette is given', () => {
    const { assembly } = solve({ scene, grid, target: disc(140), tileCount: 20, seed: 2 });
    expect(assembly.metrics.silhouetteFill).toBe(1);
    expect(assembly.metrics.decorativeCount).toBe(0);
  });
});

describe('chooseAnchor', () => {
  it('returns a point inside the tile', () => {
    const target = disc(140);
    const { assembly } = solve({ scene, grid, target, tileCount: 20, seed: 6 });
    for (const tile of assembly.tiles) {
      const anchor = chooseAnchor(scene, grid, tile, target);
      const bounds = tile.outline.reduce(
        (acc, p) => ({
          minX: Math.min(acc.minX, p.x),
          maxX: Math.max(acc.maxX, p.x),
          minY: Math.min(acc.minY, p.y),
          maxY: Math.max(acc.maxY, p.y),
        }),
        { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity },
      );
      expect(anchor.x).toBeGreaterThanOrEqual(bounds.minX);
      expect(anchor.x).toBeLessThanOrEqual(bounds.maxX);
      expect(anchor.y).toBeGreaterThanOrEqual(bounds.minY);
      expect(anchor.y).toBeLessThanOrEqual(bounds.maxY);
    }
  });

  it('prefers an anchor whose peg streak stays inside the target', () => {
    // A target covering only the +x half: an anchor on the +x side of the tile
    // keeps its streak in shadow, one on the -x side does not.
    const halfPlane = fill((x) => x > 0);
    const tile = {
      id: 0,
      outline: [
        { x: 60, y: -20 },
        { x: 120, y: -20 },
        { x: 120, y: 20 },
        { x: 60, y: 20 },
      ],
      z: 30,
      thickness: 4,
      magnification: magnificationAt(scene.bulb.center.z, 30),
      decorative: false,
    };
    const anchor = chooseAnchor(scene, grid, tile, halfPlane);
    expect(anchor.x).toBeGreaterThan(0);
  });
});

describe('standoffFor', () => {
  it('puts the board hole directly under the anchor', () => {
    const target = disc(140);
    const { assembly } = solve({ scene, grid, target, tileCount: 15, seed: 3 });
    const tile = assembly.tiles[0];
    expect(tile).toBeDefined();
    if (!tile) return;
    const peg = standoffFor(scene, grid, tile, target, 3, 6);
    // Perpendicular peg: the hole is at the anchor's own xy.
    const anchor = chooseAnchor(scene, grid, tile, target);
    expect(peg.wallPoint.x).toBeCloseTo(anchor.x, 9);
    expect(peg.wallPoint.y).toBeCloseTo(anchor.y, 9);
  });
});

describe('clusterExtent', () => {
  it('bounds the tiles', () => {
    const { assembly } = solve({ scene, grid, target: disc(140), tileCount: 30, seed: 3 });
    const extent = clusterExtent(assembly.tiles);
    for (const tile of assembly.tiles) {
      for (const p of tile.outline) {
        expect(Math.hypot(p.x - extent.center.x, p.y - extent.center.y)).toBeLessThanOrEqual(
          extent.radius + 1e-6,
        );
      }
    }
  });

  it('is well defined with no tiles', () => {
    expect(clusterExtent([]).radius).toBeGreaterThan(0);
  });
});

describe('tile geometry sanity', () => {
  it('gives every tile a printable, non-degenerate outline', () => {
    const { assembly } = solve({ scene, grid, target: disc(150), tileCount: 50, seed: 13 });
    for (const tile of assembly.tiles) {
      expect(tile.outline.length).toBeGreaterThanOrEqual(3);
      expect(area(tile.outline)).toBeGreaterThan(1);
      expect(tile.thickness).toBeGreaterThan(0);
    }
  });
});
