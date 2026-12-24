import { beforeAll, describe, expect, it } from 'vitest';
import { pieceHeight } from './cone';
import { fixtureMask, silhouetteMask } from './fixtures';
import { rasterizeAssembly } from './heightfield';
import { computeMetrics, outlineErrors } from './metrics';
import { percentile } from './profile';
import { distanceToSegment } from './polygon';
import { type Mask, createMask, forEachPixelInRing, gridAtResolution, rasterizeRing } from './raster';
import { mulberry32 } from './random';
import { buildRuleViolations, gapViolations } from './rules';
import { defaultScene, validateScene } from './scene';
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
  it('terminates with every invariant on 16 random blobs', () => {
    const rng = mulberry32(2024);
    const scene = defaultScene(1, 300);
    let solved = 0;
    // Sixteen draws cover the harmonics and the dial as well as thirty did;
    // the shadow is scored at 2 mm (the invariants are on the pieces).
    for (let n = 0; n < 16; n++) {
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
      const a = solve({ ...defaultSolveOptions(scene, target), seed: n, pieces: rng(), metricsMmPerPx: 2 });
      if (a.report.lampGate || a.pieces.length === 0) continue;
      solved++;
      checkInvariants(a, target, 1);
      expect(a.report.infeasibleBins).toBeLessThan(10);
    }
    expect(solved).toBeGreaterThan(13);
  });
});

/** Parameter intervals of the ray `c + s·u` inside the ring (even–odd). */
function rayInterval(ring: Ring, cx: number, cy: number, ux: number, uy: number): [number, number][] {
  const ss: number[] = [];
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % ring.length];
    if (!p || !q) continue;
    const ex = q.x - p.x;
    const ey = q.y - p.y;
    const den = ux * ey - uy * ex;
    if (Math.abs(den) < 1e-12) continue;
    const s = ((p.x - cx) * ey - (p.y - cy) * ex) / den;
    const v = ((p.x - cx) * uy - (p.y - cy) * ux) / den;
    if (v >= 0 && v < 1 && s >= 0) ss.push(s);
  }
  ss.sort((a, b) => a - b);
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < ss.length; i += 2) out.push([ss[i] ?? 0, ss[i + 1] ?? 0]);
  return out;
}

/**
 * Brute-force point-source shadow edge on ray θ: the farthest board point
 * whose sight line to an emitter at height `ez` on the axis is blocked by a
 * piece, found by marching the line against `pieceHeight` (the solid itself;
 * nothing here reads b from the profile) and bisecting the lit/dark change
 * beyond the outermost piece.
 */
