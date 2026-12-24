import { describe, expect, it } from 'vitest';
import { makeChip } from './chips';
import { Cluster } from './cluster';
import { coneHeight, pieceMaxHeight } from './cone';
import { type FixtureName, fixtureMask, fixtureRings } from './fixtures';
import { area, centroid, minWidth } from './polygon';
import { binOfDirection, buildProfile, percentile, runAt } from './profile';
import {
  createMask,
  forEachPixelInRing,
  gridAtResolution,
  pixelToWorld,
  rasterizeRing,
} from './raster';
import { mulberry32, uniform } from './random';
import { MAX_HEIGHT_TO_WIDTH, buildRuleViolations, gapViolations } from './rules';
import { pieceBudget } from './scatter';
import { SOCKET_KEEP_OUT_MM, defaultScene, maxSolidHeight } from './scene';
import { defaultSolveOptions, solve } from './solve';
import { type Assembly, type Piece } from './types';

const scene = defaultScene(1, 400);
// 1 mm, twice the solver's usual pitch: the promises do not depend on it, and
// this file solves some twenty pictures.
const grid = gridAtResolution(scene.board, 1);
const masks = new Map((['blob', 'head', 'bird'] as const).map((n) => [n, fixtureMask(n, grid)]));

const cache = new Map<string, Assembly>();
/** Scatter solves are shared between tests: each costs most of a second. */
function scatter(name: FixtureName, pieces = 0.5, clusterSize = 0.55, seed = 1): Assembly {
  const key = `${name} ${String(pieces)} ${String(clusterSize)} ${String(seed)}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const target = masks.get(name as 'blob' | 'head' | 'bird') ?? fixtureMask(name, grid);
  const a = solve({
    ...defaultSolveOptions(scene, target),
    solverMmPerPx: 1,
    pieces,
    clusterSize,
    seed,
    metricsMmPerPx: 2,
  });
  cache.set(key, a);
  return a;
}

/**
 * Share of the cluster zone — r ∈ [socket keep-out, ρ·b₁] on every ray — under
 * a footprint. Photo 1's clutter covers most of it.
 */
function zoneCoverage(a: Assembly, rho: number): number {
  const cov = new Uint8Array(grid.width * grid.height);
  for (const p of a.pieces) {
    forEachPixelInRing(grid, p.footprint, (i) => {
      cov[i] = 1;
      return true;
    });
  }
  const { x: lx, y: ly } = a.profile.center;
  let zone = 0;
  let covered = 0;
  for (let py = 0; py < grid.height; py++) {
    for (let px = 0; px < grid.width; px++) {
      const { x, y } = pixelToWorld(grid, px, py);
      const r = Math.hypot(x - lx, y - ly);
      const b = a.profile.runs[binOfDirection(a.profile.bins, x - lx, y - ly)]?.[0]?.b;
      if (r < SOCKET_KEEP_OUT_MM || b === undefined || r > rho * b) continue;
      zone++;
      if (cov[py * grid.width + px] === 1) covered++;
    }
  }
  return zone > 0 ? covered / zone : 0;
}

/**
 * Every point of the footprint boundary, sampled every 0.05 mm, lies in a
 * dark run whose cone stands at least as high as the piece's minimum: no
 * corner or edge crosses a bin boundary into lit board or a lower cone.
 */
function containmentErrors(a: Assembly, p: Piece): number {
  let bad = 0;
  const ring = p.footprint;
  ring.forEach((u, i) => {
    const v = ring[(i + 1) % ring.length] ?? u;
    const n = Math.max(1, Math.ceil(Math.hypot(v.x - u.x, v.y - u.y) / 0.05));
    for (let k = 0; k <= n; k++) {
      const x = u.x + ((v.x - u.x) * k) / n;
      const y = u.y + ((v.y - u.y) * k) / n;
      if (!runAt(a.profile, x, y) || coneHeight(a.scene, a.profile, x, y) < p.minHeightMm - 1e-6)
        bad++;
    }
  });
  return bad;
}

describe('scatter: photo 1 clutter', () => {
  it('the pieces dial strictly increases the count on blob, head and bird', () => {
    for (const name of ['blob', 'head', 'bird'] as const) {
      const n = [0, 0.5, 1].map((d) => scatter(name, d).pieces.length);
      expect(n[1], `${name} ${n.join('/')}`).toBeGreaterThan(n[0] ?? 0);
      expect(n[2], `${name} ${n.join('/')}`).toBeGreaterThan(n[1] ?? 0);
    }
  });

  it('is a dense pile of chunky chips at the default dial', () => {
    for (const name of ['blob', 'head', 'bird'] as const) {
      const a = scatter(name);
      expect(a.pieces.length, name).toBeGreaterThanOrEqual(35);
      expect(a.pieces.length, name).toBeLessThanOrEqual(60);
      // The mean of three seeds: single seeds spread 0.50–0.62 either side of
      // a mean of 0.55–0.60, so one of them says little.
      const dense = [1, 2, 3].map((seed) => zoneCoverage(scatter(name, 0.5, 0.55, seed), 0.55));
      expect(
        dense.reduce((t, v) => t + v, 0) / 3,
        `${name} ${dense.map((v) => v.toFixed(3)).join(' ')}`,
      ).toBeGreaterThanOrEqual(0.55);
      // Chunky: the median chip is ≥ 13 mm across, not gravel.
      expect(
        percentile(
          a.pieces.map((p) => Math.sqrt(area(p.footprint))),
          50,
        ),
        name,
      ).toBeGreaterThanOrEqual(13);
      // Inner chips are low planes, never above the cone.
      for (const p of a.pieces)
        expect(buildRuleViolations(a.scene, a.profile, p), `${name} ${String(p.id)}`).toEqual([]);
      expect(gapViolations(a.pieces, 1)).toEqual([]);
    }
  });

  it('keeps every footprint point inside a run, exactly, over several seeds', () => {
    for (const name of ['head', 'bird'] as const) {
      for (const seed of [1, 2, 3]) {
        const a = scatter(name, 0.5, 0.55, seed);
        for (const p of a.pieces)
          expect(
            containmentErrors(a, p),
            `${name} seed ${String(seed)} piece ${String(p.id)}`,
          ).toBe(0);
      }
    }
  });

  it('casts the picture: quality holds beyond the cluster', () => {
    for (const name of ['blob', 'head'] as const) {
      const m = scatter(name).metrics;
      expect(m.iouBeyondCluster, name).toBeGreaterThanOrEqual(0.96);
      expect(m.outlineErrorP95Mm, name).toBeLessThanOrEqual(2);
    }
  });

  it('darkens the bird’s detached wing with chips of their own', () => {
    const a = scatter('bird');
    const later = a.metrics.runCoverage.filter((r) => r.run > 1);
    expect(later.length).toBeGreaterThan(0);
    for (const r of later)
      expect(r.darkFraction, `run ${String(r.run)}`).toBeGreaterThanOrEqual(0.8);
    expect(a.pieces.some((p) => p.role === 'stray')).toBe(true);
  });

  it('says how many slim lamp-pointing chips it needed, and nothing when it needed none', () => {
    // Five square notches, two fifths of the radius deep: in one of them only
    // a slim chip reaches the step.
    const notched = Array.from({ length: 720 }, (_, i) => {
      const t = (i * Math.PI) / 360;
      const r = 80 * (1 + 0.2 * Math.sign(Math.sin(5 * t)));
      return { x: r * Math.cos(t), y: r * Math.sin(t) };
    });
    const target = createMask(grid.width, grid.height);
    rasterizeRing(grid, notched, target);
    const a = solve({ ...defaultSolveOptions(scene, target), solverMmPerPx: 1, metricsMmPerPx: 4 });
    const slim = (x: Assembly): string[] => x.report.notes.filter((n) => n.includes('slim chips'));
    expect(slim(a)).toEqual([expect.stringMatching(/^[1-9]\d* slim chips/)]);
    expect(slim(scatter('head'))).toEqual([]);
  });

  it('stays sane across the cluster-size dial', () => {
    for (const rho of [0.45, 0.7]) {
      for (const name of ['head', 'bird'] as const) {
        const a = scatter(name, 0.5, rho);
        expect(a.pieces.length, `${name} ρ ${String(rho)}`).toBeGreaterThanOrEqual(25);
        expect(a.metrics.iouBeyondCluster, `${name} ρ ${String(rho)}`).toBeGreaterThanOrEqual(0.9);
        expect(gapViolations(a.pieces, 1)).toEqual([]);
        for (const p of a.pieces) expect(buildRuleViolations(a.scene, a.profile, p)).toEqual([]);
      }
    }
  });

  it('varies the rim: sizes and depths spread, not a ring of like plates', () => {
    const cv = (xs: number[]): number => {
      const m = xs.reduce((s, x) => s + x, 0) / xs.length;
      return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / xs.length) / m;
    };
    for (const name of ['blob', 'head', 'bird'] as const) {
      const a = scatter(name);
      const rim = a.pieces.filter((p) => p.role === 'rim');
      expect(rim.length, name).toBeGreaterThanOrEqual(10);
      expect(cv(rim.map((p) => area(p.footprint))), `${name} area`).toBeGreaterThanOrEqual(0.45);
      // Centroid radius as a share of ρ·b on its own ray.
      const depth = rim.map((p) => {
        const c = centroid(p.footprint);
        const dx = c.x - a.profile.center.x;
        const dy = c.y - a.profile.center.y;
        const b = a.profile.runs[binOfDirection(a.profile.bins, dx, dy)]?.[0]?.b ?? 1;
        return Math.hypot(dx, dy) / (a.clusterSize * b);
      });
      expect(cv(depth), `${name} depth`).toBeGreaterThanOrEqual(0.12);
    }
  });
});

describe('scatter: build rules at the edge', () => {
  const disc = fixtureMask('disc', grid);
  const profile = buildProfile(grid, disc, scene.lamp);
  const solver = (): Cluster =>
    new Cluster(
      scene,
      grid,
      disc,
      profile,
      { clusterSize: 0.55, pieces: 0.5, gapMm: 1 },
      mulberry32(1),
    );

  it('never accepts a chip whose exact peak is over the limit, on the cone–glass ridge either', () => {
    // Slim chips right by the lamp: their peak is where the falling cone
    // meets the rising glass clearance, which samples miss by up to 0.1 mm.
    const s = solver();
    const rng = mulberry32(3);
    let accepted = 0;
    let nearLimit = 0;
    for (let i = 0; i < 6000; i++) {
      const t = uniform(rng, 0, 2 * Math.PI);
      const r = uniform(rng, 24, 40);
      const width = uniform(rng, 8.5, 11);
      const ring = makeChip(
        rng,
        { x: r * Math.cos(t), y: r * Math.sin(t) },
        uniform(rng, 0, Math.PI),
        20,
        width,
      );
      const c = s.evaluate(ring, 'rim', null, 0);
      if (!c) continue;
      accepted++;
      const limit = Math.min(maxSolidHeight(scene), MAX_HEIGHT_TO_WIDTH * minWidth(ring));
      const peak = pieceMaxHeight(scene, profile, {
        id: 0,
        footprint: ring,
        role: 'rim',
        plane: null,
        minHeightMm: 1.5,
      });
      if (peak > limit - 0.3) nearLimit++;
      expect(peak, `chip ${String(i)}`).toBeLessThanOrEqual(limit + 1e-6);
    }
    expect(accepted).toBeGreaterThan(200);
    expect(nearLimit).toBeGreaterThan(5);
  });

  it('leaves out, and counts, a piece that breaks a rule however it got there', () => {
    const s = solver();
    const good = [
      { x: 60, y: -10 },
      { x: 75, y: -10 },
      { x: 75, y: 10 },
      { x: 60, y: 10 },
    ];
    const fin = good.map((p) => ({ x: -p.x, y: -p.y * 0.2 }));
    const c = s.evaluate(good, 'rim', null, 0);
    if (!c) throw new Error('the good chip was refused');
    s.place({ ...c, ring: fin });
    s.place(c);
    expect(s.dropRuleBreakers()).toBe(1);
    expect(s.placed.map((p) => p.piece.id)).toEqual([0]);
    expect(s.placed[0]?.piece.footprint).toEqual(good);
    expect(s.dropRuleBreakers()).toBe(0);
  });
});

describe('scatter: the piece budget', () => {
  it('holds on a picture of many separate parts, and says what was given up', () => {
    // 25 mm squares: this asked for 231 pieces against a budget of 60.
    const board = createMask(grid.width, grid.height);
    for (let y = 0; y < grid.height; y++) {
      for (let x = 0; x < grid.width; x++)
        if ((Math.floor(x / 25) + Math.floor(y / 25)) % 2 === 0) board.data[y * grid.width + x] = 1;
    }
    // Room for the lamp in the middle.
    rasterizeRing(
      grid,
      fixtureRings('disc', grid)[0]?.map((p) => ({ x: p.x / 3, y: p.y / 3 })) ?? [],
      board,
    );
    for (const pieces of [0, 1]) {
      const a = solve({
        ...defaultSolveOptions(scene, board),
        solverMmPerPx: 1,
        pieces,
        autoLamp: false,
        metricsMmPerPx: 2,
      });
      // The outline's own chips may exceed a very low dial (without them there
      // is no picture); the separate parts may not add to that.
      const rim = a.pieces.filter((p) => p.role !== 'stray').length;
      expect(a.pieces.length, `dial ${String(pieces)}`).toBeLessThanOrEqual(
        Math.max(pieceBudget(pieces), rim),
      );
      const given = a.reasons.find((r) => r.code === 'parts-over-budget');
      expect(given?.code === 'parts-over-budget' ? given.droppedPieces : 0).toBeGreaterThan(5);
      expect(gapViolations(a.pieces, 1)).toEqual([]);
    }
  });
});
