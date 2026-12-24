import { describe, expect, it } from 'vitest';
import { type Mask, type RasterImage } from '../core/raster';
import { type Look, firstLook, otsu, patches, prepare, speckled, toneOf, turned } from './prepare';

type Rgb = readonly [number, number, number];

/** A square of `shape` colour on a ground, in a picture of `size` pixels. */
function square(shape: Rgb, ground: Rgb, size = 40, from = 10, to = 30): RasterImage {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const inside = x >= from && x < to && y >= from && y < to;
      data.set([...(inside ? shape : ground), 255], (y * size + x) * 4);
    }
  }
  return { width: size, height: size, data };
}
const grey = (v: number): Rgb => [v, v, v];
const dark = (m: Mask): number => m.data.reduce((n, v) => n + v, 0);
const AUTO: Look = { threshold: 'auto', invert: false, keepMargins: true };

/** The shape as the app first reads the picture. */
function read(image: RasterImage): { mask: Mask; look: Look } {
  const { tone, threshold } = toneOf(image);
  const look = { ...firstLook(tone, threshold), keepMargins: true };
  return { mask: prepare(tone, threshold, look).mask, look };
}

describe('the automatic threshold', () => {
  it.each<readonly [string, Rgb, Rgb]>([
    ['black on white', grey(0), grey(255)],
    ['grey 150 on 220', grey(150), grey(220)],
    ['yellow on white', [255, 230, 0], grey(255)],
    ['grey 90 on 40', grey(90), grey(40)],
    ['red on a green as bright', [200, 0, 0], [0, 60, 0]],
    ['green on a red as bright', [0, 60, 0], [200, 0, 0]],
  ])('finds the shape: %s', (_, shape, ground) => {
    const { mask } = read(square(shape, ground));
    expect(dark(mask)).toBe(400);
    expect(mask.data[20 * 40 + 20]).toBe(1);
  });

  it('is the middle grey for black on white, and for a picture with nothing to part', () => {
    expect(toneOf(square(grey(0), grey(255))).threshold).toBe(128);
    expect(otsu(new Uint8Array(100).fill(200)).threshold).toBe(128);
    expect(otsu(Uint8Array.from({ length: 100 }, (_, i) => 200 + (i % 5))).threshold).toBe(128);
  });

  it('turned round leaves exactly the rest, set by hand or not', () => {
    const { tone, threshold } = toneOf(square(grey(150), grey(220)));
    for (const look of [AUTO, { ...AUTO, threshold: 170 }]) {
      const one = prepare(tone, threshold, look).mask;
      const other = prepare(tone, threshold, turned(look, true)).mask;
      expect(dark(one) + dark(other)).toBe(1600);
    }
  });
});

describe('trimming', () => {
  const page = toneOf(square(grey(0), grey(255), 200, 90, 130));
  const TRIM: Look = { ...AUTO, keepMargins: false };

  it('cuts a small shape out of a large page, with a small margin', () => {
    const p = prepare(page.tone, page.threshold, TRIM);
    expect(p).toMatchObject({ hasMargins: true, trimmed: true });
    expect(p.mask.width).toBeGreaterThan(42);
    expect(p.mask.width).toBeLessThan(52);
    expect(dark(p.mask)).toBe(1600);
  });

  it('can be turned off, and says there is something to turn', () => {
    const p = prepare(page.tone, page.threshold, AUTO);
    expect(p).toMatchObject({ hasMargins: true, trimmed: false });
    expect(p.mask.width).toBe(200);
  });

  it('leaves a shape that fills its picture alone, and a silhouette always', () => {
    const full = toneOf(square(grey(0), grey(255), 40, 3, 37));
    expect(prepare(full.tone, full.threshold, TRIM).hasMargins).toBe(false);
    expect(prepare(page.tone, page.threshold, TRIM, false).hasMargins).toBe(false);
  });

  it('keeps a thin shape from making a sliver of a board', () => {
    const data = new Uint8Array(200 * 200).fill(255);
    for (let x = 20; x < 180; x++) data[100 * 200 + x] = 0;
    const { mask } = prepare({ width: 200, height: 200, data }, 128, TRIM);
    expect(mask.width / mask.height).toBeLessThanOrEqual(2.05);
  });
});

describe('a picture of one colour', () => {
  it('is blank whatever the colour, and with the noise of a photograph', () => {
    for (const v of [0, 90, 255])
      expect(toneOf(square(grey(v), grey(v))).blank, String(v)).toBe(true);
    expect(toneOf(square(grey(100), grey(106))).blank).toBe(true);
    expect(toneOf(square(grey(100), grey(130))).blank).toBe(false);
    // As bright as each other, but not the same colour.
    expect(toneOf(square([255, 0, 0], [0, 76, 0])).blank).toBe(false);
  });
});

describe('a picture of specks', () => {
  /** Dots `step` pixels apart on a light ground, each `dot` wide. */
  const dots = (size: number, step: number, dot: number): Mask => {
    const data = new Uint8Array(size * size);
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++)
        if (x % step < dot && y % step < dot && x >= dot && y >= dot) data[y * size + x] = 1;
    return { width: size, height: size, data };
  };

  it('is told from a shape, however large its file', () => {
    expect(patches(dots(40, 10, 5))).toBe(9 + 1);
    expect(speckled(dots(40, 10, 5))).toBe(false);
    expect(speckled(dots(200, 20, 10))).toBe(true);
    expect(speckled(dots(1600, 160, 80))).toBe(true);
    const { tone, threshold } = toneOf(square(grey(0), grey(255)));
    expect(speckled(prepare(tone, threshold, AUTO).mask)).toBe(false);
  });
});
