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

export const mm = (v: number, digits = 0): string => `${v.toFixed(digits)} mm`;
