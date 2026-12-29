import { describe, expect, it } from 'vitest';
import { count, lengthWords, percent, weight } from './words';

describe('percent', () => {
  it('never rounds up to 100 % or down to 0 % a figure that is not', () => {
    expect(percent(0.997)).toBe('99.7 %');
    expect(percent(0.9999)).toBe('99.9 %');
    expect(percent(1)).toBe('100 %');
    expect(percent(0.004)).toBe('0.4 %');
    expect(percent(0.0001)).toBe('under 0.1 %');
    expect(percent(0)).toBe('0 %');
    expect(percent(0.967)).toBe('97 %');
  });
});

describe('count', () => {
  it('says one block, two blocks', () => {
    expect(count(1, 'block')).toBe('1 block');
    expect(count(2, 'block')).toBe('2 blocks');
    expect(count(0, 'block')).toBe('0 blocks');
  });
});

describe('sizes from a shelf to a ceiling', () => {
  it('turn to metres and kilograms when they get there', () => {
    expect([40, 400.04, 999.5, 1000, 1500, 2345.6].map(lengthWords)).toEqual([
      '40 mm',
      '400 mm',
      '999.5 mm',
      '1 m',
      '1.5 m',
      '2.3456 m',
    ]);
    expect([124.4, 999.7, 3210].map(weight)).toEqual(['124 g', '1.0 kg', '3.2 kg']);
  });
});
