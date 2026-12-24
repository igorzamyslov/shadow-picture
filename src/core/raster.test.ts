import { describe, it, expect } from 'vitest';
import {
  type Mask,
  type RasterImage,
  binarize,
  countTrue,
  createMask,
  dilate,
  discBlur,
  distanceTransform,
  erode,
  gridForBoard,
  labelToMask,
  maskGet,
  maskToField,
  mmPerPixel,
  nearestSeedLabels,
  pixelToWorld,
  resampleMask,
  ringToMask,
  shrinkDistance,
  worldToPixel,
} from './raster';
import { type Ring } from './types';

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
    expect(maskGet(mask, Math.floor(p.x), Math.floor(p.y))).toBe(false);
    const q = worldToPixel(spec, { x: 0, y: -30 });
    expect(maskGet(mask, Math.floor(q.x), Math.floor(q.y))).toBe(true);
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
    expect(countTrue(ringToMask(spec, [{ x: 0, y: 0 }, { x: 1, y: 1 }]))).toBe(0);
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

describe('discBlur', () => {
  it('preserves a constant field, including at the borders', () => {
    const f = maskToField((() => { const m = createMask(40, 40); m.data.fill(1); return m; })());
    const out = discBlur(f, 7);
    for (const v of out.data) expect(v).toBeCloseTo(1, 5);
  });

  it('conserves total mass for an interior blob', () => {
    const m = createMask(80, 80);
    for (let y = 30; y < 50; y++) for (let x = 30; x < 50; x++) m.data[y * 80 + x] = 1;
    const f = maskToField(m);
    const before = f.data.reduce((a, b) => a + b, 0);
    const after = discBlur(f, 6).data.reduce((a, b) => a + b, 0);
    expect(after).toBeCloseTo(before, 2);
  });

  it('spreads an edge over roughly twice the radius', () => {
    const m = createMask(80, 80);
    for (let y = 0; y < 80; y++) for (let x = 0; x < 40; x++) m.data[y * 80 + x] = 1;
    const out = discBlur(maskToField(m), 8);
    const row = 40 * 80;
    // Fully inside and fully outside stay saturated.
    expect(out.data[row + 20] ?? 0).toBeCloseTo(1, 5);
    expect(out.data[row + 60] ?? 0).toBeCloseTo(0, 5);
    // The edge itself sits at half.
    expect(out.data[row + 39] ?? 0).toBeCloseTo(0.5, 1);
    // The ramp is confined to ±radius.
    expect(out.data[row + 31] ?? 0).toBeGreaterThan(0.95);
    expect(out.data[row + 48] ?? 0).toBeLessThan(0.05);
  });

  it('is a copy, not the same buffer, at sub-pixel radius', () => {
    const f = maskToField(createMask(10, 10));
    const out = discBlur(f, 0.1);
    expect(out.data).not.toBe(f.data);
    expect(out.data.length).toBe(f.data.length);
  });
});

describe('nearestSeedLabels', () => {
  const spec = gridForBoard({ width: 100, height: 100 }, 50);

  it('partitions a mask between seeds and leaves outside unlabelled', () => {
    const mask = createMask(spec.width, spec.height);
    mask.data.fill(1);
    const labels = nearestSeedLabels(spec, mask, [{ x: -25, y: 0 }, { x: 25, y: 0 }]);
    const left = labelToMask(labels, 0, spec.width, spec.height);
    const right = labelToMask(labels, 1, spec.width, spec.height);
    expect(countTrue(left) + countTrue(right)).toBe(spec.width * spec.height);
    expect(countTrue(left)).toBeCloseTo(countTrue(right), -1);
    // The left seed owns the left half.
    expect(maskGet(left, 5, 25)).toBe(true);
    expect(maskGet(right, 5, 25)).toBe(false);
  });

  it('labels nothing when there are no seeds', () => {
    const mask = createMask(spec.width, spec.height);
    mask.data.fill(1);
    const labels = nearestSeedLabels(spec, mask, []);
    expect(labels.every((v) => v === -1)).toBe(true);
  });

  it('never labels pixels outside the mask', () => {
    const mask = createMask(spec.width, spec.height);
    mask.data[10 * spec.width + 10] = 1;
    const labels = nearestSeedLabels(spec, mask, [{ x: 0, y: 0 }]);
    let labelled = 0;
    for (const v of labels) if (v >= 0) labelled++;
    expect(labelled).toBe(1);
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
      shrinkDistance(dt, mask, box, dt.data.reduce((m, v) => Math.max(m, v), 0));
      expect(Array.from(dt.data), `round ${String(round)}`).toEqual(Array.from(distanceTransform(mask).data));
    }
  });
});
