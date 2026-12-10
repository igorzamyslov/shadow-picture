import { beforeAll, describe, expect, it } from 'vitest';
import { fixtureMask } from './fixtures';
import { rasterizeAssembly } from './heightfield';
import { outlineErrors } from './metrics';
import { percentile } from './profile';
import { type Mask, createMask, forEachPixelInRing, gridAtResolution, rasterizeRing } from './raster';
import { mulberry32 } from './random';
import { buildRuleViolations, gapViolations } from './rules';
import { defaultScene } from './scene';
import { analyticPointShadow, renderShadow } from './simulate';
import { defaultSolveOptions, solve } from './solve';
import { type Assembly, type Ring, type Scene } from './types';

function pointScene(scene: Scene): Scene {
  return { ...scene, lamp: { ...scene.lamp, emitterLateralMm: 0, emitterAxialMm: 0 } };
}

function polygonMask(board: number, rings: Ring[]): Mask {
  const grid = gridAtResolution({ width: board, height: board }, 0.5);
  const m = createMask(grid.width, grid.height);
  for (const r of rings) rasterizeRing(grid, r, m);
  return m;
}

function circle(cx: number, cy: number, r: number, k = 240): Ring {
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
function checkInvariants(a: Assembly, target: Mask, gapMm: number): void {
  expect(gapViolations(a.pieces, gapMm)).toEqual([]);
  for (const p of a.pieces) {
    expect(buildRuleViolations(a.scene, a.profile, p), `piece ${String(p.id)} (${p.role})`).toEqual([]);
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
  const infeasible = new Set((a.report.infeasible ?? []).map((x) => `${String(x.bin)}:${String(x.run)}`));
  const uncoveredByRun = new Map<number, number>();
  for (let bin = 0; bin < a.profile.bins; bin++) {
    const runs = a.profile.runs[bin] ?? [];
    runs.forEach((run, k) => {
      const reach = s.reach[bin * s.runStride + k] ?? 0;
      // A piece capped by the cone can never throw past b.
      expect(reach).toBeLessThanOrEqual(run.b + 1e-6);
      if (reach >= run.b - 1e-6 || infeasible.has(`${String(bin)}:${String(k)}`)) return;
      if (k === 0 && run.a < 15) throw new Error(`first-run bin ${String(bin)} neither covered nor INFEASIBLE`);
      uncoveredByRun.set(k + 1, (uncoveredByRun.get(k + 1) ?? 0) + 1);
    });
  }
  for (const [run, n] of uncoveredByRun) {
    const reported = a.report.droppedFeatures.find((d) => d.run === run)?.uncoveredBins ?? 0;
    expect(n, `run ${String(run)} uncovered bins must be reported`).toBeLessThanOrEqual(reported);
  }
}

const scene400 = defaultScene(1, 400);
const grid400 = gridAtResolution(scene400.board, 0.5);

describe('solve on reference targets (400 mm board, default emitter)', () => {
  const cases: Record<string, { target: Mask; a?: Assembly }> = {
    disc: { target: fixtureMask('disc', grid400) },
    head: { target: fixtureMask('head', grid400) },
  };
  beforeAll(() => {
    for (const c of Object.values(cases)) c.a = solve({ ...defaultSolveOptions(scene400, c.target), seed: 1 });
  });

  for (const name of Object.keys(cases)) {
    it(`${name}: invariants hold`, () => {
      const c = cases[name];
      if (!c?.a) throw new Error('not solved');
      expect(c.a.mode).toBe('scatter');
      expect(c.a.pieces.length).toBeGreaterThanOrEqual(30);
      checkInvariants(c.a, c.target, 1);
    });

    it(`${name}: quality — IoU beyond the cluster ≥ 0.93, outline p95 ≤ 5 mm`, () => {
      const m = cases[name]?.a?.metrics;
      if (!m) throw new Error('not solved');
      expect(m.iouBeyondCluster).toBeGreaterThanOrEqual(0.93);
      expect(m.outlineErrorP95Mm).toBeLessThanOrEqual(5);
      expect(m.tallestMm).toBeLessThanOrEqual(32 + 0.05);
    });
  }

  it('is deterministic per seed and differs across seeds', () => {
    const target = cases['disc']?.target ?? createMask(1, 1);
    const opts = { ...defaultSolveOptions(scene400, target), seed: 7, autoLamp: false };
    const a = solve(opts);
    const b = solve(opts);
    expect(b.pieces).toEqual(a.pieces);
    const c = solve({ ...opts, seed: 8 });
    expect(c.pieces).not.toEqual(a.pieces);
  });
});

describe('point-source exactness', () => {
  const scene = pointScene(defaultScene(1, 200));
  const target = polygonMask(200, [circle(5, -3, 80)]);
  const a = solve({ ...defaultSolveOptions(scene, target), seed: 3, autoLamp: false });

  it('rim tops on the cone put the analytic edge exactly on b', () => {
    const s = analyticPointShadow(scene, a.profile, a.pieces);
    const infeasible = new Set((a.report.infeasible ?? []).map((x) => x.bin));
    let covered = 0;
    for (let bin = 0; bin < a.profile.bins; bin++) {
      const b = a.profile.runs[bin]?.[0]?.b ?? 0;
      if (infeasible.has(bin)) continue;
      expect(Math.abs((s.R[bin] ?? 0) - b)).toBeLessThan(1e-6);
      covered++;
    }
    expect(covered).toBeGreaterThan(700);
  });

  it('the heightfield simulator agrees with the analytic path', () => {
    const hf = rasterizeAssembly(scene, a.profile, a.pieces, 0.5);
    const field = renderShadow(scene, hf, hf.grid, { samples: 1 });
    // With the analytic edge exactly at b, the simulated edge's error is the
    // disagreement between the two paths.
    const errs = outlineErrors(a.profile, hf, field);
    expect(errs.length).toBeGreaterThan(700);
    expect(errs.reduce((x, y) => x + y, 0) / errs.length).toBeLessThan(0.75);
    expect(percentile(errs, 95)).toBeLessThan(2);
  });
});

describe('strays and gates', () => {
  it('covers a detached feature with stray chips in its own run', () => {
    const scene = defaultScene(1, 300);
    const arc: Ring = [
      ...Array.from({ length: 40 }, (_, i) => {
        const t = -0.5 + i / 39;
        return { x: 135 * Math.cos(t), y: 135 * Math.sin(t) };
      }),
      ...Array.from({ length: 40 }, (_, i) => {
        const t = 0.5 - i / 39;
        return { x: 100 * Math.cos(t), y: 100 * Math.sin(t) };
      }),
    ];
    const target = polygonMask(300, [circle(0, 0, 75), arc]);
    const a = solve({ ...defaultSolveOptions(scene, target), seed: 2, autoLamp: false });
    const strays = a.pieces.filter((p) => p.role === 'stray');
    expect(strays.length).toBeGreaterThan(0);
    expect(a.profile.runs[0]?.length).toBe(2);
    checkInvariants(a, target, 1);
    const run2 = a.metrics.runCoverage.find((r) => r.run === 2);
    expect(run2?.binsCovered ?? 0).toBeGreaterThan(0.8 * (run2?.bins ?? 1));
  });

  it('solves a picture too small round the lamp, with a warning (amendment 6)', () => {
    const scene = defaultScene(1, 200);
    const target = polygonMask(200, [circle(0, 0, 45)]);
    const a = solve({ ...defaultSolveOptions(scene, target), autoLamp: false });
    expect(a.pieces.length).toBeGreaterThan(0);
    expect(a.report.lampGate?.scaleNeeded).toBeGreaterThan(1);
    expect(a.report.notes.join(' ')).toContain('enlarge');
    checkInvariants(a, target, 1);
  });

  it('reports, rather than guesses, when no lamp position exists', () => {
    const scene = defaultScene(1, 200);
    const a = solve(defaultSolveOptions(scene, polygonMask(200, [circle(0, 0, 20)])));
    expect(a.pieces).toEqual([]);
    expect(a.report.notes.join(' ')).toContain('no lamp position');
  });
});

describe('termination fuzz', () => {
  it('terminates with every invariant on 30 random blobs', () => {
    const rng = mulberry32(2024);
    const scene = defaultScene(1, 300);
    let solved = 0;
    for (let n = 0; n < 30; n++) {
      const r0 = 85 + 40 * rng();
      const harmonics = Array.from({ length: 4 }, (_, i) => ({
        k: i + 2,
        amp: (0.16 * rng()) / (i + 1),
        phase: 2 * Math.PI * rng(),
      }));
      const cx = (rng() - 0.5) * 20;
      const cy = (rng() - 0.5) * 20;
      const ring: Ring = Array.from({ length: 240 }, (_, i) => {
        const t = (i * 2 * Math.PI) / 240;
        const r = r0 * (1 + harmonics.reduce((s, h) => s + h.amp * Math.sin(h.k * t + h.phase), 0));
        return { x: cx + r * Math.cos(t), y: cy + r * Math.sin(t) };
      });
      const target = polygonMask(300, [ring]);
      const a = solve({ ...defaultSolveOptions(scene, target), seed: n, pieces: rng() });
      if (a.report.lampGate || a.pieces.length === 0) continue;
      solved++;
      checkInvariants(a, target, 1);
      expect(a.report.infeasibleBins).toBeLessThan(10);
    }
    expect(solved).toBeGreaterThan(25);
  });
});
