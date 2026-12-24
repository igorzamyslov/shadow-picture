/** Pictures made of rings and the promises any solve keeps, shared by the solver's tests. */
import { expect } from 'vitest';
import {
  type Mask,
  createMask,
  forEachPixelInRing,
  gridAtResolution,
  rasterizeRing,
} from './raster';
import { buildRuleViolations, gapViolations } from './rules';
import { analyticPointShadow } from './simulate';
import { type Assembly, type Ring, type Scene } from './types';

export function pointScene(scene: Scene): Scene {
  return { ...scene, lamp: { ...scene.lamp, emitterLateralMm: 0, emitterAxialMm: 0 } };
}

export function polygonMask(board: number, rings: Ring[], mmPerPx = 0.5): Mask {
  const grid = gridAtResolution({ width: board, height: board }, mmPerPx);
  const m = createMask(grid.width, grid.height);
  for (const r of rings) rasterizeRing(grid, r, m);
  return m;
}

export function circle(cx: number, cy: number, r: number, k = 240): Ring {
  return Array.from({ length: k }, (_, i) => ({
    x: cx + r * Math.cos((i * 2 * Math.PI) / k),
    y: cy + r * Math.sin((i * 2 * Math.PI) / k),
  }));
}

/**
 * Every invariant that must hold for any solve: gaps, build rules (which
 * include containment, glass keep-out and the socket), and coverage — each
 * (bin, run) is covered at the point-source level, or was reported.
 */
export function checkInvariants(a: Assembly, target: Mask, gapMm: number): void {
  expect(gapViolations(a.pieces, gapMm)).toEqual([]);
  for (const p of a.pieces) {
    expect(buildRuleViolations(a.scene, a.profile, p), `piece ${String(p.id)} (${p.role})`).toEqual(
      [],
    );
  }
  // Footprints stand on the picture itself, not just on the filtered profile.
  const grid = gridAtResolution(a.scene.board, a.scene.board.width / target.width);
  let inside = 0;
  let total = 0;
  for (const p of a.pieces) {
    forEachPixelInRing(grid, p.footprint, (i) => {
      total++;
      if (target.data[i] === 1) inside++;
      return true;
    });
  }
  if (total > 0) expect(inside / total).toBeGreaterThan(0.995);

  const s = analyticPointShadow(pointScene(a.scene), a.profile, a.pieces);
  const infeasible = new Set(
    (a.report.infeasible ?? []).map((x) => `${String(x.bin)}:${String(x.run)}`),
  );
  const uncoveredByRun = new Map<number, number>();
  for (let bin = 0; bin < a.profile.bins; bin++) {
    const runs = a.profile.runs[bin] ?? [];
    runs.forEach((run, k) => {
      const reach = s.reach[bin * s.runStride + k] ?? 0;
      // A piece capped by the cone can never throw past b.
      expect(reach).toBeLessThanOrEqual(run.b + 1e-6);
      if (reach >= run.b - 1e-6 || infeasible.has(`${String(bin)}:${String(k)}`)) return;
      if (k === 0 && run.a < 15)
        throw new Error(`first-run bin ${String(bin)} neither covered nor INFEASIBLE`);
      uncoveredByRun.set(k + 1, (uncoveredByRun.get(k + 1) ?? 0) + 1);
    });
  }
  for (const [run, n] of uncoveredByRun) {
    const reported = a.report.droppedFeatures.find((d) => d.run === run)?.uncoveredBins ?? 0;
    expect(n, `run ${String(run)} uncovered bins must be reported`).toBeLessThanOrEqual(reported);
  }
}
