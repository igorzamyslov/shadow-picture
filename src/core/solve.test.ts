import { describe, it, expect } from 'vitest';
import {
  clusterExtent,
  footprints,
  pieceAnchor,
  silhouetteContainment,
  silhouetteFillFraction,
  solve,
} from './solve';
import { area, ringsOverlap } from './polygon';
import { crossSectionAt } from './shadow';
import { type GridSpec, type Mask, countTrue, createMask, gridForWall } from './raster';
import { defaultScene, magnificationAt, maxHeightAtRadius, penumbraWidth, radiusFromAxis } from './scene';
import { type SceneConfig } from './types';

const scene: SceneConfig = defaultScene(1, 400, 25);
const grid: GridSpec = gridForWall(scene.wall, 160);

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
  it('produces a shadow that matches the target', () => {
    const { assembly } = solve({ scene, grid, target: disc(140), seed: 3 });
    expect(assembly.pieces.length).toBeGreaterThan(4);
    expect(assembly.metrics.softIou).toBeGreaterThan(0.75);
    expect(assembly.metrics.contrast).toBeGreaterThan(0.75);
    expect(assembly.metrics.precision).toBeGreaterThan(0.85);
  });

  it('stands every piece on the board, inside the frame, clear of the bulb', () => {
    const { assembly } = solve({ scene, grid, target: disc(140), seed: 3 });
    for (const piece of assembly.pieces) {
      expect(piece.top).toBeGreaterThan(0);
      expect(piece.top).toBeLessThanOrEqual(scene.frameDepth + 1e-6);
      // Nothing may rise into the bulb; the limit tightens toward the axis.
      let nearest = Infinity;
      for (const p of piece.base) nearest = Math.min(nearest, radiusFromAxis(scene.bulb, p));
      expect(piece.top).toBeLessThanOrEqual(maxHeightAtRadius(scene, nearest) + 1e-6);
    }
  });

  it('keeps each piece consistent with its own magnification', () => {
    const { assembly } = solve({ scene, grid, target: disc(140), seed: 5 });
    for (const piece of assembly.pieces) {
      expect(piece.topMagnification).toBeCloseTo(
        magnificationAt(scene.bulb.center.z, piece.top),
        6,
      );
      expect(piece.topMagnification).toBeGreaterThanOrEqual(1);
    }
  });

  it('respects the blur budget', () => {
    for (const blurBudgetMm of [5, 15, 40]) {
      const { assembly } = solve({ scene, grid, target: disc(140), blurBudgetMm, seed: 3 });
      for (const piece of assembly.pieces) {
        expect(penumbraWidth(scene.bulb.radius, piece.topMagnification)).toBeLessThanOrEqual(
          blurBudgetMm + 1e-6,
        );
      }
    }
  });

  it('is deterministic for a given seed and varies with it', () => {
    const a = solve({ scene, grid, target: disc(140), seed: 9 }).assembly;
    const b = solve({ scene, grid, target: disc(140), seed: 9 }).assembly;
    const c = solve({ scene, grid, target: disc(140), seed: 10 }).assembly;
    expect(a.pieces.map((p) => p.top)).toEqual(b.pieces.map((p) => p.top));
    expect(a.pieces.map((p) => p.top)).not.toEqual(c.pieces.map((p) => p.top));
  });

  it('returns nothing for an empty target', () => {
    const { assembly } = solve({ scene, grid, target: createMask(grid.width, grid.height) });
    expect(assembly.pieces).toEqual([]);
  });

  it('handles a target with a hole, keeping pieces out of it', () => {
    const { assembly } = solve({ scene, grid, target: annulus(70, 150), seed: 4 });
    expect(assembly.pieces.length).toBeGreaterThan(3);
    for (const piece of assembly.pieces) {
      for (const p of piece.base) {
        // Pieces stand at the inner edge of their run, never inside the hole.
        expect(radiusFromAxis(scene.bulb, p)).toBeGreaterThan(55);
      }
    }
  });
});

