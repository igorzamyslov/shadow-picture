import { describe, expect, it } from 'vitest';
import { fixtureMask, silhouetteMask } from './fixtures';
import { rasterizeAssembly } from './heightfield';
import { computeMetrics } from './metrics';
import { type Mask, createMask, gridAtResolution, rasterizeRing } from './raster';
import { defaultScene, sceneProblems } from './scene';
import { renderShadow } from './simulate';
import { type SolveOptions, defaultSolveOptions, solve } from './solve';
import { gapRange } from './sizes';
import { type Assembly, type Scene, type SolveReason, type SolveStatus } from './types';

const scene = defaultScene(1, 400);
const grid = gridAtResolution(scene.board, 0.5);

/** A quick solve: the verdicts do not need the fine scoring pitch. */
function run(target: Mask, over: Partial<SolveOptions> = {}, s: Scene = scene): Assembly {
  return solve({ ...defaultSolveOptions(s, target), metricsMmPerPx: 2, ...over });
}

function reason<C extends SolveReason['code']>(a: Assembly, code: C): Extract<SolveReason, { code: C }> {
  const r = a.reasons.find((x): x is Extract<SolveReason, { code: C }> => x.code === code);
  if (!r) throw new Error(`no ${code} in ${JSON.stringify(a.reasons)}`);
  return r;
}

/** Blocks this low must stand right at the outline under a 400 mm lamp. */
const LOW_PRINTER = { width: 220, depth: 220, height: 60 };

function disc(radius: number): Mask {
  const m = createMask(grid.width, grid.height);
  const ring = Array.from({ length: 180 }, (_, i) => ({
    x: radius * Math.cos((i * Math.PI) / 90),
    y: radius * Math.sin((i * Math.PI) / 90),
  }));
  rasterizeRing(grid, ring, m);
  return m;
}

function withLamp(lamp: Partial<Scene['lamp']>): Scene {
  return { ...scene, lamp: { ...scene.lamp, ...lamp } };
}

describe('verdicts: a good solve', () => {
  it('is ok, with nothing to say', () => {
    for (const name of ['head', 'blob', 'bird'] as const) {
      const a = run(fixtureMask(name, grid));
      expect(a.status, name).toBe('ok');
      expect(a.reasons, name).toEqual([]);
    }
    const heart = run(fixtureMask('head', grid), { silhouette: silhouetteMask('heart', 180, 165) });
    expect([heart.status, heart.reasons]).toEqual(['ok', []]);
  });

  it('hands back the very shadow it was scored on', () => {
    const target = fixtureMask('bird', grid);
    const scatter = run(target);
    const mosaic = run(fixtureMask('head', grid), { silhouette: silhouetteMask('heart', 180, 165) });
    for (const a of [scatter, mosaic]) {
      const s = a.shadow;
      if (!s) throw new Error('no shadow');
      expect(s.mmPerPx).toBe(2);
      const hf = rasterizeAssembly(a.scene, a.profile, a.pieces, s.mmPerPx);
      expect([s.field.width, s.field.height]).toEqual([hf.grid.width, hf.grid.height]);
      const fresh = renderShadow(a.scene, hf, hf.grid, { samples: s.samples });
      // Equal to the last bit: the repair pass's windowed updates included.
      expect(fresh.data.every((v, i) => v === s.field.data[i])).toBe(true);
    }
    const s = scatter.shadow;
    if (!s) throw new Error('no shadow');
    const again = computeMetrics({
      scene: scatter.scene,
      profile: scatter.profile,
      pieces: scatter.pieces,
      hf: rasterizeAssembly(scatter.scene, scatter.profile, scatter.pieces, 2),
      field: s.field,
      clusterSize: scatter.clusterSize,
      infeasibleBins: 0,
      droppedFeatures: 0,
      target,
    });
    expect(again.litBeyondClusterPct).toBe(scatter.metrics.litBeyondClusterPct);
  });
});

