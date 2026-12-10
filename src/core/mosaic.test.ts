import { beforeAll, describe, expect, it } from 'vitest';
import { footprintSamples } from './cone';
import { fixtureMask, silhouetteMask } from './fixtures';
import { DEFAULT_MOSAIC_GAP_MM, type TileStyle, fitSilhouette, placeSilhouette, solveMosaic, tileBudget } from './mosaic';
import { buildProfile } from './profile';
import { type Mask, createMask, forEachPixelInRing, gridAtResolution, rasterizeRing } from './raster';
import { mulberry32 } from './random';
import { buildRuleViolations, gapViolations } from './rules';
import { SOCKET_KEEP_OUT_MM, defaultScene } from './scene';
import { analyticPointShadow } from './simulate';
import { defaultSolveOptions, solve } from './solve';
import { type Assembly, type Scene } from './types';

const scene = defaultScene(1, 400);
const grid = gridAtResolution(scene.board, 0.5);
const head = fixtureMask('head', grid);

function pointScene(s: Scene): Scene {
  return { ...s, lamp: { ...s.lamp, emitterLateralMm: 0, emitterAxialMm: 0 } };
}

function solveB(silhouette: Mask, style: TileStyle, seed = 1): Assembly {
  return solve({
    ...defaultSolveOptions(scene, head),
    silhouette,
    tileStyle: style,
    gapMm: DEFAULT_MOSAIC_GAP_MM,
    seed,
  });
}

/** B as the solver placed it, on the solver grid. */
function placedB(a: Assembly, silhouette: Mask): Mask {
  if (!a.placement) throw new Error('no placement');
  return placeSilhouette(grid, silhouette, a.placement);
}

/** Every geometric promise of spec §6 on one solved mosaic. */
function checkMosaic(a: Assembly, silhouette: Mask): void {
  expect(a.mode).toBe('mosaic');
  expect(a.pieces.every((p) => p.role === 'tile')).toBe(true);
  expect(a.pieces.length).toBeGreaterThanOrEqual(35);
  expect(a.pieces.length).toBeLessThanOrEqual(130);

  // No two tiles closer than the gap.
  expect(gapViolations(a.pieces, DEFAULT_MOSAIC_GAP_MM)).toEqual([]);

  // Every build rule, containment in the picture included (no overhang here).
  for (const p of a.pieces) expect(buildRuleViolations(a.scene, a.profile, p), `tile ${String(p.id)}`).toEqual([]);

  // Clear of the socket and the glass: every footprint point outside the
  // socket disc (the glass sphere itself is in the build rules above).
  for (const p of a.pieces) {
    for (const s of footprintSamples(p, 0.5)) {
      expect(Math.hypot(s.x - a.scene.lamp.x, s.y - a.scene.lamp.y)).toBeGreaterThanOrEqual(SOCKET_KEEP_OUT_MM - 1e-6);
    }
  }

  // Every tile inside B: ≥ 99 % of each footprint's pixels are B's.
  const b = placedB(a, silhouette);
  for (const p of a.pieces) {
    let n = 0;
    let inB = 0;
    forEachPixelInRing(grid, p.footprint, (i) => {
      n++;
      if (b.data[i] === 1) inB++;
      return true;
    });
    expect(inB / n, `tile ${String(p.id)} inside B`).toBeGreaterThanOrEqual(0.99);
  }

  // B covered except the gaps (and the socket disc).
  const cov = a.report.mosaicCoverage;
  expect(cov?.exceptGaps ?? 0).toBeGreaterThanOrEqual(0.93);
  expect(cov?.tiled ?? 0).toBeGreaterThanOrEqual(0.65);

  // Every dark direction has a cone-topped tile on its ray: under a point
  // source the shadow reaches the outline b on every first-run bin.
  const s = analyticPointShadow(pointScene(a.scene), a.profile, a.pieces);
  let dark = 0;
  for (let bin = 0; bin < a.profile.bins; bin++) {
    const run = a.profile.runs[bin]?.[0];
    if (!run) continue;
    dark++;
    expect(s.reach[bin * s.runStride] ?? 0, `bin ${String(bin)}`).toBeGreaterThanOrEqual(run.b - 1e-6);
    expect(s.reach[bin * s.runStride] ?? 0).toBeLessThanOrEqual(run.b + 1e-6);
  }
  expect(dark).toBe(a.profile.bins);
  expect(a.report.silhouetteOverhang ?? 1).toBeLessThan(0.002);
}

