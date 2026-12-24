import { describe, it, expect } from 'vitest';
import {
  type GridSpec,
  type Mask,
  type RasterImage,
  binarize,
  createMask,
  dilate,
  distanceTransform,
  erode,
  gridForBoard,
  mmPerPixel,
  pixelToWorld,
  rasterizeRing,
  resampleMask,
  shrinkDistance,
  strokeAndReach,
  worldToPixel,
} from './raster';
import { type Ring } from './types';

/** Dark pixels of a mask. */
function countTrue(mask: Mask): number {
  return mask.data.reduce((n, v) => n + v, 0);
}

/** A mask of `ring` alone. */
function ringToMask(grid: GridSpec, ring: Ring): Mask {
  const mask = createMask(grid.width, grid.height);
  rasterizeRing(grid, ring, mask);
  return mask;
}

function solidImage(w: number, h: number, value: number, alpha = 255): RasterImage {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = value;
    data[i * 4 + 1] = value;
    data[i * 4 + 2] = value;
    data[i * 4 + 3] = alpha;
  }
  return { width: w, height: h, data };
}

describe('binarize', () => {
  it('marks dark pixels as inside', () => {
    expect(countTrue(binarize(solidImage(4, 4, 0), 128))).toBe(16);
    expect(countTrue(binarize(solidImage(4, 4, 255), 128))).toBe(0);
  });

  it('treats fully transparent pixels as white', () => {
    expect(countTrue(binarize(solidImage(4, 4, 0, 0), 128))).toBe(0);
  });

  it('rejects short buffers', () => {
    expect(() => binarize({ width: 4, height: 4, data: new Uint8ClampedArray(8) }, 128)).toThrow();
  });
});

describe('grid mapping', () => {
  const spec = gridForBoard({ width: 400, height: 200 }, 256);

  it('keeps pixels square', () => {
    expect(spec.width).toBe(256);
    expect(spec.height).toBe(128);
    expect(mmPerPixel(spec)).toBeCloseTo(400 / 256, 9);
  });

  it('puts world (0,0) at the grid centre', () => {
    const p = worldToPixel(spec, { x: 0, y: 0 });
    expect(p.x).toBeCloseTo(128, 9);
    expect(p.y).toBeCloseTo(64, 9);
  });

  it('puts +y at the top', () => {
    expect(worldToPixel(spec, { x: 0, y: 100 }).y).toBeCloseTo(0, 9);
    expect(worldToPixel(spec, { x: 0, y: -100 }).y).toBeCloseTo(128, 9);
  });

  it('round-trips pixel centres', () => {
    const w = pixelToWorld(spec, 40, 20);
    const p = worldToPixel(spec, w);
    expect(p.x).toBeCloseTo(40.5, 9);
    expect(p.y).toBeCloseTo(20.5, 9);
  });
});

describe('rasterizeRing', () => {
  const spec = gridForBoard({ width: 100, height: 100 }, 100);

  it('fills a square with the right area', () => {
    const ring: Ring = [
      { x: -25, y: -25 },
      { x: 25, y: -25 },
      { x: 25, y: 25 },
      { x: -25, y: 25 },
    ];
    const mask = ringToMask(spec, ring);
    // 50 mm at 1 mm/px = 2500 px, give or take edge sampling.
    expect(countTrue(mask)).toBeGreaterThan(2400);
    expect(countTrue(mask)).toBeLessThan(2600);
  });

  it('fills a concave ring correctly', () => {
    const u: Ring = [
      { x: -40, y: -40 },
      { x: 40, y: -40 },
      { x: 40, y: 40 },
      { x: 20, y: 40 },
      { x: 20, y: -20 },
      { x: -20, y: -20 },
      { x: -20, y: 40 },
      { x: -40, y: 40 },
    ];
    const mask = ringToMask(spec, u);
    // Inside the notch must stay empty.
    const p = worldToPixel(spec, { x: 0, y: 20 });
    expect(mask.data[Math.floor(p.y) * mask.width + Math.floor(p.x)]).toBe(0);
    const q = worldToPixel(spec, { x: 0, y: -30 });
    expect(mask.data[Math.floor(q.y) * mask.width + Math.floor(q.x)]).toBe(1);
  });

  it('clips to the grid instead of throwing', () => {
    const huge: Ring = [
      { x: -500, y: -500 },
      { x: 500, y: -500 },
      { x: 500, y: 500 },
      { x: -500, y: 500 },
    ];
    const mask = ringToMask(spec, huge);
    expect(countTrue(mask)).toBe(spec.width * spec.height);
  });

  it('ignores degenerate rings', () => {
    expect(
      countTrue(
        ringToMask(spec, [
          { x: 0, y: 0 },
          { x: 1, y: 1 },
        ]),
      ),
    ).toBe(0);
  });
});

