/**
 * Checks shared by the mosaic tests: the visible crack, honest bin coverage
 * and the tiling promises a fuzz run must keep.
 */
import { expect } from 'vitest';
import { type MosaicResult } from './mosaic';
import { bounds, boundsOverlap, ringDistance } from './polygon';
import { percentile } from './profile';
import { buildRuleViolations, gapViolations } from './rules';
import { analyticPointShadow } from './simulate';
import { type Piece, type PolarProfile, type Scene } from './types';

export function pointScene(s: Scene): Scene {
  return { ...s, lamp: { ...s.lamp, emitterLateralMm: 0, emitterAxialMm: 0 } };
}

/** Median distance from each tile to its nearest neighbour: the visible crack. */
export function medianCrack(pieces: readonly Piece[]): number {
  const bb = pieces.map((p) => bounds(p.footprint));
  const nn = pieces.map((p, i) => {
    let m = Number.POSITIVE_INFINITY;
    pieces.forEach((q, j) => {
      const a = bb[i];
      const b = bb[j];
      if (i !== j && a && b && boundsOverlap(a, b, 5))
        m = Math.min(m, ringDistance(p.footprint, q.footprint));
    });
    return m;
  });
  return percentile(
    nn.filter((d) => Number.isFinite(d)),
    50,
  );
}

/**
 * Bins whose point-source shadow stops short of b₁ by more than half a
 * millimetre: each must be reported INFEASIBLE, never counted covered.
 */
export function shortBins(s: Scene, profile: PolarProfile, pieces: readonly Piece[]): number {
  const sh = analyticPointShadow(pointScene(s), profile, pieces);
  let short = 0;
  for (let bin = 0; bin < profile.bins; bin++) {
    const run = profile.runs[bin]?.[0];
    if (!run) continue;
    const reach = sh.reach[bin * sh.runStride] ?? 0;
    // Never past the outline: every top is under the cone.
    expect(reach).toBeLessThanOrEqual(run.b + 1e-6);
    if (reach < run.b - 0.5) short++;
  }
  return short;
}

/** The tiling promises shared by full solves and the fuzz: gaps, rules, coverage, honest bins. */
export function checkTiles(
  s: Scene,
  profile: PolarProfile,
  res: Pick<MosaicResult, 'pieces' | 'coverage' | 'report'>,
  gap: number,
): void {
  // No two tiles closer than the gap, and the cracks no wider than asked:
  // photo 3's hairlines, not crazy paving.
  expect(gapViolations(res.pieces, gap)).toEqual([]);
  expect(medianCrack(res.pieces)).toBeLessThanOrEqual(gap + 0.1);
  for (const p of res.pieces) {
    expect(
      buildRuleViolations(s, profile, p, { allowOverhang: true }),
      `tile ${String(p.id)}`,
    ).toEqual([]);
  }
  expect(res.coverage.exceptGaps).toBeGreaterThanOrEqual(0.97);
  expect(res.coverage.tiled).toBeGreaterThanOrEqual(0.85);
  // A rim tile that cannot stand to the cone is reported, not counted.
  expect(shortBins(s, profile, res.pieces)).toBeLessThanOrEqual(res.report.infeasibleBins ?? 0);
}
