import { beforeAll, describe, expect, it } from 'vitest';
import { footprintSamples } from './cone';
import { fixtureMask, silhouetteMask } from './fixtures';
import {
  DEFAULT_MOSAIC_GAP_MM,
  type TileStyle,
  fitSilhouette,
  placeSilhouette,
  solveMosaic,
  tileBudget,
} from './mosaic';
import { medianCrack, shortBins } from './mosaic.testutil';
import { area } from './polygon';
import { buildProfile, percentile } from './profile';
import {
  type Mask,
  createMask,
  forEachPixelInRing,
  gridAtResolution,
  rasterizeRing,
} from './raster';
import { mulberry32 } from './random';
import { buildRuleViolations, gapViolations } from './rules';
import { SOCKET_KEEP_OUT_MM, defaultScene } from './scene';
import { defaultSolveOptions, solve } from './solve';
import { type Assembly } from './types';

const scene = defaultScene(1, 400);
const grid = gridAtResolution(scene.board, 0.5);
const head = fixtureMask('head', grid);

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
  expect(a.pieces.length).toBeGreaterThanOrEqual(20);
  expect(a.pieces.length).toBeLessThanOrEqual(130);

  // No two tiles closer than the gap, and cracks at the gap.
  expect(gapViolations(a.pieces, DEFAULT_MOSAIC_GAP_MM)).toEqual([]);
  expect(medianCrack(a.pieces)).toBeLessThanOrEqual(DEFAULT_MOSAIC_GAP_MM + 0.1);

  // Tiles 15–50 mm (photo 3), not 13 mm crazy paving.
  const sizes = a.pieces.map((p) => Math.sqrt(area(p.footprint)));
  expect(percentile(sizes, 50)).toBeGreaterThanOrEqual(15);

  // Every build rule, containment in the picture included (no overhang here).
  for (const p of a.pieces)
    expect(buildRuleViolations(a.scene, a.profile, p), `tile ${String(p.id)}`).toEqual([]);

  // Clear of the socket and the glass: every footprint point outside the
  // socket disc (the glass sphere itself is in the build rules above).
  for (const p of a.pieces) {
    for (const s of footprintSamples(p, 0.5)) {
      expect(Math.hypot(s.x - a.scene.lamp.x, s.y - a.scene.lamp.y)).toBeGreaterThanOrEqual(
        SOCKET_KEEP_OUT_MM - 1e-6,
      );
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

  // B covered except the gaps (and the socket disc), and mostly tiled.
  const cov = a.report.mosaicCoverage;
  expect(cov?.exceptGaps ?? 0).toBeGreaterThanOrEqual(0.97);
  expect(cov?.tiled ?? 0).toBeGreaterThanOrEqual(0.85);

  // Every dark direction has a cone-topped tile reaching the outline under a
  // point source, except bins the report owns up to as infeasible.
  let dark = 0;
  for (let bin = 0; bin < a.profile.bins; bin++) if (a.profile.runs[bin]?.[0]) dark++;
  expect(dark).toBe(a.profile.bins);
  expect(shortBins(a.scene, a.profile, a.pieces)).toBeLessThanOrEqual(a.report.infeasibleBins);
  expect(a.report.infeasibleBins).toBeLessThanOrEqual(5);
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
    // Coursed bricks run out to the edge and are cut by it (photo 5), not a
    // ring of radial wedges: most of the cut length lies along the courses
    // or across them.
    let along = 0;
    let total = 0;
    for (const p of a.pieces) {
      const ring = p.footprint;
      ring.forEach((u, i) => {
        const v = ring[(i + 1) % ring.length] ?? u;
        const len = Math.hypot(v.x - u.x, v.y - u.y);
        if (len < 4) return;
        const ang = Math.abs(Math.atan2(v.y - u.y, v.x - u.x)) % (Math.PI / 2);
        total += len;
        if (Math.min(ang, Math.PI / 2 - ang) < (8 * Math.PI) / 180) along += len;
      });
    }
    expect(along / total).toBeGreaterThan(0.6);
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

  // The dial and fuzz tests run on a 1 mm raster to keep the suite fast; the
  // promises do not depend on it.
  const g1 = gridAtResolution(scene.board, 1);
  const head1 = fixtureMask('head', g1);
  const setup = (sil: Mask) => {
    const f = fitSilhouette(scene, g1, head1, sil, { moveLamp: false });
    const sc = { ...scene, lamp: { ...scene.lamp, ...f.placement.lamp } };
    return { f, sc, prof: buildProfile(g1, head1, sc.lamp, { filterRadiusMm: 0 }) };
  };
  const disc = silhouetteMask('trench-disc', 240, 240);

  it('the pieces dial moves the tile count, strictly, in both styles', () => {
    expect(tileBudget(0)).toBeLessThan(tileBudget(1));
    for (const [sil, tileStyle] of [
      [heart, 'shards'],
      [disc, 'masonry'],
    ] as const) {
      const { f, sc, prof } = setup(sil);
      const n = [0, 0.5, 1].map(
        (pieces) =>
          solveMosaic(
            sc,
            g1,
            head1,
            prof,
            sil,
            { pieces, gapMm: DEFAULT_MOSAIC_GAP_MM, tileStyle, placement: f.placement },
            mulberry32(1),
          ).pieces.length,
      );
      expect(n[1], `${tileStyle} ${n.join('/')}`).toBeGreaterThan(n[0] ?? 0);
      expect(n[2], `${tileStyle} ${n.join('/')}`).toBeGreaterThan(n[1] ?? 0);
    }
  });

  it('degenerate silhouettes give a sane result or a clear message', () => {
    const quick = {
      ...defaultSolveOptions(scene, head),
      gapMm: DEFAULT_MOSAIC_GAP_MM,
      metricsMmPerPx: 2,
    };
    // A 300 × 3 strip: far too thin to hold the lamp, so it is enlarged and
    // the overhang reported — but it is tiled.
    const strip = createMask(300, 3);
    strip.data.fill(1);
    const a = solve({ ...quick, silhouette: strip });
    expect(a.pieces.length).toBeGreaterThan(0);
    expect(a.report.notes.join(' ')).toContain('overhang');
    // All dark: a square B, tiled like any other.
    const square = createMask(100, 100);
    square.data.fill(1);
    const b = solve({ ...quick, silhouette: square });
    expect(b.pieces.length).toBeGreaterThanOrEqual(20);
    expect(b.report.mosaicCoverage?.tiled ?? 0).toBeGreaterThanOrEqual(0.85);
    // Nothing dark at all: said plainly.
    expect(() => solve({ ...quick, silhouette: createMask(50, 50) })).toThrow(
      /silhouette is empty/,
    );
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
