/** How figures are said, shared by the headline, the notes and the download summary. */

/**
 * A share as a percentage that never rounds to a claim it has not earned: 0.997 is "99.7 %", not
 * "100 %", and 0.004 is "0.4 %", not "0 %".
 */
export function percent(v: number): string {
  const p = 100 * v;
  let s = p.toFixed(0);
  if ((s === '100' && p < 100) || (s === '0' && p > 0)) s = p.toFixed(1);
  if (s === '100.0' && p < 100) s = '99.9';
  if (s === '0.0' && p > 0) return 'under 0.1 %';
  return `${s} %`;
}

/** "1 block", "2 blocks". */
export function count(n: number, one: string, many = `${one}s`): string {
  return `${String(n)} ${n === 1 ? one : many}`;
}

/** At most `digits` decimals and no trailing zeros. */
const trimmed = (v: number, digits: number): string => String(Number(v.toFixed(digits)));

/** A size as a person says it: "400 mm", and from a metre up "1.5 m". Exact to a tenth of a millimetre. */
export function lengthWords(v: number): string {
  return Math.abs(v) >= 1000 ? `${trimmed(v / 1000, 4)} m` : `${trimmed(v, 1)} mm`;
}

/** A size as it is spoken of: "40 cm", and from a metre up "1.5 m". */
export function sizeName(v: number): string {
  return v >= 1000 ? lengthWords(v) : `${trimmed(v / 10, 1)} cm`;
}

/** A length read off a result, where a centimetre in several metres is close enough. */
export function aboutLength(v: number): string {
  return Math.abs(v) >= 1000 ? `${trimmed(v / 1000, 2)} m` : mm(v);
}

/** "124 g", and from a kilogram up "3.1 kg", as spools are sold. */
export function weight(grams: number): string {
  // 999.6 g would round to "1000 g".
  return grams < 999.5 ? `${grams.toFixed(0)} g` : `${(grams / 1000).toFixed(1)} kg`;
}

/** "240 mm²", "35 cm²", "1.2 m²". */
export function area(mm2: number): string {
  if (mm2 < 9999.5) return `${mm2.toFixed(0)} mm²`;
  return mm2 < 999_950 ? `${(mm2 / 100).toFixed(0)} cm²` : `${(mm2 / 1e6).toFixed(1)} m²`;
}

export const PAPER_NAMES = { a4: 'A4', letter: 'Letter' } as const;

export const mm = (v: number, digits = 0): string => `${v.toFixed(digits)} mm`;
