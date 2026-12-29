import { describe, expect, it } from 'vitest';
import { type PlacingSummary } from '../export/index';
import { noPlacingText, noPlacingTitle, placingRows } from './placingWords';

const placing = (more: Partial<PlacingSummary>): { placing: PlacingSummary } => ({
  placing: { asked: 'base', way: 'base', sections: 3, grams: 4, no: null, ...more },
});

describe('what the kit has to place the blocks with', () => {
  it('has a row for a base or stencils, and none for paper', () => {
    expect(placingRows(placing({}))).toEqual([['Base', '3 sections, with the blocks on them']]);
    expect(placingRows(placing({ sections: 1 }))).toEqual([
      ['Base', 'In one, with the blocks on it'],
    ]);
    expect(placingRows(placing({ way: 'stencil', sections: 4 }))[0]?.[1]).toMatch(/^4, /);
    expect(placingRows(placing({ way: 'paper', sections: 0 }))).toEqual([]);
  });

  it('says what cannot be made and what would help', () => {
    expect(noPlacingTitle('base')).toContain('No base');
    expect(noPlacingTitle('stencil')).toContain('No stencils');
    expect(noPlacingText({ why: 'block-too-big', block: 7, bedMm: 191 })).toMatch(/Block 7 .*191/);
    expect(noPlacingText({ why: 'too-many-sections', sections: 14, most: 12 })).toMatch(/14.*12/);
    expect(noPlacingText({ why: 'gap-too-narrow', gapMm: 0.6, leastMm: 0.9 })).toMatch(
      /0\.6.*0\.9/,
    );
  });
});
