import { describe, expect, it } from 'vitest';
import { type Mask } from '../core/raster';
import { fitMask, maskOutline } from './pictures';

const mask = (rows: readonly string[]): Mask => ({
  width: rows[0]?.length ?? 0,
  height: rows.length,
  data: Uint8Array.from(rows.join(''), (c) => (c === '#' ? 1 : 0)),
});
const rowsOf = (m: Mask): string[] =>
  Array.from({ length: m.height }, (_, y) =>
    Array.from(m.data.subarray(y * m.width, (y + 1) * m.width), (v) => (v === 1 ? '#' : '.')).join(
      '',
    ),
  );

describe('fitMask', () => {
  it('keeps the silhouette the way up and the way round it was drawn', () => {
    // An L: neither flip nor mirror leaves it the same.
    expect(rowsOf(fitMask(mask(['#.', '##']), 4, 4))).toEqual(['##..', '##..', '####', '####']);
  });

  it('centres it, aspect kept, on a board of another shape', () => {
    expect(rowsOf(fitMask(mask(['#.', '##']), 6, 2))).toEqual(['..#...', '..##..']);
    expect(rowsOf(fitMask(mask(['#.', '##']), 2, 4))).toEqual(['..', '#.', '##', '..']);
  });
});

describe('maskOutline', () => {
  it('puts the picture’s top row at the top of the board', () => {
    const lines = maskOutline(mask(['#', '.']), { width: 10, height: 20 });
    const ys = Array.from(lines).filter((_, i) => i % 2 === 1);
    expect(Math.min(...ys)).toBe(0);
    expect(Math.max(...ys)).toBe(10);
  });
});
