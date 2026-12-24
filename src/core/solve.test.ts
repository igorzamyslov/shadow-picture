import { beforeAll, describe, expect, it } from 'vitest';
import { fixtureMask, silhouetteMask } from './fixtures';
import { rasterizeAssembly } from './heightfield';
import { computeMetrics, outlineErrors } from './metrics';
import { percentile } from './profile';
import { distanceToSegment } from './polygon';
import { type Mask, createMask, gridAtResolution } from './raster';
import { buildRuleViolations, gapViolations } from './rules';
import { defaultScene, validateScene } from './scene';
import { analyticPointShadow, renderShadow } from './simulate';
import { defaultSolveOptions, solve } from './solve';
import { checkInvariants, circle, pointScene, polygonMask } from './solve.testutil';
import { type Assembly, type Ring, type Scene } from './types';

const scene400 = defaultScene(1, 400);
const grid400 = gridAtResolution(scene400.board, 0.5);

describe('solve on reference targets (400 mm board, default emitter)', () => {
  const cases: Record<string, { target: Mask; a?: Assembly }> = {
    disc: { target: fixtureMask('disc', grid400) },
    head: { target: fixtureMask('head', grid400) },
  };
  beforeAll(() => {
    for (const c of Object.values(cases))
      c.a = solve({ ...defaultSolveOptions(scene400, c.target), seed: 1 });
  });

  for (const name of Object.keys(cases)) {
    it(`${name}: invariants hold`, () => {
      const c = cases[name];
      if (!c?.a) throw new Error('not solved');
      expect(c.a.mode).toBe('scatter');
      expect(c.a.pieces.length).toBeGreaterThanOrEqual(30);
      checkInvariants(c.a, c.target, 1);
    });

    it(`${name}: quality — IoU beyond the cluster ≥ 0.965, outline p95 ≤ 2 mm`, () => {
      const m = cases[name]?.a?.metrics;
      if (!m) throw new Error('not solved');
      expect(m.iouBeyondCluster).toBeGreaterThanOrEqual(0.965);
      expect(m.outlineErrorP95Mm).toBeLessThanOrEqual(2);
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
    const a = solve({
      ...defaultSolveOptions(off, polygonMask(300, [circle(80, 80, 30)])),
      autoLamp: false,
    });
    const notes = a.report.notes.join(' ');
    expect(notes).not.toContain('Infinity');
    expect(notes).not.toContain('NaN');
    // From out there the disc is one more separate part, and stray chips draw it.
    expect(a.status).toBe('ok');
  });

  it('clamps a gap below 0.6 mm and says so', () => {
    const a = solve({ ...defaultSolveOptions(scene, disc), gapMm: 0, autoLamp: false });
    expect(gapViolations(a.pieces, 0.6)).toEqual([]);
    expect(a.report.notes.join(' ')).toContain('0.6 mm');
  });

  it('clamps the pieces dial: NaN is the default, out of range is its end', () => {
    const base = { ...defaultSolveOptions(scene, disc), autoLamp: false };
    expect(solve({ ...base, pieces: Number.NaN }).pieces).toEqual(
      solve({ ...base, pieces: 0.5 }).pieces,
    );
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
    const base = {
      scene: a.scene,
      profile: a.profile,
      pieces: a.pieces,
      hf,
      field,
      clusterSize: a.clusterSize,
      infeasibleBins: 0,
      droppedFeatures: 0,
    };
    const vsProfile = computeMetrics(base);
    const vsPicture = computeMetrics({ ...base, target });
    // The notch is ~120 mm² of shadow the picture did not ask for.
    expect(vsPicture.spill).toBeGreaterThan(vsProfile.spill + 0.002);
    expect(vsPicture.iouBeyondCluster).toBeLessThan(vsProfile.iouBeyondCluster);
    // solve() itself scores against the picture.
    expect(a.metrics.spill).toBeCloseTo(vsPicture.spill, 6);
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