describe('distanceTransform', () => {
  it('is zero outside and grows inward', () => {
    const mask = createMask(21, 21);
    for (let y = 5; y <= 15; y++) for (let x = 5; x <= 15; x++) mask.data[y * 21 + x] = 1;
    const dt = distanceTransform(mask);
    expect(dt.data[0]).toBe(0);
    // Centre of an 11-wide square: nearest background is 6 px away.
    expect(dt.data[10 * 21 + 10]).toBeCloseTo(6, 6);
    // A pixel on the inner edge is 1 px from background.
    expect(dt.data[5 * 21 + 10]).toBeCloseTo(1, 6);
  });

  it('is exactly Euclidean on a diagonal, where chamfer transforms are wrong', () => {
    const mask = createMask(9, 9);
    for (let i = 0; i < 81; i++) mask.data[i] = 1;
    mask.data[0] = 0;
    const dt = distanceTransform(mask);
    expect(dt.data[4 * 9 + 4]).toBeCloseTo(Math.sqrt(32), 6);
  });

  it('handles an all-inside mask without crashing', () => {
    const mask = createMask(8, 8);
    mask.data.fill(1);
    expect(distanceTransform(mask).data[0]).toBeGreaterThan(0);
  });
});

describe('morphology', () => {
  const disc = (r: number): Mask => {
    const m = createMask(61, 61);
    for (let y = 0; y < 61; y++) {
      for (let x = 0; x < 61; x++) {
        if (Math.hypot(x - 30, y - 30) <= r) m.data[y * 61 + x] = 1;
      }
    }
    return m;
  };

  it('erosion shrinks a disc by the radius', () => {
    const eroded = erode(disc(20), 5);
    const expected = Math.PI * 15 * 15;
    expect(countTrue(eroded)).toBeGreaterThan(expected * 0.9);
    expect(countTrue(eroded)).toBeLessThan(expected * 1.1);
  });

  it('dilation grows a disc by the radius', () => {
    const grown = dilate(disc(10), 5);
    const expected = Math.PI * 15 * 15;
    expect(countTrue(grown)).toBeGreaterThan(expected * 0.9);
    expect(countTrue(grown)).toBeLessThan(expected * 1.1);
  });

  it('are no-ops at zero radius', () => {
    const d = disc(10);
    expect(erode(d, 0)).toBe(d);
    expect(dilate(d, 0)).toBe(d);
  });
});

describe('resampleMask', () => {
  it('preserves coverage fraction approximately', () => {
    const m = createMask(64, 64);
    for (let y = 16; y < 48; y++) for (let x = 16; x < 48; x++) m.data[y * 64 + x] = 1;
    const small = resampleMask(m, 32, 32);
    expect(countTrue(small) / (32 * 32)).toBeCloseTo(countTrue(m) / (64 * 64), 2);
  });
});

describe('strokeAndReach', () => {
  it('measures a bar at its widest and along its length', () => {
    const bar = createMask(80, 40);
    for (let y = 10; y < 19; y++) bar.data.fill(1, y * 80 + 5, y * 80 + 65);
    expect(strokeAndReach(bar)).toEqual({ widthPx: 9, reachPx: 60 });
    expect(strokeAndReach(createMask(8, 8))).toEqual({ widthPx: 0, reachPx: 0 });
  });
});

describe('shrinkDistance', () => {
  it('equals the distance transform worked out afresh, after any run of removals', () => {
    let seed = 7;
    const rnd = (n: number): number => {
      seed = (seed * 48271) % 2147483647;
      return seed % n;
    };
    const mask = createMask(60, 45);
    mask.data.fill(1);
    // Something light from the start, so every distance is finite.
    for (let x = 0; x < 60; x++) mask.data[x] = 0;
    const dt = distanceTransform(mask);
    for (let round = 0; round < 25; round++) {
      const x0 = rnd(55);
      const y0 = rnd(40);
      const box = { x0, y0, x1: x0 + rnd(5), y1: y0 + rnd(5) };
      for (let y = box.y0; y <= box.y1; y++) {
        for (let x = box.x0; x <= box.x1; x++) if (rnd(3) > 0) mask.data[y * 60 + x] = 0;
      }
      shrinkDistance(
        dt,
        mask,
        box,
        dt.data.reduce((m, v) => Math.max(m, v), 0),
      );
      expect(Array.from(dt.data), `round ${String(round)}`).toEqual(
        Array.from(distanceTransform(mask).data),
      );
    }
  });
});
