import { describe, expect, it } from 'vitest';
import { fixtureMask } from './fixtures';
import { chooseLamp, lampEdgeMargin } from './profile';
import { createMask, gridAtResolution } from './raster';
import { lampPitchFor, meshPitchFor, metricsPitchFor, solverPitchFor } from './scale';
import { defaultScene, sceneProblems } from './scene';
import {
  DEFAULT_MOSAIC_CLUSTER_SIZE,
  USUAL_CLUSTER_POSITION,
  clusterAt,
  clusterPositionFor,
  clusterRange,
  defaultGapFor,
  mosaicClusterFor,
  suggestLampHeight,
} from './sizes';
import { defaultSolveOptions, solve } from './solve';
import { type PieceLimit, type Scene } from './types';

/** What fits a common 256 mm printer with its margins off. */
const BED: PieceLimit = { width: 220, depth: 220, height: 250 };
const board = (long: number): { width: number; height: number } => ({ width: long, height: long });

function sceneOf(long: number, lampMm = suggestLampHeight(long, BED.height)): Scene {
  const s = defaultScene(1, long);
  return { ...s, lamp: { ...s.lamp, heightMm: lampMm } };
}

describe('pitches follow the board', () => {
  it('stay as they were up to 400 mm, then grow so the rasters do not', () => {
    for (const long of [100, 150, 400]) {
      const b = board(long);
      expect([
        solverPitchFor(b),
        metricsPitchFor(b),
        lampPitchFor(b),
        meshPitchFor(defaultScene(1, long)),
      ]).toEqual([0.5, 1, 2, 1]);
    }
    for (const long of [1200, 10_000]) {
      expect(long / solverPitchFor(board(long))).toBe(800);
      expect(long / metricsPitchFor(board(long))).toBe(400);
      expect(long / meshPitchFor(defaultScene(1, long))).toBe(400);
    }
    expect(solverPitchFor({ width: 300, height: 1200 })).toBe(1.5);
  });
});

/** Every size the interface offers, in steps of 1 %. */
const SIZES = Array.from({ length: 424 }, (_, i) => Math.min(10_000, 150 * 1.01 ** i));

/** The sizes at which `f` falls below its value one step earlier. */
function drops(f: (long: number) => number): number[] {
  return SIZES.filter((long, i) => i > 0 && f(long) < f(SIZES[i - 1] ?? long));
}

describe('clusterPositionFor', () => {
  it('is the usual place up to 400 mm, the most compact from 800 mm, and falls evenly between', () => {
    expect([150, 400].map(clusterPositionFor)).toEqual([
      USUAL_CLUSTER_POSITION,
      USUAL_CLUSTER_POSITION,
    ]);
    expect(clusterPositionFor(600)).toBeCloseTo(USUAL_CLUSTER_POSITION / 2);
    expect([800, 10_000].map(clusterPositionFor)).toEqual([0, 0]);
  });
});

describe('suggestLampHeight', () => {
  it('gives a valid scene at every size, never lower for a larger board nor past the printer', () => {
    expect(SIZES.at(-1)).toBe(10_000);
    for (const bed of [Number.POSITIVE_INFINITY, 250, 100, 50]) {
      const lamp = (long: number): number => suggestLampHeight(long, bed);
      expect(drops(lamp)).toEqual([]);
      expect(SIZES.filter((long) => sceneProblems(sceneOf(long, lamp(long))).length > 0)).toEqual(
        [],
      );
    }
    expect(suggestLampHeight(400)).toBe(40);
    expect(suggestLampHeight(10_000, 120)).toBeLessThan(suggestLampHeight(10_000));
  });
});

describe('defaultGapFor', () => {
  it('is 1 mm up to 400 mm and grows to a few millimetres at 10 m', () => {
    expect([150, 400, 1200, 3000, 6000, 10_000].map(defaultGapFor)).toEqual([
      1, 1, 1.6, 2.2, 3, 3.6,
    ]);
    expect(drops(defaultGapFor)).toEqual([]);
  });

  it('is what a solve uses when no gap is given', () => {
    const s = sceneOf(3000);
    const { gapMm, ...rest } = defaultSolveOptions(
      s,
      fixtureMask('head', gridAtResolution(s.board, 7.5)),
    );
    expect(gapMm).toBe(defaultGapFor(3000));
    const quick = { ...rest, solverMmPerPx: 7.5, metricsMmPerPx: 15, metricsSamples: 8 };
    expect(solve(quick).pieces).toEqual(solve({ ...quick, gapMm: defaultGapFor(3000) }).pieces);
  });
});

