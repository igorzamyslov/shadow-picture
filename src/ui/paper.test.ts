import { describe, expect, it } from 'vitest';
import { paperFor } from './paper';

describe('the paper', () => {
  it('is Letter where that is usual, and A4 elsewhere or where the region is not said', () => {
    expect(['en-US', 'fr-CA', 'es-MX'].map(paperFor)).toEqual(['letter', 'letter', 'letter']);
    expect(['en-GB', 'de-DE', 'de', 'en', 'es-ES'].map(paperFor)).toEqual(Array(5).fill('a4'));
    expect(['', 'not a language'].map(paperFor)).toEqual(['a4', 'a4']);
  });
});
