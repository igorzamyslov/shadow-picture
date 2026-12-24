/** What is wrong with a kit, as codes and numbers. The words belong to whoever shows it. */

import { type BedAxis, type Nesting } from './plate';

export interface BlockTooBig {
  readonly code: 'block-too-big';
  /** The block's number. */
  readonly block: number;
  readonly sizeMm: { readonly width: number; readonly depth: number; readonly height: number };
  readonly bedMm: { readonly width: number; readonly depth: number; readonly height: number };
  /** Which way it exceeds the printer. */
  readonly over: readonly BedAxis[];
}

export type KitProblem = BlockTooBig;

export function nestingProblems(
  nesting: Nesting,
  heights: ReadonlyMap<number, number>,
): KitProblem[] {
  const { width, depth, height } = nesting.bed;
  const round = (v: number): number => Number(v.toFixed(1));
  return nesting.placements
    .filter((p) => p.oversized)
    .map((p) => ({
      code: 'block-too-big',
      block: p.id,
      sizeMm: {
        width: round(p.max.x - p.min.x),
        depth: round(p.max.y - p.min.y),
        height: round(heights.get(p.id) ?? 0),
      },
      bedMm: { width, depth, height },
      over: p.over,
    }));
}
