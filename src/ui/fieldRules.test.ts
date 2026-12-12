import { describe, expect, it } from 'vitest';
import { checkNumber, clusterWords, gnomonProblem, piecesWords } from './fieldRules';

describe('checkNumber', () => {
  it('keeps a value inside the range, with a comma as the decimal point', () => {
    expect(checkNumber('150', 150, 1200, 'mm')).toEqual({ ok: true, value: 150 });
    expect(checkNumber(' 2,5 ', 0.6, 5, 'mm')).toEqual({ ok: true, value: 2.5 });
  });

  it('refuses, never clamps, a value outside the range, and names the range', () => {
    expect(checkNumber('50', 150, 1200, 'mm')).toEqual({
      ok: false,
      message: 'Must be between 150 and 1200 mm.',
    });
    expect(checkNumber('0.5', 0.6, 5, 'mm')).toEqual({
      ok: false,
      message: 'Must be between 0.6 and 5 mm.',
    });
    expect(checkNumber('', 150, 1200, 'mm')).toEqual({ ok: false, message: 'Enter a number.' });
    expect(checkNumber('abc')).toMatchObject({ ok: false });
  });
});

describe('gnomonProblem', () => {
  it('asks for a distance first', () => {
    expect(gnomonProblem('')).toMatch(/^Enter where the tip of the shadow is, over 40 mm/);
    expect(gnomonProblem('30')).toMatch(/more than 40 mm/);
  });

  it('names the real problem when the light would be too high', () => {
    // 41 mm gives 25 · 41 / 1 = 1025 mm: the distance is over 40, the height is the problem.
    expect(gnomonProblem('41')).toMatch(/^That puts the light 1025 mm up, and the most is 200 mm/);
  });

  it('has none for a usable measure', () => {
    expect(gnomonProblem('80')).toBeNull();
  });
});

describe('slider words', () => {
  it('reads the values as words, not bare fractions', () => {
    expect(piecesWords(0.5)).toBe('A middling number of blocks');
    expect(piecesWords(0)).toBe('Fewest blocks');
    expect(clusterWords(0.45)).toMatch(/^Compact/);
    expect(clusterWords(0.7)).toMatch(/^Spread/);
  });
});
