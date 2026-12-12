import { describe, expect, it } from 'vitest';
import { coneHeight } from './cone';
import { type FixtureName, fixtureMask } from './fixtures';
import { area, centroid } from './polygon';
import { binOfDirection, percentile, runAt } from './profile';
import { forEachPixelInRing, gridAtResolution, pixelToWorld } from './raster';
import { buildRuleViolations, gapViolations } from './rules';
import { SOCKET_KEEP_OUT_MM, defaultScene } from './scene';
import { defaultSolveOptions, solve } from './solve';
import { type Assembly, type Piece } from './types';

const scene = defaultScene(1, 400);
const grid = gridAtResolution(scene.board, 0.5);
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
      expect(zoneCoverage(a, 0.55), name).toBeGreaterThanOrEqual(0.55);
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
      expect(m.iouBeyondCluster, name).toBeGreaterThanOrEqual(0.95);
      expect(m.outlineErrorP95Mm, name).toBeLessThanOrEqual(4);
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

  it('counts slim lamp-pointing chips in the notes when it needs them', () => {
    for (const name of ['blob', 'head', 'bird'] as const) {
      const notes = scatter(name).report.notes.filter((n) => n.includes('slim chips'));
      expect(notes.length, name).toBeLessThanOrEqual(1);
      // When present the note carries a count.
      for (const n of notes) expect(n).toMatch(/^\d+ slim chips/);
    }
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
