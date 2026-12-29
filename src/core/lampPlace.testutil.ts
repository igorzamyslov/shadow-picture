/** Shapes drawn for the choice of the lamp's place, and a grid of places to hold it against. */
import { type SolveOptions, defaultSolveOptions } from './solve';
import {
  type Mask,
  createMask,
  distanceTransform,
  gridAtResolution,
  mmPerPixel,
  pixelToWorld,
  rasterizeRing,
} from './raster';
import { defaultScene, keepOutRadius } from './scene';
import { clusterPositionFor, clusterRange, mosaicClusterFor, suggestLampHeight } from './sizes';
import { type Ring, type Vec2 } from './types';

const BOARD_MM = 1000;
/** Twice as coarse as the app solves at: the places compare the same, in a third of the time. */
const PITCH_MM = 2.5;

/** A picture's right half, from the top down as shares of the board, mirrored to its left. */
function mirrored(half: readonly (readonly [number, number])[], scale: number): Ring {
  const right = half.map(([x, y]) => ({ x: x * scale, y: y * scale }));
  return [...right.map(({ x, y }) => ({ x: -x, y })), ...right.reverse()];
}

function drawn(ring: Ring, side: number, mmPerPx: number): Mask {
  const grid = gridAtResolution({ width: side, height: side }, mmPerPx);
  const mask = createMask(grid.width, grid.height);
  rasterizeRing(grid, ring, mask);
  return mask;
}

/** A tall figure: a small head on a neck, sloping shoulders and a cloak that ends wide. */
export const figure = (): Mask =>
  drawn(
    mirrored(
      [
        [0, 0.47],
        [0.06, 0.45],
        [0.065, 0.27],
        [0.21, 0.21],
        [0.29, 0.02],
        [0.46, -0.44],
        [0.3, -0.33],
        [0.15, -0.44],
        [0, -0.34],
      ],
      BOARD_MM,
    ),
    BOARD_MM,
    PITCH_MM,
  );

/** An emblem: broad wings with a deep notch in the middle of the top, scallops below. */
export const emblem = (): Mask =>
  drawn(
    mirrored(
      [
        [0, 0.02],
        [0.05, 0.02],
        [0.07, 0.17],
        [0.13, 0.05],
        [0.24, 0.06],
        [0.26, 0.24],
        [0.45, 0.08],
        [0.45, -0.16],
        [0.3, -0.08],
        [0.18, -0.16],
        [0.1, -0.1],
        [0, -0.26],
      ],
      300,
    ),
    300,
    1,
  );

/** A moth: alike left and right, broad all along, with a tail. No place in it is out of the question. */
export const moth = (): Mask =>
  drawn(
    mirrored(
      [
        [0, 0.1],
        [0.25, 0.25],
        [0.48, 0.2],
        [0.45, -0.1],
        [0.25, -0.15],
        [0, -0.35],
      ],
      300,
    ),
    300,
    1,
  );

/** What the app asks for on a 1 m board, at the tests' coarser pitch. */
export function figureOptions(withEmblem: boolean): SolveOptions {
  const base = defaultScene(1, BOARD_MM);
  const maxPieceMm = { width: 170, depth: 170, height: 180 };
  const scene = {
    ...base,
    lamp: { ...base.lamp, heightMm: suggestLampHeight(BOARD_MM, maxPieceMm.height) },
  };
  return {
    ...defaultSolveOptions(scene, figure()),
    clusterPosition: clusterPositionFor(BOARD_MM),
    maxPieceMm,
    solverMmPerPx: PITCH_MM,
    metricsMmPerPx: 2 * PITCH_MM,
    ...(withEmblem
      ? {
          silhouette: emblem(),
          mosaicClusterSize: mosaicClusterFor(clusterRange(scene, 0.3 * BOARD_MM, maxPieceMm).min),
        }
      : {}),
  };
}

export const at = (options: SolveOptions, { x, y }: Vec2): SolveOptions => ({
  ...options,
  autoLamp: false,
  scene: { ...options.scene, lamp: { ...options.scene.lamp, x, y } },
});

/** The places of an `n` × `n` grid over the picture where the bulb is hidden. */
export function gridOfPlaces({ scene, target }: SolveOptions, n: number): Vec2[] {
  const grid = gridAtResolution(scene.board, PITCH_MM);
  const depth = distanceTransform(target).data;
  const places: Vec2[] = [];
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const px = Math.floor(((i + 0.5) / n) * grid.width);
      const py = Math.floor(((j + 0.5) / n) * grid.height);
      if ((depth[py * grid.width + px] ?? 0) * mmPerPixel(grid) >= keepOutRadius(scene))
        places.push(pixelToWorld(grid, px, py));
    }
  }
  return places;
}