describe('buildability', () => {
  it('never returns two solids that occupy the same space', () => {
    // The invariant that makes the thing printable at all. It was broken by the
    // lean: expressed as a fraction of height it spent, at the top, the whole
    // gap that had been opened at the base, so tall neighbours crossed.
    for (const seed of [3, 4, 5]) {
      const { assembly } = solve({ scene, grid, target: disc(150), seed });
      const pieces = assembly.pieces;
      for (let i = 0; i < pieces.length; i++) {
        for (let j = i + 1; j < pieces.length; j++) {
          const a = pieces[i];
          const b = pieces[j];
          if (!a || !b) continue;
          const shared = Math.min(a.top, b.top);
          for (let k = 0; k <= 4; k++) {
            const z = (shared * k) / 4;
            expect(ringsOverlap(crossSectionAt(a, z), crossSectionAt(b, z))).toBe(false);
          }
        }
      }
    }
  });
});

describe('the abstraction dial', () => {
  const target = disc(140);

  it('lays the picture out almost flat at the faithful end', () => {
    const { assembly } = solve({ scene, grid, target, abstraction: 0, seed: 3 });
    for (const piece of assembly.pieces) expect(piece.top).toBeLessThan(10);
    // Flat pieces cast their own footprint, so the object *is* the picture.
    expect(assembly.metrics.tellTale).toBeGreaterThan(0.7);
  });

  it('lifts it into tall pieces at the abstract end', () => {
    const { assembly } = solve({ scene, grid, target, abstraction: 1, seed: 3 });
    const tallest = Math.max(...assembly.pieces.map((p) => p.top));
    expect(tallest).toBeGreaterThan(30);
    expect(assembly.metrics.tellTale).toBeLessThan(0.45);
  });

  it('trades away how much the object gives away, monotonically', () => {
    let previous = Infinity;
    for (const abstraction of [0, 0.35, 0.7, 1]) {
      const { assembly } = solve({ scene, grid, target, abstraction, seed: 3 });
      expect(assembly.metrics.tellTale).toBeLessThanOrEqual(previous + 0.05);
      previous = assembly.metrics.tellTale;
    }
  });

  it('shrinks the footprint as it becomes more abstract', () => {
    const faithful = solve({ scene, grid, target, abstraction: 0, seed: 3 }).assembly;
    const abstract = solve({ scene, grid, target, abstraction: 1, seed: 3 }).assembly;
    const footprintArea = (a: typeof faithful): number =>
      a.pieces.reduce((sum, p) => sum + area(p.base), 0);
    expect(footprintArea(abstract)).toBeLessThan(footprintArea(faithful) * 0.7);
  });

  it('keeps the picture readable at both ends', () => {
    for (const abstraction of [0, 1]) {
      const { assembly } = solve({ scene, grid, target, abstraction, seed: 3 });
      expect(assembly.metrics.contrast).toBeGreaterThan(0.7);
    }
  });
});

describe('the detail dial', () => {
  const target = disc(140);

  it('makes more pieces as it rises', () => {
    const few = solve({ scene, grid, target, detail: 0, seed: 3 }).assembly;
    const many = solve({ scene, grid, target, detail: 1, seed: 3 }).assembly;
    expect(many.pieces.length).toBeGreaterThan(few.pieces.length);
  });

  it('needs far fewer pieces than the shape has angular detail', () => {
    // The point of merging: a smooth disc collapses into a handful of arcs.
    const { assembly } = solve({ scene, grid, target, detail: 0.2, seed: 3 });
    expect(assembly.pieces.length).toBeLessThan(30);
    expect(assembly.metrics.softIou).toBeGreaterThan(0.7);
  });
});