function bruteEdge(a: Assembly, theta: number, ez: number): number {
  const { x: cx, y: cy } = a.scene.lamp;
  const ux = Math.cos(theta);
  const uy = Math.sin(theta);
  const spans: { piece: Assembly['pieces'][number]; s0: number; s1: number }[] = [];
  for (const piece of a.pieces) {
    for (const [s0, s1] of rayInterval(piece.footprint, cx, cy, ux, uy)) spans.push({ piece, s0, s1 });
  }
  if (spans.length === 0) return 0;
  const dark = (rho: number): boolean => {
    for (const { piece, s0, s1 } of spans) {
      for (let s = s0; s <= s1; s += 0.02) {
        const h = pieceHeight(a.scene, a.profile, piece, cx + s * ux, cy + s * uy);
        if (h > 0 && h >= ez * (1 - s / rho)) return true;
      }
    }
    return false;
  };
  let lo = Math.max(...spans.map((x) => x.s1)) + 0.01;
  if (!dark(lo)) return lo;
  let hi = lo + 50;
  while (dark(hi)) hi += 50;
  for (let k = 0; k < 20; k++) {
    const mid = (lo + hi) / 2;
    if (dark(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}

describe('independent check: brute-force ray march on a solved disc', () => {
  // A disc of known radius about a fixed lamp: its shadow must end on the
  // disc's own edge, which the brute force finds without the profile.
  const R = 110;
  const scene = pointScene(defaultScene(1, 300));
  const dirs = Array.from({ length: 180 }, (_, i) => ((i + 0.37) * 2 * Math.PI) / 180);
  let a: Assembly;
  let edges: number[] = [];
  beforeAll(() => {
    a = solve({ ...defaultSolveOptions(scene, polygonMask(300, [circle(0, 0, R, 720)])), seed: 4, autoLamp: false });
    edges = dirs.map((t) => bruteEdge(a, t, scene.lamp.heightMm));
  });

  it('puts the shadow edge on the disc edge within 1 mm in ≥ 97 % of directions', () => {
    const good = edges.filter((e) => Math.abs(e - R) <= 1).length;
    expect(good / dirs.length).toBeGreaterThanOrEqual(0.97);
  });

  it('moves the outline < 12 mm on average when the lamp is 2 mm lower (regression guard)', () => {
    const lower = dirs.map((t) => bruteEdge(a, t, scene.lamp.heightMm - 2));
    const shift = lower.reduce((s, e, i) => s + Math.abs(e - (edges[i] ?? 0)), 0) / dirs.length;
    expect(shift).toBeLessThan(12);
    // It does move: the tops are a fixed solid, not re-cut for the new lamp.
    expect(shift).toBeGreaterThan(0.5);
  });
});

describe('simulator bias', () => {
  // Point source, so the analytic edge is exact; the simulated edge is read
  // as the midpoint between the last dark and first lit pixel centres on the
  // bin-centre ray, which carries no bias of its own.
  it.each(['blob', 'head'] as const)('%s: |mean(sim R − analytic R)| ≤ 0.3 mm', (fx) => {
    const a = solve({ ...defaultSolveOptions(scene400, fixtureMask(fx, grid400)), seed: 3 });
    const sc = pointScene(a.scene);
    const pr = a.profile;
    const an = analyticPointShadow(sc, pr, a.pieces);
    const hf = rasterizeAssembly(sc, pr, a.pieces, 0.5);
    const f = renderShadow(sc, hf, hf.grid, { samples: 1 });
    const { width: W } = hf.grid;
    const d: number[] = [];
    for (let b = 0; b < pr.bins; b++) {
      const R = an.R[b] ?? 0;
      if (!pr.runs[b]?.[0] || !(R > 20 && R < 1e4)) continue;
      const th = ((b + 0.5) * 2 * Math.PI) / pr.bins;
      let lastDark = -1;
      let firstLit = -1;
      for (let r = R - 10; r < R + 10; r += 0.05) {
        const ix = Math.floor((pr.center.x + r * Math.cos(th) + 200) / 0.5);
        const iy = Math.floor((200 - pr.center.y - r * Math.sin(th)) / 0.5);
        const i = iy * W + ix;
        if ((hf.ids[i] ?? -1) >= 0) continue;
        const rc = Math.hypot(-200 + (ix + 0.5) * 0.5 - pr.center.x, 200 - (iy + 0.5) * 0.5 - pr.center.y);
        if ((f.data[i] ?? 0) >= 0.5) {
          lastDark = rc;
          firstLit = -1;
        } else if (lastDark >= 0 && firstLit < 0) firstLit = rc;
      }
      if (lastDark > 0 && firstLit > 0) d.push((lastDark + firstLit) / 2 - R);
    }
    expect(d.length).toBeGreaterThan(600);
    expect(Math.abs(d.reduce((s, v) => s + v, 0) / d.length)).toBeLessThanOrEqual(0.3);
  });
});

describe('edge cases', () => {
  const scene = defaultScene(1, 300);
  const disc = polygonMask(300, [circle(0, 0, 100)]);

  it('refuses an empty picture instead of scoring it perfect', () => {
    const empty = polygonMask(300, []);
    expect(() => solve(defaultSolveOptions(scene, empty))).toThrow(/empty/);
    expect(() => solve({ ...defaultSolveOptions(scene, empty), autoLamp: false })).toThrow(/empty/);
  });

  it('solves an all-dark board sanely', () => {
    const full = polygonMask(300, []);
    full.data.fill(1);
    const a = solve(defaultSolveOptions(scene, full));
    expect(a.pieces.length).toBeGreaterThan(10);
    expect(Number.isFinite(a.metrics.outlineErrorMeanMm)).toBe(true);
    expect(a.metrics.coverageBeyondCluster).toBeGreaterThan(0.9);
    for (const p of a.pieces) expect(buildRuleViolations(a.scene, a.profile, p)).toEqual([]);
  });

  it('a fixed lamp off the picture gets a finite or plain-words note, never ×Infinity', () => {
    const off = { ...scene, lamp: { ...scene.lamp, x: -120, y: -120 } };
    const a = solve({ ...defaultSolveOptions(off, polygonMask(300, [circle(80, 80, 30)])), autoLamp: false });
    const notes = a.report.notes.join(' ');
    expect(notes).not.toContain('Infinity');
    if (a.report.lampGate) expect(Number.isFinite(a.report.lampGate.scaleNeeded)).toBe(true);
  });

  it('clamps a gap below 0.6 mm and says so', () => {
    const a = solve({ ...defaultSolveOptions(scene, disc), gapMm: 0, autoLamp: false });
    expect(gapViolations(a.pieces, 0.6)).toEqual([]);
    expect(a.report.notes.join(' ')).toContain('0.6 mm');
  });

  it('clamps the pieces dial: NaN is the default, out of range is its end', () => {
    const base = { ...defaultSolveOptions(scene, disc), autoLamp: false };
    expect(solve({ ...base, pieces: Number.NaN }).pieces).toEqual(solve({ ...base, pieces: 0.5 }).pieces);
    expect(solve({ ...base, pieces: 7 }).pieces).toEqual(solve({ ...base, pieces: 1 }).pieces);
  });

  it('rejects a lamp low enough to put the glass into the board', () => {
    const low = { ...scene, lamp: { ...scene.lamp, heightMm: 12 } };
    expect(validateScene(low).join(' ')).toContain('raise it');
    expect(() => solve(defaultSolveOptions(low, disc))).toThrow(/glass/);
    expect(validateScene(scene)).toEqual([]);
  });
});

describe('metrics are scored against the picture, not the filtered profile', () => {
  it('counts a notch the filter closed as spill, which the profile hides', () => {
    // A 4 mm notch cut into the disc: the 8 mm penumbra filter closes it, so
    // the profile thinks it is dark; the user's picture says it is not.
    const scene = defaultScene(1, 300);
    const target = polygonMask(300, [circle(0, 0, 100)]);
    const hole = polygonMask(300, [
      [
        { x: 70, y: -2 },
        { x: 105, y: -2 },
        { x: 105, y: 2 },
        { x: 70, y: 2 },
      ],
    ]);
    for (let i = 0; i < target.data.length; i++) if (hole.data[i] === 1) target.data[i] = 0;
    const a = solve({ ...defaultSolveOptions(scene, target), autoLamp: false });
    const hf = rasterizeAssembly(a.scene, a.profile, a.pieces, 1);
    const field = renderShadow(a.scene, hf, hf.grid, { samples: 32 });
    const base = { scene: a.scene, profile: a.profile, pieces: a.pieces, hf, field, clusterSize: a.clusterSize, infeasibleBins: 0, droppedFeatures: 0 };
    const vsProfile = computeMetrics(base);
    const vsPicture = computeMetrics({ ...base, target });
    // The notch is ~120 mm² of shadow the picture did not ask for.
    expect(vsPicture.spill).toBeGreaterThan(vsProfile.spill + 0.002);
    expect(vsPicture.iouBeyondCluster).toBeLessThan(vsProfile.iouBeyondCluster);
    // solve() itself scores against the picture.
    expect(a.metrics.spill).toBeCloseTo(vsPicture.spill, 6);
  });
});

describe('quality over several seeds', () => {
  const scene = defaultScene(1, 400);
  const grid = gridAtResolution(scene.board, 0.5);
  /** Means over seeds 1–8, at the default pitches: one seed's luck swings each number by a sixth or more. */
  const means = (name: 'bird' | 'star'): { lit: number; wing: number; iou: number; p95: number } => {
    const target = fixtureMask(name, grid);
    const sum = { lit: 0, wing: 0, iou: 0, p95: 0 };
    for (let seed = 1; seed <= 8; seed++) {
      const { metrics: m } = solve({ ...defaultSolveOptions(scene, target), seed });
      sum.lit += m.litBeyondClusterPct / 8;
      sum.wing += (m.runCoverage[1]?.darkFraction ?? 1) / 8;
      sum.iou += m.iouBeyondCluster / 8;
      sum.p95 += m.outlineErrorP95Mm / 8;
    }
    return sum;
  };

  it('bird: the repair pass earns its place', () => {
    // Without the pass these are 1.91 % lit and a wing 83 % dark; with it,
    // 1.39 % and 88 %.
    const m = means('bird');
    expect(m.lit).toBeLessThanOrEqual(1.5);
    expect(m.wing).toBeGreaterThanOrEqual(0.865);
    expect(m.iou).toBeGreaterThanOrEqual(0.945);
  });

  it('star: twelve points stay points', () => {
    // Filtered at 0.35 of the penumbra the points were rounded off: 2.12 %
    // lit, p95 3.5 mm, overlap 0.907.
    const m = means('star');
    expect(m.lit).toBeLessThanOrEqual(1.5);
    expect(m.p95).toBeLessThanOrEqual(2.9);
    expect(m.iou).toBeGreaterThanOrEqual(0.918);
  });

  it('the same input gives the same assembly, down to the shadow', () => {
    for (const silhouette of [undefined, silhouetteMask('heart', 180, 165)]) {
      const options = {
        ...defaultSolveOptions(scene, fixtureMask(silhouette ? 'head' : 'bird', grid)),
        metricsMmPerPx: 2,
        ...(silhouette ? { silhouette } : {}),
      };
      expect(solve(options)).toEqual(solve(options));
    }
  });
});

describe('a lamp fitting wider than the usual holder', () => {
  const scene = defaultScene(1, 800);
  const target = fixtureMask('head', gridAtResolution(scene.board, 1));
  const wide: Scene = { ...scene, lamp: { ...scene.lamp, socketRadiusMm: 50 } };

  it.each([
    ['scattered blocks', {}],
    ['a silhouette in shards', { silhouette: silhouetteMask('heart', 180, 165) }],
    [
      'a silhouette in masonry',
      { silhouette: silhouetteMask('heart', 180, 165), tileStyle: 'masonry' as const },
    ],
  ])('keeps %s clear of it, and the picture still comes out', (_name, extra) => {
    const a = solve({ ...defaultSolveOptions(wide, target), ...extra, metricsMmPerPx: 4 });
    expect(a.pieces.length).toBeGreaterThan(10);
    const { x, y } = a.scene.lamp;
    for (const p of a.pieces) {
      const near = Math.min(
        ...p.footprint.map((v, i) =>
          distanceToSegment({ x, y }, v, p.footprint[(i + 1) % p.footprint.length] ?? v),
        ),
      );
      expect(near, `piece ${String(p.id)}`).toBeGreaterThanOrEqual(50 - 1e-6);
      expect(buildRuleViolations(a.scene, a.profile, p)).toEqual([]);
    }
    expect(a.metrics.iouBeyondCluster).toBeGreaterThan(0.9);
  });

  it('is the usual holder when the scene does not say', () => {
    const said: Scene = { ...scene, lamp: { ...scene.lamp, socketRadiusMm: 15 } };
    const pieces = (s: Scene): Assembly['pieces'] =>
      solve({ ...defaultSolveOptions(s, target), metricsMmPerPx: 4 }).pieces;
    expect(pieces(said)).toEqual(pieces(scene));
  });
});
