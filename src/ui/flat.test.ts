import { describe, expect, it } from 'vitest';
import { type Mask } from '../core/raster';
import { type Assembly } from '../core/types';
import { FINE, LEAK, SPILL, type FlatColors, flatMarks, paintFlat, rgb } from './flat';

const SIZE = 100;
const at = (x: number, y: number): number => y * SIZE + x;

/** The picture: a dark square, 20 to 80, on a 100 mm board of 1 mm pixels. */
const picture: Mask = {
  width: SIZE,
  height: SIZE,
  data: Uint8Array.from({ length: SIZE * SIZE }, (_, i) => {
    const x = i % SIZE;
    const y = Math.floor(i / SIZE);
    return x >= 20 && x < 80 && y >= 20 && y < 80 ? 1 : 0;
  }),
};

function assembly(change: (shadow: Float32Array) => void): Assembly {
  const data = Float32Array.from(picture.data);
  change(data);
  // Only what the flat view reads.
  return {
    pieces: [{}],
    scene: { board: { width: SIZE, height: SIZE } },
    profile: { bins: 4, center: { x: 0, y: 0 }, runs: Array(4).fill([{ a: 0, b: 30 }]) },
    clusterSize: 0.5,
    shadow: { field: { width: SIZE, height: SIZE, data }, mmPerPx: 1, samples: 1 },
  } as unknown as Assembly;
}

describe('flatMarks', () => {
  it('marks light inside the picture and shadow outside it, each as its own', () => {
    const marks = flatMarks(
      assembly((s) => {
        s[at(25, 25)] = 0.2;
        s[at(5, 5)] = 0.9;
        s[at(6, 5)] = 0.4;
      }),
      picture,
    );
    expect(marks).toMatchObject({ leaks: 1, spills: 1 });
    expect(marks?.marks[at(25, 25)]).toBe(LEAK);
    expect(marks?.marks[at(5, 5)]).toBe(SPILL);
    expect(marks?.marks[at(6, 5)]).toBe(FINE);
  });

  it('leaves the soft edge and the light round the lamp alone', () => {
    const marks = flatMarks(
      assembly((s) => {
        s[at(20, 50)] = 0;
        s[at(50, 50)] = 0;
        s[at(60, 50)] = 0;
      }),
      picture,
    );
    expect(marks).toMatchObject({ leaks: 0, spills: 0 });
  });

  it('has nothing to compare without a shadow', () => {
    const { shadow: _shadow, ...without } = assembly(() => undefined);
    expect(flatMarks(without, picture)).toBeNull();
  });
});

describe('paintFlat', () => {
  it('fills a leak and stripes a spill, so the two differ without colour', () => {
    const colors: FlatColors = {
      lit: rgb('#ffffff'),
      shadow: rgb('#000000'),
      leak: rgb('#ff8800'),
      spill: rgb('#0088ff'),
    };
    const width = 12;
    const row = (mark: number): readonly number[][] => {
      const field = { width, height: 1, data: Array<number>(width).fill(1) };
      const marks = {
        width,
        height: 1,
        marks: new Uint8Array(width).fill(mark),
        leaks: 0,
        spills: 0,
      };
      const { data } = paintFlat(field, marks, colors);
      return Array.from({ length: width }, (_, i) => [...data.slice(i * 4, i * 4 + 3)]);
    };
    expect(new Set(row(LEAK).map(String))).toEqual(new Set(['255,136,0']));
    expect(new Set(row(SPILL).map(String))).toEqual(new Set(['0,136,255', '0,0,0']));
    expect(new Set(row(FINE).map(String))).toEqual(new Set(['0,0,0']));
  });
});
