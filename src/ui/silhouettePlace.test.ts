import { describe, expect, it } from 'vitest';
import { createMask } from '../core/raster';
import { defaultScene } from '../core/scene';
import { fitMask } from './pictures';
import { silhouetteSpot, spotFromRaster, spotToRaster } from './silhouettePlace';

describe("the lamp's place in the silhouette", () => {
  it('is the same part of it on a board of another shape, and comes back as it went', () => {
    const picture = { width: 80, height: 40 };
    const raster = { width: 200, height: 300 };
    // Twice and a half as large, with 100 px free above and below.
    expect(spotToRaster({ x: 0, y: 0 }, picture, raster)).toEqual({ x: 100, y: 150 });
    expect(spotToRaster({ x: -50, y: 50 }, picture, raster)).toEqual({ x: 0, y: 100 });
    const back = spotFromRaster(spotToRaster({ x: 12, y: -31 }, picture, raster), picture, raster);
    expect(back.x).toBeCloseTo(12);
    expect(back.y).toBeCloseTo(-31);
  });

  it('is kept where the bulb can hide, and moved to the nearest such place where not', () => {
    const picture = createMask(100, 100);
    for (let y = 20; y < 80; y++) picture.data.fill(1, y * 100 + 20, y * 100 + 80);
    const scene = defaultScene(1, 400);
    const board = fitMask(picture, 200, 200);
    expect(silhouetteSpot({ x: 5, y: 5 }, picture, board, scene)).toMatchObject({
      at: { x: 5, y: 5 },
      moved: false,
    });
    const off = silhouetteSpot({ x: 45, y: 0 }, picture, board, scene);
    expect(off.moved).toBe(true);
    expect(off.at.x).toBeLessThan(30);
    expect(off.at.x).toBeGreaterThan(15);
    expect(Math.abs(off.at.y)).toBeLessThan(2);
  });
});
