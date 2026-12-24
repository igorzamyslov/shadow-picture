import { describe, expect, it } from 'vitest';
import { type Piece } from '../core/types';
import { previewPitch } from './previewMesh';

const square = (side: number): Piece => ({
  id: 0,
  footprint: [
    { x: 0, y: 0 },
    { x: side, y: 0 },
    { x: side, y: side },
    { x: 0, y: side },
  ],
  role: 'tile',
  plane: null,
  minHeightMm: 1.5,
});

describe('previewPitch', () => {
  it('stays fine for a board and keeps the samples in hand on a ceiling', () => {
    expect(previewPitch(Array.from({ length: 50 }, () => square(20)))).toBe(2);
    const ceiling = Array.from({ length: 700 }, () => square(200));
    const pitch = previewPitch(ceiling);
    expect((700 * 200 * 200) / pitch ** 2).toBeCloseTo(60_000, -1);
  });
});
