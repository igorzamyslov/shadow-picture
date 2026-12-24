import { describe, expect, it } from 'vitest';
import { type RasterImage, binarize } from '../core/raster';
import {
  alphaIsShape,
  flattenAlpha,
  invertRaster,
  isSeeThrough,
  looksInverted,
  smallSize,
  svgSize,
} from './imageLoader';

/** A 4×4 RGBA picture: `inner` on the 2×2 centre, `outer` round it. */
function picture(outer: readonly number[], inner: readonly number[]): Uint8ClampedArray {
  const data = new Uint8ClampedArray(64);
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 4; x++) {
      const px = x >= 1 && x <= 2 && y >= 1 && y <= 2 ? inner : outer;
      data.set(px, (y * 4 + x) * 4);
    }
  }
  return data;
}

const grey = (data: Uint8ClampedArray, i: number): number => data[i * 4] ?? -1;

describe('flattenAlpha', () => {
  it('reads a cut-out by its alpha, whatever the colour of the shape', () => {
    const white = flattenAlpha({
      width: 4,
      height: 4,
      data: picture([0, 0, 0, 0], [255, 255, 255, 255]),
    });
    expect(grey(white.data, 0)).toBe(255);
    expect(grey(white.data, 5)).toBe(0);
    expect(white.data[3]).toBe(255);
  });

  it('leaves an opaque picture as it is', () => {
    const photo = flattenAlpha({
      width: 4,
      height: 4,
      data: picture([200, 200, 200, 255], [30, 30, 30, 255]),
    });
    expect(grey(photo.data, 0)).toBe(200);
    expect(grey(photo.data, 5)).toBe(30);
  });
});

type Rgba = readonly [number, number, number, number];
const CLEAR: Rgba = [0, 0, 0, 0];
const BLACK: Rgba = [0, 0, 0, 255];
const WHITE: Rgba = [255, 255, 255, 255];

/** A 20×20 picture, coloured by the square ring a pixel is in: 0 at the edge, 9 in the middle. */
function rings(colour: (ring: number, x: number) => Rgba): RasterImage {
  const n = 20;
  const data = new Uint8ClampedArray(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      data.set(colour(Math.min(x, y, n - 1 - x, n - 1 - y), x), (y * n + x) * 4);
    }
  }
  return { width: n, height: n, data };
}

const darkShare = (image: RasterImage): number => {
  const { data } = binarize(image, 128);
  return data.reduce((n, v) => n + v, 0) / data.length;
};

describe('the alpha rule', () => {
  it('keeps the sign on a tile with clear corners, instead of drawing the whole tile', () => {
    const tile = rings((ring) => (ring < 2 ? CLEAR : ring < 8 ? WHITE : BLACK));
    expect(alphaIsShape(tile)).toBe(false);
    // The 4 × 4 sign alone.
    expect(darkShare(flattenAlpha(tile))).toBeCloseTo(16 / 400, 5);
  });

  it('draws a logo at 40 % opacity as dark as one at full', () => {
    const faint = rings((ring) => (ring < 5 ? CLEAR : [0, 0, 0, 102]));
    expect(darkShare(flattenAlpha(faint))).toBeCloseTo(100 / 400, 5);
  });

  it('takes one tone with some noise as one tone', () => {
    const photo = rings((ring, x) => (ring < 5 ? CLEAR : [90 + x, 90, 90, 255]));
    expect(alphaIsShape(photo)).toBe(true);
  });

  it('takes a light cut-out in two colours by its alpha: on white it would vanish', () => {
    const light = rings((ring) => (ring < 5 ? CLEAR : ring < 8 ? [255, 235, 140, 255] : WHITE));
    expect(alphaIsShape(light)).toBe(true);
    expect(darkShare(flattenAlpha(light))).toBeCloseTo(100 / 400, 5);
  });

  it('has no shape in an opaque picture, nor in an empty one', () => {
    expect(alphaIsShape(rings(() => BLACK))).toBe(false);
    const empty = rings(() => CLEAR);
    expect(alphaIsShape(empty)).toBe(false);
    expect(darkShare(flattenAlpha(empty))).toBe(0);
  });

  it('says whether the ground shows through', () => {
    expect(isSeeThrough(rings(() => BLACK))).toBe(false);
    expect(isSeeThrough(rings((ring) => (ring === 9 ? CLEAR : BLACK)))).toBe(true);
  });
});

describe('svgSize', () => {
  it('draws a small drawing at the asked size, in its own shape', () => {
    expect(svgSize('24', '12px', '0 0 24 12', 512)).toEqual({ width: 512, height: 256 });
    expect(svgSize('10mm', '20mm', '0 0 1 2', 512)).toEqual({ width: 256, height: 512 });
  });

  it('takes the shape of the viewBox when there is no size, or a size of nothing', () => {
    for (const [w, h] of [
      [null, null],
      ['0', '0'],
      ['100%', '100%'],
      ['40', null],
    ] as const) {
      expect(svgSize(w, h, '0,0,100,50', 512)).toEqual({ width: 512, height: 256 });
    }
  });

  it('adds the viewBox a drawing lacks: without one the new size would crop it', () => {
    expect(svgSize('24', '24', null, 512)).toEqual({
      width: 512,
      height: 512,
      viewBox: '0 0 24 24',
    });
    expect(svgSize(null, null, '0 0 0 0', 600)).toEqual({
      width: 600,
      height: 300,
      viewBox: '0 0 300 150',
    });
  });

  it('never gives a thin drawing a side of nothing', () => {
    expect(svgSize('10000', '1', '0 0 10000 1', 512)).toEqual({ width: 512, height: 1 });
  });
});

describe('smallSize', () => {
  it('is the picture’s size under 64 px, by its longer side', () => {
    expect(smallSize({ width: 63, height: 20 })).toEqual({ width: 63, height: 20 });
    expect(smallSize({ width: 64, height: 20 })).toBeNull();
  });
});

describe('invertRaster and looksInverted', () => {
  it('swaps light and dark', () => {
    const out = invertRaster({
      width: 4,
      height: 4,
      data: picture([10, 10, 10, 255], [250, 250, 250, 255]),
    });
    expect(grey(out.data, 0)).toBe(245);
    expect(grey(out.data, 5)).toBe(5);
  });

  it('spots a light shape on a dark ground by its border', () => {
    const mask = (edge: number, centre: number): Uint8Array =>
      Uint8Array.from({ length: 16 }, (_, i) => {
        const x = i % 4;
        const y = Math.floor(i / 4);
        return x >= 1 && x <= 2 && y >= 1 && y <= 2 ? centre : edge;
      });
    expect(looksInverted({ width: 4, height: 4, data: mask(1, 0) })).toBe(true);
    expect(looksInverted({ width: 4, height: 4, data: mask(0, 1) })).toBe(false);
  });
});