describe('mosaicClusterFor', () => {
  it('fits a silhouette at 0.65 on a small picture, less on a large one, never under 0.35', () => {
    const at = (long: number): number =>
      mosaicClusterFor(clusterRange(sceneOf(long), 0.3 * long, BED).min);
    expect([at(150), at(400)]).toEqual([DEFAULT_MOSAIC_CLUSTER_SIZE, DEFAULT_MOSAIC_CLUSTER_SIZE]);
    expect(at(1200)).toBeLessThan(0.5);
    expect(at(10_000)).toBe(0.35);
    expect(drops((long) => -at(long))).toEqual([]);
    // A printer that keeps the blocks out at the rim does not make it larger than usual.
    expect(mosaicClusterFor(0.9)).toBe(DEFAULT_MOSAIC_CLUSTER_SIZE);
  });
});

describe('clusterRange', () => {
  it('never asks for a wider cluster on a larger picture', () => {
    const range = (long: number): { min: number; max: number } =>
      clusterRange(sceneOf(long), 0.3 * long);
    expect(drops((long) => -range(long).min)).toEqual([]);
    expect(drops((long) => -range(long).max)).toEqual([]);
    expect(SIZES.filter((long) => range(long).min > range(long).max)).toEqual([]);
  });

  it('lets the blocks of a larger picture stand closer round the lamp', () => {
    const range = (long: number): { min: number; max: number } =>
      clusterRange(sceneOf(long), 0.29 * long);
    expect(range(400)).toEqual({ min: 0.45, max: 0.7 });
    expect(range(150).min).toBe(0.45);
    expect(range(1200).min).toBeLessThan(0.33);
    expect(range(3000).min).toBeLessThan(range(1200).min);
    expect(range(10_000).min).toBeLessThan(range(3000).min);
  });

  it('keeps blocks no taller than the printer', () => {
    const high = sceneOf(3000, 300);
    expect(clusterRange(high, 870, { ...BED, height: 100 }).min).toBeGreaterThan(0.7);
    expect(clusterRange(high, 870, { ...BED, height: 100 }).max).toBeGreaterThan(0.7);
    expect(clusterRange(high, 870).min).toBeLessThan(0.45);
  });

  it('gives no nonsense without a picture', () => {
    expect(clusterRange(sceneOf(400), 0)).toEqual({ min: 0.45, max: 0.7 });
  });
});

describe('automatic lamp', () => {
  it('stays clear of the edge of the board', () => {
    const scene = defaultScene(1, 400);
    const grid = gridAtResolution(scene.board, 0.5);
    const mask = createMask(grid.width, grid.height);
    // A dark strip along the right edge: its middle is 40 mm from it.
    for (let y = 0; y < grid.height; y++)
      mask.data.fill(1, y * grid.width + 640, (y + 1) * grid.width);
    const lamp = chooseLamp(grid, mask, scene);
    if (!lamp) throw new Error('no spot for the lamp');
    expect(lamp.x).toBeGreaterThan(100);
    expect(200 - Math.abs(lamp.x)).toBeGreaterThanOrEqual(lampEdgeMargin(scene) - 1);
  });
});

describe('the place on the compact–spread dial', () => {
  const at = (long: number) => {
    const scene = sceneOf(long, suggestLampHeight(long, BED.height));
    return clusterRange(scene, 0.3 * long, BED);
  };

  it('is even steps at 400 mm, with the usual cluster where it always was', () => {
    const range = at(400);
    expect(clusterAt(range, 0)).toBeCloseTo(0.45);
    expect(clusterAt(range, USUAL_CLUSTER_POSITION)).toBeCloseTo(0.55);
    expect(clusterAt(range, 0.5)).toBeCloseTo(0.575, 2);
    expect(clusterAt(range, 1)).toBeCloseTo(0.7);
  });

  it('keeps the usual cluster a fifth above the least at every size', () => {
    for (const long of [1200, 3000, 10_000]) {
      const range = at(long);
      expect(clusterAt(range, USUAL_CLUSTER_POSITION) / range.min).toBeCloseTo(0.55 / 0.45);
      expect(clusterAt(range, 0)).toBe(range.min);
      expect(clusterAt(range, 1)).toBeCloseTo(range.max);
      expect(clusterAt(range, 0.8)).toBeGreaterThan(clusterAt(range, 0.6));
    }
    expect(clusterAt({ min: 0.4, max: 0.4 }, 0.5)).toBe(0.4);
  });
});
