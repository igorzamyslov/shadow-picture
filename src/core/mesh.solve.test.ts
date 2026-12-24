import { describe, expect, it } from 'vitest';
import { type FixtureName, fixtureMask } from './fixtures';
import { checkPieceMesh, facetChecks, loweringAwayFromCliffs } from './mesh.testutil';
import { gridAtResolution } from './raster';
import { defaultScene } from './scene';
import { defaultSolveOptions, solve } from './solve';

describe('pieceMesh on real solves', () => {
  const scene = defaultScene(1, 400);
  const grid = gridAtResolution(scene.board, 0.5);
  const cases: readonly (readonly [FixtureName, number])[] = [
    ['blob', 1],
    ['head', 1],
    ['bird', 1],
    ['bird', 2],
  ];

  it.each(cases)(
    '%s, seed %i: closed, on the analytic top, under it and clear of the glass',
    (name, seed) => {
      const a = solve({
        ...defaultSolveOptions(scene, fixtureMask(name, grid)),
        seed,
        metricsMmPerPx: 2,
      });
      expect(a.pieces.length).toBeGreaterThan(30);
      const sum = { lowered: 0, top: 0, triangles: 0 };
      const worst = { above: 0, below: 0, glass: Number.POSITIVE_INFINITY };
      for (const piece of a.pieces) {
        const c = checkPieceMesh(a.scene, a.profile, piece);
        sum.lowered += c.lowered;
        sum.top += c.top;
        // A nearly horizontal footprint edge once made a single 37 mm chord
        // across the top; on the bird it rose 5 mm into the glass keep-out.
        const f = facetChecks(a.scene, a.profile, piece);
        worst.above = Math.max(worst.above, f.above);
        worst.glass = Math.min(worst.glass, f.glass);
        // The bird has cliffs of up to ~17 mm at the wing tips: the horizontal
        // slabs chamfered 15 mm off its tops, the blob's 0.6 and the head's 1.7.
        const l = loweringAwayFromCliffs(a.scene, a.profile, piece);
        worst.below = Math.max(worst.below, l.max);
        sum.triangles += l.triangles;
      }
      // The cone's bin steps are walls, not chamfers: the tops stay on the cone.
      expect(sum.lowered / sum.top).toBeLessThan(0.05);
      expect(worst.above).toBeLessThanOrEqual(0.15);
      expect(worst.below).toBeLessThan(0.15);
      // Float32 vertices: a micron of slack, far below the 6 mm clearance.
      expect(worst.glass).toBeGreaterThan(-1e-3);
      // The kit exporter meshes every piece: the rays add posts along each
      // cliff, but must not double the size (the slabs gave 64k on the bird,
      // the rays about 112k).
      expect(sum.triangles).toBeLessThan(130_000);
    },
  );
});