describe('verdicts: pictures that cannot work', () => {
  it('6 mm stripes: no spot is wide enough for the lamp', () => {
    const stripes = createMask(grid.width, grid.height);
    for (let y = 0; y < grid.height; y++) {
      for (let x = 0; x < grid.width; x++) if (Math.floor(x / 12) % 2 === 0) stripes.data[y * grid.width + x] = 1;
    }
    const a = run(stripes);
    expect(a.status).toBe('unsuitable');
    expect(a.pieces).toEqual([]);
    const r = reason(a, 'no-lamp-room');
    // The board's edge does not count against a spot, so the stripe along it
    // offers its whole width.
    expect(r.widestRadiusMm).toBeCloseTo(6, 6);
    expect(r.neededRadiusMm).toBe(28.5);
    // It used to claim nothing was lit; all of it is.
    expect(a.metrics.litBeyondClusterPct).toBe(100);
    // With the lamp put down by hand it fails later, and still says so.
    const byHand = run(stripes, { autoLamp: false });
    expect(byHand.status).toBe('unsuitable');
    expect(reason(byHand, 'poor-match').litShare).toBeGreaterThan(0.5);
    expect(byHand.reasons.length).toBeGreaterThan(1);
  });

  it('a 25 mm disc: too small, and by how much', () => {
    const a = run(disc(12.5), { autoLamp: false });
    expect(a.pieces).toEqual([]);
    expect(a.status).toBe('unsuitable');
    const { scaleNeeded } = reason(a, 'picture-too-small');
    expect(scaleNeeded).toBeGreaterThan(3);
    expect(reason(a, 'poor-match')).toMatchObject({ litShare: 1, iou: 0 });
    // The advice works.
    const bigger = run(disc(12.5 * scaleNeeded * 1.02), { autoLamp: false });
    expect(bigger.status).toBe('ok');
  });

  it('an all-dark board solves well but is no picture', () => {
    const black = createMask(grid.width, grid.height);
    black.data.fill(1);
    const a = run(black);
    expect(a.status).toBe('unsuitable');
    reason(a, 'picture-all-dark');
  });

  it('a lamp standing off the picture', () => {
    const a = run(disc(8), { autoLamp: false }, withLamp({ x: 180, y: 180 }));
    expect(a.status).toBe('unsuitable');
    reason(a, 'lamp-off-picture');
  });

  it('every status but ok comes with a reason', () => {
    const cases: readonly (readonly [Assembly, SolveStatus, SolveReason['code']])[] = [
      [run(disc(12.5)), 'unsuitable', 'no-lamp-room'],
      [run(disc(12.5), { autoLamp: false }), 'unsuitable', 'picture-too-small'],
      [run(fixtureMask('head', grid), { maxPieceMm: LOW_PRINTER }, withLamp({ heightMm: 400 })), 'not-scorable', 'cluster-covers-picture'],
      [run(fixtureMask('bird', grid), {}, withLamp({ heightMm: 300 })), 'unsuitable', 'lamp-too-high'],
    ];
    for (const [a, status, first] of cases) expect([a.status, a.reasons[0]?.code]).toEqual([status, first]);
  });
});

describe('verdicts: a result too hidden to score', () => {
  it('a cluster that covers the picture is not 0 % lit, it is not scorable', () => {
    // The zone left out of the scores is ρ·b₁·1.15: at the largest ρ nothing
    // is left, and "0 % lit, 100 % match" was reported for it. Only a printer
    // far too low for the lamp still drives ρ there.
    const a = run(fixtureMask('head', grid), { maxPieceMm: LOW_PRINTER }, withLamp({ heightMm: 400 }));
    expect(a.clusterSize).toBeGreaterThan(0.93);
    expect(a.status).toBe('not-scorable');
    expect(reason(a, 'cluster-covers-picture').visibleShare).toBeLessThan(0.05);
  });
});

describe('verdicts: the lamp', () => {
  it('too high: names the height and a range that works', () => {
    const target = fixtureMask('bird', grid);
    const high = run(target, {}, withLamp({ heightMm: 200 }));
    const r = reason(high, 'lamp-too-high');
    expect(r.heightMm).toBe(200);
    expect(r.maxHeightMm).toBeGreaterThan(r.minHeightMm);
    for (const heightMm of [r.minHeightMm, r.maxHeightMm]) {
      const s = withLamp({ heightMm });
      expect(sceneProblems(s)).toEqual([]);
      const a = run(target, {}, s);
      expect(a.status, String(heightMm)).toBe('ok');
      expect(a.reasons.some((x) => x.code === 'lamp-too-high'), String(heightMm)).toBe(false);
      expect(a.metrics.iouBeyondCluster).toBeGreaterThan(high.metrics.iouBeyondCluster);
    }
  });

  it('a glow too tall for its height: each change named answers it alone', () => {
    const target = fixtureMask('star', grid);
    const tall = { emitterAxialMm: 40 };
    const r = reason(run(target, {}, withLamp(tall)), 'glow-too-large');
    expect(r.penumbraMm).toBeGreaterThan(80);
    const { maxGlowHeightMm, minLampHeightMm } = r;
    if (maxGlowHeightMm === undefined || minLampHeightMm === undefined) throw new Error('no way out offered');
    for (const lamp of [{ emitterAxialMm: maxGlowHeightMm }, { ...tall, heightMm: minLampHeightMm }]) {
      const a = run(target, {}, withLamp(lamp));
      expect(a.reasons.some((x) => x.code === 'glow-too-large'), JSON.stringify(lamp)).toBe(false);
      expect(a.status).toBe('ok');
    }
  });

  it('a glow too wide offers a width, not a height that would not help', () => {
    const r = reason(run(fixtureMask('bird', grid), {}, withLamp({ emitterLateralMm: 45 })), 'glow-too-large');
    expect(r.maxGlowHeightMm).toBeUndefined();
    expect(r.minLampHeightMm).toBeUndefined();
    expect(r.maxGlowWidthMm).toBeGreaterThan(5);
    expect(r.maxGlowWidthMm).toBeLessThan(45);
  });
});

