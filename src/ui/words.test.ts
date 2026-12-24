import { describe, expect, it } from 'vitest';
import { count, percent } from './words';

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
