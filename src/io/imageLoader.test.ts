import { describe, expect, it } from 'vitest';
import { flattenAlpha, invertRaster, looksInverted } from './imageLoader';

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
    const white = flattenAlpha({ width: 4, height: 4, data: picture([0, 0, 0, 0], [255, 255, 255, 255]) });
    expect(grey(white.data, 0)).toBe(255);
    expect(grey(white.data, 5)).toBe(0);
    expect(white.data[3]).toBe(255);
  });

  it('leaves an opaque picture as it is', () => {
    const photo = flattenAlpha({ width: 4, height: 4, data: picture([200, 200, 200, 255], [30, 30, 30, 255]) });
    expect(grey(photo.data, 0)).toBe(200);
    expect(grey(photo.data, 5)).toBe(30);
  });
});

describe('invertRaster and looksInverted', () => {
  it('swaps light and dark', () => {
    const out = invertRaster({ width: 4, height: 4, data: picture([10, 10, 10, 255], [250, 250, 250, 255]) });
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
