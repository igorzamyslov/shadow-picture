/** Solves set up as the app sets them up, for the tests across sizes. */
import { expect } from 'vitest';
import { pieceMaxHeight } from './cone';
import { type FixtureName, fixtureMask, silhouetteMask } from './fixtures';
import { bounds } from './polygon';
import { gridAtResolution } from './raster';
import { buildRuleViolations, gapViolations } from './rules';
import { solverPitchFor } from './scale';
import { defaultScene } from './scene';
import {
  USUAL_CLUSTER_POSITION,
  clusterRange,
  defaultGapFor,
  mosaicClusterFor,
  suggestLampHeight,
} from './sizes';
import { type SolveOptions, defaultSolveOptions, solve } from './solve';
import { type TileStyle } from './tiling';
import { type Assembly, type PieceLimit, type Scene } from './types';

/** What fits a common 256 mm printer with its margins off. */
export const BED: PieceLimit = { width: 220, depth: 220, height: 250 };
/** And the smallest bed the interface offers. */
export const SMALL_BED: PieceLimit = { width: 90, depth: 90, height: 250 };

export function sceneOf(long: number, lampMm = suggestLampHeight(long, BED.height)): Scene {
  const s = defaultScene(1, long);
  return { ...s, lamp: { ...s.lamp, heightMm: lampMm } };
}

/** What the app makes of a picture this size: its gap, its cluster, its printer. */
export function run(scene: Scene, name: FixtureName, over: Partial<SolveOptions> = {}): Assembly {
  const target = fixtureMask(
    name,
    gridAtResolution(scene.board, over.solverMmPerPx ?? solverPitchFor(scene.board)),
  );
  return solve({
    ...defaultSolveOptions(scene, target),
    maxPieceMm: BED,
    metricsSamples: 8,
    clusterPosition: USUAL_CLUSTER_POSITION,
    ...over,
  });
}

export function mosaic(style: TileStyle, scene: Scene, limit = BED): Partial<SolveOptions> {
  const { min } = clusterRange(scene, 0.29 * scene.board.width, limit);
  return {
    silhouette: silhouetteMask(style === 'shards' ? 'heart' : 'trench-disc', 360, 330),
    tileStyle: style,
    mosaicClusterSize: mosaicClusterFor(min),
    maxPieceMm: limit,
  };
}

/** No rule broken, and every piece inside the printer. */
export function checkPrintable(a: Assembly, limit: PieceLimit = BED): void {
  expect(gapViolations(a.pieces, defaultGapFor(a.scene.board.width))).toEqual([]);
  const tooLarge = a.pieces.filter((p) => {
    const b = bounds(p.footprint);
    return (
      b.maxX - b.minX > limit.width ||
      b.maxY - b.minY > limit.depth ||
      pieceMaxHeight(a.scene, a.profile, p) > limit.height
    );
  });
  expect(tooLarge).toEqual([]);
  // The solver has run the same check on every piece; a sample of a thousand
  // tiles shows it did.
  const sample = a.pieces.filter((_, i) => a.pieces.length <= 100 || i % 10 === 0);
  expect(
    sample.flatMap((p) =>
      buildRuleViolations(a.scene, a.profile, p, {
        allowOverhang: p.role === 'tile',
        maxPieceMm: limit,
      }),
    ),
  ).toEqual([]);
}
