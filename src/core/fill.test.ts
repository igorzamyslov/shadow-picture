import { describe, it, expect } from 'vitest';
import { fillSilhouette, fitSilhouette } from './fill';
import { solve } from './solve';
import { mulberry32 } from './random';
import { type GridSpec, type Mask, countTrue, createMask, gridForWall } from './raster';
import { defaultScene, magnificationBand } from './scene';
import { footprintMask, renderSoftShadow, shadowMetrics } from './shadow';
import { type SceneConfig } from './types';

const scene: SceneConfig = defaultScene(1, 400, 25);
const grid: GridSpec = gridForWall(scene.wall, 110);
const band = magnificationBand(scene, 30);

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

/** A heart, in its own image coordinates rather than world ones. */
function heartImage(size = 64): Mask {
  const mask = createMask(size, size);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const x = (i / size - 0.5) * 2.5;
      const y = (0.62 - j / size) * 2.5;
      const t = x * x + y * y - 1;
      if (t * t * t - x * x * y * y * y <= 0) mask.data[j * size + i] = 1;
    }
  }
  return mask;
}

describe('fitSilhouette', () => {
  it('places the shape over the stones rather than at the origin', () => {
    const { assembly } = solve({ scene, grid, target: disc(150), seed: 4 });
    const projected = fitSilhouette(grid, heartImage(), assembly.pieces);
    expect(countTrue(projected)).toBeGreaterThan(0);
    // Nearly every footprint should land inside the chosen placement, since
    // that is exactly what the search maximises.
    const prints = footprintMask(grid, assembly.pieces);
    let inside = 0;
    let total = 0;
    for (let i = 0; i < prints.data.length; i++) {
      if (prints.data[i] !== 1) continue;
      total++;
      if (projected.data[i] === 1) inside++;
    }
    expect(inside / total).toBeGreaterThan(0.85);
  });

  it('is empty when there is nothing to fit around', () => {
    expect(countTrue(fitSilhouette(grid, heartImage(), []))).toBe(0);
  });

  it('is empty for an empty silhouette', () => {
    const { assembly } = solve({ scene, grid, target: disc(150), seed: 4 });
    expect(countTrue(fitSilhouette(grid, createMask(16, 16), assembly.pieces))).toBe(0);
  });
});

describe('fillSilhouette', () => {
  const target = disc(150);
  const base = solve({ scene, grid, target, seed: 4 }).assembly;
  const projected = fitSilhouette(grid, heartImage(), base.pieces);
  const added = fillSilhouette(
    {
      scene,
      grid,
      target,
      silhouette: projected,
      existing: base.pieces,
      stoneMm: 24,
      gapMm: 1.5,
      minFeatureMm: 2.5,
      maxMagnification: band.max,
    },
    mulberry32(7),
  );

  it('adds stones, all marked decorative with fresh ids', () => {
    expect(added.length).toBeGreaterThan(5);
    const ids = new Set(base.pieces.map((p) => p.id));
    for (const piece of added) {
      expect(piece.decorative).toBe(true);
      expect(ids.has(piece.id)).toBe(false);
      ids.add(piece.id);
    }
  });

  it('keeps every added stone inside the silhouette it is filling', () => {
    const prints = footprintMask(grid, added);
    let inside = 0;
    let total = 0;
    for (let i = 0; i < prints.data.length; i++) {
      if (prints.data[i] !== 1) continue;
      total++;
      if (projected.data[i] === 1) inside++;
    }
    expect(inside / total).toBeGreaterThan(0.9);
  });

  it('costs the picture nothing — precision must not fall', () => {
    // The whole premise: a stone whose sweep lands in already-dark area is free.
    const before = shadowMetrics(renderSoftShadow(grid, scene, base.pieces), target);
    const after = shadowMetrics(
      renderSoftShadow(grid, scene, [...base.pieces, ...added]),
      target,
    );
    expect(after.precision).toBeGreaterThan(before.precision - 0.03);
    expect(after.coverage).toBeGreaterThanOrEqual(before.coverage);
  });

  it('never overlaps a stone that was already standing', () => {
    const existing = footprintMask(grid, base.pieces);
    const fresh = footprintMask(grid, added);
    let clashes = 0;
    for (let i = 0; i < existing.data.length; i++) {
      if (existing.data[i] === 1 && fresh.data[i] === 1) clashes++;
    }
    expect(clashes).toBe(0);
  });

  it('adds nothing when the silhouette is already covered', () => {
    const covered = footprintMask(grid, base.pieces);
    const none = fillSilhouette(
      {
        scene,
        grid,
        target,
        silhouette: covered,
        existing: base.pieces,
        stoneMm: 24,
        gapMm: 1.5,
        minFeatureMm: 2.5,
        maxMagnification: band.max,
      },
      mulberry32(7),
    );
    expect(none.length).toBe(0);
  });

  it('adds nothing when the silhouette lies outside the picture', () => {
    // Nowhere to put a stone whose shadow would stay inside the target.
    const far = fill((x) => x > 180);
    const none = fillSilhouette(
      {
        scene,
        grid,
        target,
        silhouette: far,
        existing: base.pieces,
        stoneMm: 24,
        gapMm: 1.5,
        minFeatureMm: 2.5,
        maxMagnification: band.max,
      },
      mulberry32(7),
    );
    expect(none.length).toBe(0);
  });
});

describe('solve with a silhouette', () => {
  const target = disc(150);
  const plain = solve({ scene, grid, target, seed: 4 }).assembly;
  const shaped = solve({ scene, grid, target, silhouette: heartImage(), seed: 4 }).assembly;

  it('reports fill and containment, and does not wreck the picture', () => {
    expect(shaped.metrics.decorativeCount).toBeGreaterThan(0);
    expect(shaped.metrics.pieceCount).toBeGreaterThan(plain.metrics.pieceCount);
    expect(shaped.metrics.silhouetteContainment).toBeGreaterThan(0.85);
    expect(shaped.metrics.silhouetteFill).toBeGreaterThan(0.3);
    expect(shaped.metrics.precision).toBeGreaterThan(plain.metrics.precision - 0.05);
  });

  it('reports both as full when no silhouette is given', () => {
    expect(plain.metrics.silhouetteFill).toBe(1);
    expect(plain.metrics.silhouetteContainment).toBe(1);
    expect(plain.metrics.decorativeCount).toBe(0);
  });
});
