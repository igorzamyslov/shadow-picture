import { describe, expect, it } from 'vitest';
import { checkLength, checkNumber, clusterWords, gnomonProblem, piecesWords } from './fieldRules';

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

describe('checkLength', () => {
  const size = (text: string) => checkLength(text, 150, 10_000);

  it.each([
    ['1.5 m', 1500],
    ['150cm', 1500],
    ['2,4 m', 2400],
    ['800', 800],
    ['800 MM', 800],
    [' .5m ', 500],
    ['0.41 m', 410],
    ['10m', 10_000],
    ['4 ft', 1219],
    ['4 feet', 1219],
    ['1,5ft', 457],
    ['40 in', 1016],
    ['40"', 1016],
    ['40 inches', 1016],
    [`6' 6"`, 1981],
    ['6′6″', 1981],
    ['6 ft 6 in', 1981],
    [`6'6`, 1981],
  ])('reads %s', (text, value) => {
    expect(size(text)).toEqual({ ok: true, value });
  });

  it.each(['abc', '1.5 yd', '1.5.2 m', 'm', '1e3', '1,5,0', '3 m 20', 'ft', '3 in 2 ft'])(
    'refuses %s',
    (text) => {
      expect(size(text)).toEqual({
        ok: false,
        message: 'Not a size. Type it like 400 mm, 1.5 m or 4 ft.',
      });
    },
  );

  it('names the range, and how to say what was likely meant, with and without letters', () => {
    expect(size('12 m')).toEqual({ ok: false, message: 'Must be between 150 mm and 10 m.' });
    expect(size('-3')).toEqual({ ok: false, message: 'Must be between 150 mm and 10 m.' });
    expect(size('1.5')).toEqual({
      ok: false,
      message: 'Must be between 150 mm and 10 m. For 1.5 m, type the m too, or 1500.',
    });
    expect(size('60')).toEqual({
      ok: false,
      message: 'Must be between 150 mm and 10 m. For 60 cm, type the cm too, or 600.',
    });
    // Nobody means metres in the gap between two blocks.
    expect(checkLength('0.1', 0.6, 5)).toEqual({
      ok: false,
      message: 'Must be between 0.6 mm and 5 mm.',
    });
    expect(size('')).toMatchObject({ ok: false });
    expect(size('40 ft')).toEqual({ ok: false, message: 'Must be between 150 mm and 10 m.' });
    // A gap is not rounded to a millimetre.
    expect(checkLength('0.1 in', 0.6, 5)).toEqual({ ok: true, value: 2.54 });
  });
});

describe('gnomonProblem', () => {
  it('asks for a distance first', () => {
    expect(gnomonProblem('')).toMatch(/^Enter where the tip of the shadow is, over 40 mm/);
    expect(gnomonProblem('30')).toMatch(/more than 40 mm/);
  });

  it('names the real problem when the light would be too high', () => {
    // 40.4 mm gives 25 · 40.4 / 0.4 = 2525 mm: the distance is over 40, the height is the problem.
    expect(gnomonProblem('40.4')).toMatch(/^That puts the light 2525 mm up, and the most is 2 m/);
  });

  it('has none for a usable measure', () => {
    expect(gnomonProblem('80')).toBeNull();
  });
});

describe('slider words', () => {
  it('reads the values as words, not bare fractions', () => {
    expect(piecesWords(0.5)).toBe('A middling number of blocks');
    expect(piecesWords(0)).toBe('Fewest blocks');
    expect(clusterWords(0)).toMatch(/^Compact/);
    expect(clusterWords(1)).toMatch(/^Spread/);
  });
});
