import { describe, expect, it } from 'vitest';
import { bounds, isSimple } from '../../core/polygon';
import { type Mask, gridAtResolution } from '../../core/raster';
import { solverPitchFor } from '../../core/scale';
import { solveWell } from '../../core/automatic';
import { clusterPositionFor } from '../../core/sizes';
import { DEFAULT_CLUSTER_SIZE } from '../../core/solve';
import { type Assembly, type Ring } from '../../core/types';
import { boardMask, fitMask } from '../pictures';
import { prepare, toneOf } from '../prepare';
import { DEFAULT_SETTINGS, sceneOf, silhouetteCluster, usableBed } from '../settings';
import { summarise } from '../summary';
import { EXAMPLES, type ExampleShape, OUTLINE_SIZE, outlineImage, outlineRing } from './index';

const shapes = EXAMPLES.flatMap((e) => (e.silhouette ? [e.picture, e.silhouette] : [e.picture]));

/** Solved as the page asks for it when the example is opened at the defaults. */
function solved(picture: ExampleShape, silhouette?: ExampleShape): Assembly {
  const s = DEFAULT_SETTINGS;
  const scene = sceneOf(s);
  const grid = gridAtResolution(scene.board, solverPitchFor(scene.board));
  const maskOf = ({ outline }: ExampleShape): Mask => {
    const { tone, threshold } = toneOf(outlineImage(outline));
    return prepare(tone, threshold, { threshold: 'auto', invert: false, keepMargins: true }).mask;
  };
  return solveWell({
    scene,
    target: boardMask(maskOf(picture), grid),
    ...(silhouette && {
      silhouette: fitMask(maskOf(silhouette), grid.width, grid.height),
      mosaicClusterSize: silhouetteCluster(s),
    }),
    pieces: s.pieces,
    clusterSize: DEFAULT_CLUSTER_SIZE,
    clusterPosition: clusterPositionFor(s.boardLongMm),
    maxPieceMm: usableBed(s),
    seed: s.seed,
    autoLamp: s.autoLamp,
  });
}

const ringDistanceOfEnds = (ring: Ring): number => {
  const [first, last] = [ring[0], ring.at(-1)];
  return first && last ? Math.hypot(first.x - last.x, first.y - last.y) : Infinity;
};

describe('the examples', () => {
  it.each(shapes)('$name is one closed outline, clear of its frame', ({ outline }) => {
    // One move, curves only, one close: no second part and no hole.
    expect(outline).toMatch(/^M[\d.]+ [\d.]+c[-\d. ]+z$/);
    const ring = outlineRing(outline);
    // The last curve ends where the first began, so that closing it adds no line.
    expect(ringDistanceOfEnds(ring)).toBeLessThan(10);
    expect(isSimple(ring)).toBe(true);
    const { minX, minY, maxX, maxY } = bounds(ring);
    expect(Math.min(minX, minY)).toBeGreaterThan(20);
    expect(Math.max(maxX, maxY)).toBeLessThan(OUTLINE_SIZE - 20);
  });

  it.each(EXAMPLES)('$name comes out well, with nothing to warn of', ({ picture, silhouette }) => {
    const assembly = solved(picture, silhouette);
    expect(assembly.metrics.iouBeyondCluster).toBeGreaterThanOrEqual(silhouette ? 0.95 : 0.96);
    expect(assembly.reasons).toEqual([]);
    // Nor in the page's own words, which speak of smaller things too (a part no block draws).
    const { autoLamp, pieces } = DEFAULT_SETTINGS;
    const said = summarise(assembly, {
      autoLamp,
      pieces,
      limit: usableBed(DEFAULT_SETTINGS),
      autoSilhouetteLamp: true,
      ownThreshold: false,
      speckled: false,
      plates: null,
    });
    expect(said.notes).toEqual([]);
  });
});

describe('outlineImage', () => {
  it('fills the outline in black on white, up as drawn, its edge smoothed', () => {
    // A triangle, wide at the foot.
    const image = outlineImage(
      'M200 100c0 0 100 200 100 200c0 0-200 0-200 0c0 0 100-200 100-200z',
      40,
    );
    const grey = (x: number, y: number): number => image.data[(y * 40 + x) * 4] ?? -1;
    expect(grey(20, 25)).toBe(0);
    expect(grey(20, 5)).toBe(255);
    expect(grey(12, 28)).toBe(0);
    expect(grey(12, 12)).toBe(255);
    const edge = grey(15, 19);
    expect(edge).toBeGreaterThan(0);
    expect(edge).toBeLessThan(255);
  });
});
