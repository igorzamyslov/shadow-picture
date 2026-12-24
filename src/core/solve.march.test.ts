import { beforeAll, describe, expect, it } from 'vitest';
import { pieceHeight } from './cone';
import { fixtureMask } from './fixtures';
import { rasterizeAssembly } from './heightfield';
import { gridAtResolution } from './raster';
import { defaultScene } from './scene';
import { analyticPointShadow, renderShadow } from './simulate';
import { defaultSolveOptions, solve } from './solve';
import { circle, pointScene, polygonMask } from './solve.testutil';
import { type Assembly, type Ring } from './types';

const scene400 = defaultScene(1, 400);
const grid400 = gridAtResolution(scene400.board, 0.5);

/** Parameter intervals of the ray `c + s·u` inside the ring (even–odd). */
function rayInterval(
  ring: Ring,
  cx: number,
  cy: number,
  ux: number,
  uy: number,
): [number, number][] {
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
    for (const [s0, s1] of rayInterval(piece.footprint, cx, cy, ux, uy))
      spans.push({ piece, s0, s1 });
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
    a = solve({
      ...defaultSolveOptions(scene, polygonMask(300, [circle(0, 0, R, 720)])),
      seed: 4,
      autoLamp: false,
    });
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
        const rc = Math.hypot(
          -200 + (ix + 0.5) * 0.5 - pr.center.x,
          200 - (iy + 0.5) * 0.5 - pr.center.y,
        );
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
