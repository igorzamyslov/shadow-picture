import { describe, expect, it } from 'vitest';
import { type Heightfield } from './heightfield';
import { signedEdgeDistance } from './metrics';
import { type GridSpec, createMask, gridAtResolution, pixelToWorld } from './raster';
import { defaultScene } from './scene';
import { renderShadow } from './simulate';
import { edgeSoftness, softestPart } from './softness';

const SCENE = defaultScene(1, 400);
const { heightMm: LAMP } = SCENE.lamp;
const OUT = gridAtResolution(SCENE.board, 1);

function disc(grid: GridSpec, radius: number): ReturnType<typeof createMask> {
  const mask = createMask(grid.width, grid.height);
  for (let i = 0; i < mask.data.length; i++) {
    const { x, y } = pixelToWorld(grid, i % grid.width, Math.floor(i / grid.width));
    if (Math.hypot(x, y) <= radius) mask.data[i] = 1;
  }
  return mask;
}

/** A thin round wall just high enough that its shadow ends `times` as far out as it stands. */
function wall(radius: number, times: number): Heightfield {
  const grid = gridAtResolution(SCENE.board, 1);
  const outer = disc(grid, radius);
  const inner = disc(grid, radius - 3);
  const heights = new Float32Array(outer.data.length);
  const ids = new Int32Array(outer.data.length).fill(-1);
  for (let i = 0; i < heights.length; i++) {
    if (outer.data[i] !== 1 || inner.data[i] === 1) continue;
    heights[i] = LAMP * (1 - 1 / times);
    ids[i] = 0;
  }
  return { grid, heights, ids };
}

function measured(radius: number, times: number, picture = radius * times) {
  const field = renderShadow(SCENE, wall(radius, times), OUT, { samples: 256 });
  const target = disc(OUT, picture);
  return edgeSoftness(OUT, field, target, signedEdgeDistance(target));
}

describe('how soft the edge of a shadow is', () => {
  it.each([
    [60, 2],
    [80, 1.5],
    [100, 1.3],
  ])('is what the glow makes it: a wall at %d mm, its shadow %d times as far', (radius, times) => {
    const { emitterLateralMm, emitterAxialMm } = SCENE.lamp;
    const across = emitterLateralMm * (times - 1);
    const up = (emitterAxialMm * radius * times * (times - 1)) / LAMP;
    const got = measured(radius, times);
    expect(Math.abs((got?.meanMm ?? 0) - 0.608 * Math.hypot(across, up))).toBeLessThan(0.8);
    expect(got?.p90Mm).toBeGreaterThanOrEqual(got?.meanMm ?? Infinity);
  });

  it('is unknown where the shadow ends nowhere near the outline', () => {
    expect(measured(60, 2, 170)).toBeNull();
  });
});

describe('the softest part of a picture', () => {
  /** A long crisp edge of 900 places at the bottom, and a head of `n` at the top, `wide` soft. */
  const picture = (n: number, wide: number) => {
    const places = Array.from({ length: 900 + n }, (_, i) =>
      i < 900 ? { x: i, y: 1000 } : { x: 450 + (i - 900) / 4, y: 0 },
    );
    return softestPart(
      places,
      places.map((_, i) => (i < 900 ? 10 : wide)),
      1000,
    );
  };

  it('is not hidden by a long edge that is crisp', () => {
    expect(picture(150, 80)).toBeCloseTo(80, 0);
    expect(picture(150, 10)).toBeCloseTo(10, 5);
  });

  it('is no single stray place', () => {
    expect(picture(5, 80)).toBeLessThan(12);
  });
});
