/** The orientation groove must never open a mesh, however sharp the block's corners are. */

import { describe, expect, it } from 'vitest';
import { fixtureMask } from '../core/fixtures';
import { meshOpenEdges, prismMesh } from '../core/mesh';
import { convexHull, distanceToSegment, isSimple, pointInRing } from '../core/polygon';
import { mulberry32 } from '../core/random';
import { gridAtResolution } from '../core/raster';
import { defaultScene } from '../core/scene';
import { defaultSolveOptions, solve } from '../core/solve';
import { type Piece, type Ring, type Vec2 } from '../core/types';
import {
  type PartOptions,
  STENCIL_NOTCH,
  orientationMark,
  partMesh,
  printedFootprint,
} from './parts';

describe('groove and thin corners', () => {
  // Real blocks whose needle-sharp corner the V used to cut through (head, 1200 mm board).
  const NEEDLES = [
    {
      lamp: { x: 67, y: 5 },
      footprint: [
        { x: -62.7649647789351, y: -63.85021201456402 },
        { x: -43.429533633567075, y: -63.850942166940975 },
        { x: -4.709917229357014, y: -59.938785620246755 },
        { x: -14.820946239265172, y: -56.66203014224747 },
        { x: -27.839879291628545, y: -56.6615385160281 },
        { x: -60.254874549623395, y: -59.93668810908653 },
      ],
    },
    {
      lamp: { x: 53, y: 13 },
      footprint: [
        { x: 78.99989129473657, y: -203.27699353055615 },
        { x: 95.68946000447555, y: -210.0614764982512 },
        { x: 145.3385635413685, y: -212.82481368954205 },
        { x: 152.49727349430123, y: -207.3676625502628 },
      ],
    },
  ];

  const base = defaultScene(1, 1200);

  /** Cuts the groove, checks the outline and the mesh, and returns the wall behind the tip. */
  function checkGroove(
    footprint: Ring,
    lamp: Vec2,
    id: string,
    size: PartOptions = {},
  ): number | null {
    const scene = { ...base, lamp: { ...base.lamp, ...lamp } };
    const piece: Piece = { id: 1, role: 'inner', plane: null, minHeightMm: 1.5, footprint };
    const mark = orientationMark(scene, piece, size);
    const ring = printedFootprint(scene, piece, size);
    expect(isSimple(ring), id).toBe(true);
    expect(meshOpenEdges(prismMesh(ring, 10)), id).toBe(0);
    if (!mark) return null;
    const tip = {
      x: mark.point.x - mark.outward.x * mark.depthMm,
      y: mark.point.y - mark.outward.y * mark.depthMm,
    };
    expect(pointInRing(footprint, tip), id).toBe(true);
    return Math.min(
      ...ring.map((p, i) => {
        const q = ring[(i + 1) % ring.length] ?? p;
        // The V's own two sides end at the tip.
        const own = [p, q].some((v) => Math.hypot(v.x - tip.x, v.y - tip.y) < 1e-9);
        return own ? Infinity : distanceToSegment(tip, p, q);
      }),
    );
  }

  it('keeps a wall behind the groove at needle-sharp corners', () => {
    for (const { footprint, lamp } of NEEDLES)
      expect(checkGroove(footprint, lamp, 'needle')).toBeGreaterThanOrEqual(0.8);
  });

  it('never opens a mesh: 2000 random blocks, slivers included', () => {
    const rng = mulberry32(7);
    let grooved = 0;
    for (let k = 0; k < 2000; k++) {
      const size = 3 + 60 * rng() ** 2;
      const flat = 0.1 + 0.9 * rng();
      const turn = rng() * Math.PI;
      const footprint = convexHull(
        Array.from({ length: 4 + Math.floor(rng() * 6) }, () => {
          const x = (rng() - 0.5) * size;
          const y = (rng() - 0.5) * size * flat;
          return {
            x: x * Math.cos(turn) - y * Math.sin(turn) + 80,
            y: x * Math.sin(turn) + y * Math.cos(turn),
          };
        }),
      );
      const wall = checkGroove(footprint, { x: 0, y: 0 }, `block ${String(k)}`);
      if (wall === null) continue;
      grooved++;
      expect(wall).toBeGreaterThanOrEqual(0.8);
      // Where there is room for a groove there is one with a stencil too, deeper if it can be.
      const deeper = checkGroove(footprint, { x: 0, y: 0 }, `stencil ${String(k)}`, STENCIL_NOTCH);
      expect(deeper).toBeGreaterThanOrEqual(0.8);
    }
    expect(grooved).toBeGreaterThan(1000);
  });

  it('never opens a mesh over real solves of several seeds and sizes', () => {
    for (const [size, seed] of [
      [250, 3],
      [600, 1],
      [1200, 2],
    ] as const) {
      const scene = defaultScene(1, size);
      const px = Math.max(1, size / 400);
      const solved = solve({
        ...defaultSolveOptions(scene, fixtureMask('head', gridAtResolution(scene.board, px))),
        pieces: 1,
        clusterSize: 0.45,
        gapMm: 0.6,
        seed,
        solverMmPerPx: px,
        metricsMmPerPx: 2 * px,
      });
      for (const piece of solved.pieces) {
        const mesh = partMesh(solved.scene, solved.profile, piece, { pitchMm: 3 });
        expect(meshOpenEdges(mesh), `${String(size)}/${String(seed)}/${String(piece.id)}`).toBe(0);
      }
    }
  }, 60_000);
});
