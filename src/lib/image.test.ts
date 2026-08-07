import { describe, it, expect } from 'vitest';
import { binarize, sampleMask, aspectRatio, type RasterImage, type BinaryMask } from './image';

function rgbaImage(width: number, height: number, pixels: readonly number[][]): RasterImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < pixels.length; i++) {
    const p = pixels[i];
    if (!p) continue;
    data[i * 4] = p[0] ?? 0;
    data[i * 4 + 1] = p[1] ?? 0;
    data[i * 4 + 2] = p[2] ?? 0;
    data[i * 4 + 3] = p[3] ?? 255;
  }
  return { width, height, data };
}

describe('binarize', () => {
  it('classifies dark pixels as 1 and bright pixels as 0', () => {
    const img = rgbaImage(2, 1, [
      [0, 0, 0, 255],
      [255, 255, 255, 255],
    ]);
    const mask = binarize(img, 128);
    expect(Array.from(mask.data)).toEqual([1, 0]);
  });

  it('uses Rec. 709 luminance', () => {
    const img = rgbaImage(3, 1, [
      [255, 0, 0, 255], // red ≈ 54
      [0, 255, 0, 255], // green ≈ 182
      [0, 0, 255, 255], // blue ≈ 18
    ]);
    const mask = binarize(img, 100);
    // red (54) < 100 → 1, green (182) >= 100 → 0, blue (18) < 100 → 1
    expect(Array.from(mask.data)).toEqual([1, 0, 1]);
  });

  it('treats fully transparent pixels as white', () => {
    const img = rgbaImage(2, 1, [
      [0, 0, 0, 0],
      [0, 0, 0, 255],
    ]);
    const mask = binarize(img, 128);
    expect(Array.from(mask.data)).toEqual([0, 1]);
  });

  it('rejects undersized buffers', () => {
    const img: RasterImage = {
      width: 2,
      height: 2,
      data: new Uint8ClampedArray(4),
    };
    expect(() => binarize(img, 128)).toThrow();
  });
});

describe('sampleMask', () => {
  const mask: BinaryMask = {
    width: 2,
    height: 2,
    data: new Uint8Array([1, 0, 0, 1]),
  };

  it('returns true for cells containing 1', () => {
    expect(sampleMask(mask, 0.25, 0.25)).toBe(true);
    expect(sampleMask(mask, 0.75, 0.75)).toBe(true);
  });

  it('returns false for cells containing 0', () => {
    expect(sampleMask(mask, 0.75, 0.25)).toBe(false);
    expect(sampleMask(mask, 0.25, 0.75)).toBe(false);
  });

  it('returns false outside [0,1]', () => {
    expect(sampleMask(mask, -0.1, 0.5)).toBe(false);
    expect(sampleMask(mask, 1.1, 0.5)).toBe(false);
    expect(sampleMask(mask, 0.5, -0.1)).toBe(false);
    expect(sampleMask(mask, 0.5, 1.1)).toBe(false);
  });

  it('clamps the upper edge (u=v=1) to the last row/col', () => {
    expect(sampleMask(mask, 1, 1)).toBe(true);
  });
});

describe('aspectRatio', () => {
  it('returns width / height', () => {
    expect(aspectRatio({ width: 800, height: 400 })).toBeCloseTo(2);
    expect(aspectRatio({ width: 300, height: 600 })).toBeCloseTo(0.5);
  });
});