describe('mosaic: heart casting a head (photos 3–4)', () => {
  const heart = silhouetteMask('heart', 300, 270);
  let a: Assembly | undefined;
  beforeAll(() => {
    a = solveB(heart, 'shards');
  });

  it('shards: every §6 promise holds on a non-convex silhouette', () => {
    if (!a) throw new Error('not solved');
    checkMosaic(a, heart);
  });

  it('has low relief inside and cone-topped tiles drawing on the rim', () => {
    if (!a) throw new Error('not solved');
    const rim = a.pieces.filter((p) => p.plane === null);
    expect(rim.length).toBeGreaterThan(10);
    expect(rim.length).toBeLessThan(a.pieces.length);
  });

  it('quality: IoU beyond the cluster ≥ 0.9 with the default emitter', () => {
    const m = a?.metrics;
    if (!m) throw new Error('not solved');
    expect(m.iouBeyondCluster).toBeGreaterThanOrEqual(0.9);
    expect(m.tallestMm).toBeLessThanOrEqual(32 + 0.05);
  });
});

describe('mosaic: masonry disc with a trench (photos 5–6)', () => {
  const disc = silhouetteMask('trench-disc', 320, 320);
  it('masonry: every §6 promise holds, B in two pieces', () => {
    const a = solveB(disc, 'masonry');
    checkMosaic(a, disc);
    expect(a.metrics.iouBeyondCluster).toBeGreaterThanOrEqual(0.9);
  });
});

describe('mosaic: solver core', () => {
  const heart = silhouetteMask('heart', 240, 220);
  const fit = fitSilhouette(scene, grid, head, heart, { moveLamp: false });
  const s = { ...scene, lamp: { ...scene.lamp, ...fit.placement.lamp } };
  const profile = buildProfile(grid, head, s.lamp, { filterRadiusMm: 0 });
  const run = (seed: number, pieces = 0.5): ReturnType<typeof solveMosaic> =>
    solveMosaic(
      s,
      grid,
      head,
      profile,
      heart,
      { pieces, gapMm: DEFAULT_MOSAIC_GAP_MM, tileStyle: 'shards', placement: fit.placement },
      mulberry32(seed),
    );

  it('is deterministic per seed and differs across seeds', () => {
    const a = run(5);
    expect(run(5).pieces).toEqual(a.pieces);
    expect(run(6).pieces).not.toEqual(a.pieces);
  });

  it('the pieces dial moves the tile count', () => {
    expect(tileBudget(0)).toBeLessThan(tileBudget(1));
    const few = run(1, 0).pieces.length;
    const many = run(1, 1).pieces.length;
    expect(many).toBeGreaterThan(few);
  });

  it('reports the overhang when B cannot fit inside the picture', () => {
    // A long bar round a lamp in a small disc: clearing the glass forces it
    // far past the disc's edge.
    const bar = createMask(600, 60);
    bar.data.fill(1);
    const small = createMask(grid.width, grid.height);
    const ring = Array.from({ length: 120 }, (_, i) => ({
      x: 45 * Math.cos((i * 2 * Math.PI) / 120),
      y: 45 * Math.sin((i * 2 * Math.PI) / 120),
    }));
    rasterizeRing(grid, ring, small);
    const a = solve({
      ...defaultSolveOptions(scene, small),
      silhouette: bar,
      autoLamp: false,
      gapMm: DEFAULT_MOSAIC_GAP_MM,
      metricsMmPerPx: 2,
    });
    expect(a.report.silhouetteOverhang ?? 0).toBeGreaterThan(0.2);
    expect(a.report.notes.join(' ')).toContain('overhang');
    // Tiles off the picture stand at minimum height and break no other rule.
    for (const p of a.pieces) {
      expect(buildRuleViolations(a.scene, a.profile, p, { allowOverhang: true })).toEqual([]);
    }
  });
});