describe('verdicts: a weak result', () => {
  /** Weak, blamed first on `code`, and better once that is put right. */
  function blamed<C extends SolveReason['code']>(a: Assembly, code: C, fix: (r: Extract<SolveReason, { code: C }>) => Assembly): void {
    expect(a.status).toBe('ok');
    expect(a.reasons[0]?.code).toBe(code);
    expect(reason(a, 'poor-match').severity).toBe('weak');
    const fixed = fix(reason(a, code));
    expect(fixed.reasons.map((r) => r.code)).not.toContain('poor-match');
    expect(fixed.metrics.iouBeyondCluster).toBeGreaterThan(a.metrics.iouBeyondCluster + 0.05);
  }
  const head = fixtureMask('head', grid);

  it('gaps too wide', () => {
    blamed(run(head, { gapMm: 25 }), 'gap-too-wide', (r) => {
      expect(r.maxGapMm).toBe(gapRange(400).max);
      return run(head, { gapMm: r.maxGapMm });
    });
  });

  it('a lamp too low for any block under it', () => {
    const small = defaultScene(1, 150);
    const target = fixtureMask('head', gridAtResolution(small.board, 0.5));
    const at = (heightMm: number): Assembly =>
      run(target, {}, { ...small, lamp: { ...small.lamp, heightMm, glassDiameterMm: 10, emitterAxialMm: 0, emitterLateralMm: 2 } });
    blamed(at(12), 'lamp-too-low', (r) => at(r.minHeightMm));
  });

  it('a lamp too high, also with a glass so large that the picture looks too small for it', () => {
    const at = (heightMm: number): Assembly => run(head, {}, withLamp({ heightMm, glassDiameterMm: 150 }));
    blamed(at(200), 'lamp-too-high', (r) => at(r.maxHeightMm));
  });

  it('a silhouette in parts, with light between them', () => {
    const discs = (list: readonly (readonly [number, number, number])[]): Mask => {
      const m = createMask(300, 300);
      for (const [cx, cy, r] of list) {
        for (let y = 0; y < 300; y++) for (let x = 0; x < 300; x++) if (Math.hypot(x - cx, y - cy) < r) m.data[y * 300 + x] = 1;
      }
      return m;
    };
    // The first is open right beside the lamp, the second only further out.
    for (const parts of [
      discs([[150, 190, 75], [60, 60, 55], [240, 60, 55]]),
      discs([[150, 150, 60], [45, 150, 42], [255, 150, 42], [150, 45, 42]]),
    ]) {
      blamed(run(head, { silhouette: parts }), 'silhouette-open', (r) => {
        expect(r.openShare).toBeGreaterThan(0.02);
        return run(head, { silhouette: silhouetteMask('heart', 180, 165) });
      });
    }
  });

  it('a picture that is only a line', () => {
    const s = defaultScene(1, 3000);
    const g = gridAtResolution(s.board, 3.75);
    const arc = (widthMm: number): Mask => {
      const m = createMask(g.width, g.height);
      for (let y = 0; y < g.height / 2; y++) {
        for (let x = 0; x < g.width; x++) {
          const r = Math.hypot(x - g.width / 2, y - g.height / 2) * 3.75;
          if (r < 1250 && r > 1250 - widthMm) m.data[y * g.width + x] = 1;
        }
      }
      return m;
    };
    blamed(run(arc(70), { metricsMmPerPx: 7.5 }, s), 'picture-too-thin', (r) => {
      expect(r.widthMm).toBeCloseTo(70, -1);
      return run(arc(r.minWidthMm), { metricsMmPerPx: 7.5 }, s);
    });
  });
});

describe('verdicts: the mosaic', () => {
  it('a silhouette too thin for the lamp says how much room is missing', () => {
    const bar = createMask(300, 24);
    for (let y = 4; y < 20; y++) for (let x = 5; x < 295; x++) bar.data[y * 300 + x] = 1;
    const a = run(fixtureMask('head', grid), { silhouette: bar });
    expect(a.status).not.toBe('ok');
    const r = reason(a, 'silhouette-too-thin');
    expect(r.neededMm).toBe(28.5);
    expect(r.depthMm).toBeLessThan(r.neededMm);
    expect(r.scaleNeeded).toBeCloseTo(r.neededMm / r.depthMm, 6);
    // Scaled up until the lamp fits, the bar is far longer than the board.
    // Only the part on the board used to be counted, so most went unsaid.
    const share = reason(a, 'silhouette-overhang').share;
    expect(share).toBeGreaterThan(0.6);
    expect(a.report.silhouetteOverhang).toBe(share);
    expect(a.metrics.iouBeyondCluster).toBeLessThan(1);
  });
});