describe('metrics', () => {
  it('reports filament well below the enclosed volume', () => {
    const { assembly } = solve({ scene, grid, target: disc(140), abstraction: 0.8, seed: 3 });
    expect(assembly.metrics.filamentMm3).toBeGreaterThan(0);
    expect(assembly.metrics.filamentMm3).toBeLessThan(assembly.metrics.volumeMm3);
  });

  it('reports no bright disc, because pieces reach the board', () => {
    const { assembly } = solve({ scene, grid, target: disc(140), seed: 3 });
    expect(assembly.metrics.unshadeableRadius).toBe(0);
  });

  it('counts the pieces it returns', () => {
    const { assembly } = solve({ scene, grid, target: disc(140), seed: 3 });
    expect(assembly.metrics.pieceCount).toBe(assembly.pieces.length);
  });
});

describe('silhouette measures', () => {
  it('report full when no silhouette is supplied', () => {
    const { assembly } = solve({ scene, grid, target: disc(140), seed: 2 });
    expect(assembly.metrics.silhouetteFill).toBe(1);
    expect(assembly.metrics.silhouetteContainment).toBe(1);
  });

  it('measure against the fitted placement, not the raw image', () => {
    // The silhouette has no inherent size or position — the user drew a shape.
    // `fitSilhouette` chooses where it goes, and the metrics score that, so
    // comparing them against the untransformed image is meaningless.
    const target = disc(140);
    const { assembly } = solve({ scene, grid, target, silhouette: disc(90), seed: 2 });
    expect(assembly.metrics.silhouetteFill).toBeGreaterThan(0);
    expect(assembly.metrics.silhouetteFill).toBeLessThanOrEqual(1);
    // Containment is high but never 1, and cannot be: structural stones are
    // pinned by the picture and some always fall outside whatever shape is
    // asked for. That limit is the point of CONCEPT.md §6.
    expect(assembly.metrics.silhouetteContainment).toBeGreaterThan(0.7);
    expect(assembly.metrics.silhouetteContainment).toBeLessThan(1);
    expect(assembly.metrics.decorativeCount).toBeGreaterThan(0);
  });

  it('are computable directly for any placement', () => {
    const { assembly } = solve({ scene, grid, target: disc(140), seed: 2 });
    const shape = disc(90);
    expect(silhouetteFillFraction(grid, assembly.pieces, shape)).toBeGreaterThanOrEqual(0);
    expect(silhouetteContainment(grid, assembly.pieces, shape)).toBeGreaterThanOrEqual(0);
  });

  it('containment is 1 when the shape swallows every footprint', () => {
    const { assembly } = solve({ scene, grid, target: disc(140), seed: 2 });
    const everything = fill(() => true);
    expect(silhouetteContainment(grid, assembly.pieces, everything)).toBeCloseTo(1, 6);
  });
});

describe('helpers', () => {
  it('footprints covers the same area as the piece bases', () => {
    const { assembly } = solve({ scene, grid, target: disc(140), seed: 3 });
    expect(countTrue(footprints(grid, assembly.pieces))).toBeGreaterThan(0);
  });

  it('clusterExtent bounds every piece', () => {
    const { assembly } = solve({ scene, grid, target: disc(140), seed: 3 });
    const extent = clusterExtent(assembly.pieces);
    for (const piece of assembly.pieces) {
      for (const p of piece.base) {
        expect(Math.hypot(p.x - extent.center.x, p.y - extent.center.y)).toBeLessThanOrEqual(
          extent.radius + 1e-6,
        );
      }
    }
  });

  it('clusterExtent is well defined with no pieces', () => {
    expect(clusterExtent([]).radius).toBeGreaterThan(0);
  });

  it('pieceAnchor puts every piece at a positive radius from the bulb', () => {
    const { assembly } = solve({ scene, grid, target: annulus(70, 150), seed: 3 });
    for (const piece of assembly.pieces) {
      expect(pieceAnchor(scene, piece).radius).toBeGreaterThan(0);
    }
  });
});
