/** Checks on a block's mesh, shared by the tests on made-up pieces and on solved ones. */
import { expect } from 'vitest';
import { pieceMaxHeight, pieceTopHeight } from './cone';
import { meshBounds, meshOpenEdges, meshVolume, pieceMesh, triangleCount } from './mesh';
import { glassClearHeight, keepOutRadius } from './scene';
import { type Piece, type PolarProfile, type Scene } from './types';

/** Checks one piece's mesh; returns the summed vertex lowering and the top vertex count. */
export function checkPieceMesh(
  sc: Scene,
  pr: PolarProfile,
  piece: Piece,
  pitch?: number,
): { lowered: number; top: number } {
  const mesh = pieceMesh(sc, pr, piece, pitch === undefined ? {} : { pitchMm: pitch });
  expect(meshOpenEdges(mesh), `piece ${String(piece.id)}`).toBe(0);
  expect(meshVolume(mesh)).toBeGreaterThan(0);
  const b = meshBounds(mesh);
  expect(b.min.z).toBe(0);
  // pieceMaxHeight is exact; the slack is the mesher snapping footprint
  // corners to 2⁻¹⁰ mm, times the top's slope, plus float32 rounding.
  expect(b.max.z).toBeLessThanOrEqual(pieceMaxHeight(sc, pr, piece) + 2e-3);
  // Every top vertex is at most the analytic height at its own (x, y). Only
  // corners beside a step of the cone or under the glass are lowered, so
  // their facets stay under the true top; on average that costs little.
  const p = mesh.positions;
  let top = 0;
  let lowered = 0;
  let over = 0;
  for (let i = 0; i < p.length; i += 3) {
    const z = p[i + 2] ?? 0;
    if (z === 0) continue;
    const h = pieceTopHeight(sc, pr, piece, p[i] ?? 0, p[i + 1] ?? 0);
    over = Math.max(over, z - h);
    top++;
    lowered += h - z;
  }
  expect(over).toBeLessThanOrEqual(1e-3);
  return { lowered, top };
}

/**
 * Worst excess of any top facet's centroid or edge midpoint over the analytic
 * top, and its least clearance from the glass keep-out sphere.
 */
export function facetChecks(
  sc: Scene,
  pr: PolarProfile,
  piece: Piece,
): { above: number; glass: number } {
  const p = pieceMesh(sc, pr, piece).positions;
  const lz = sc.lamp.heightMm;
  const rg = keepOutRadius(sc);
  let above = -Infinity;
  let glass = Infinity;
  const probes = [
    [1 / 3, 1 / 3, 1 / 3],
    [0.5, 0.5, 0],
    [0, 0.5, 0.5],
    [0.5, 0, 0.5],
  ] as const;
  for (let t = 0; t < p.length; t += 9) {
    const [ax = 0, ay = 0, az = 0, bx = 0, by = 0, bz = 0, cx = 0, cy = 0, cz = 0] = Array.from(
      p.subarray(t, t + 9),
    );
    if (az === 0 || bz === 0 || cz === 0) continue;
    for (const [wa, wb, wc] of probes) {
      const x = wa * ax + wb * bx + wc * cx;
      const y = wa * ay + wb * by + wc * cy;
      const z = wa * az + wb * bz + wc * cz;
      above = Math.max(above, z - pieceTopHeight(sc, pr, piece, x, y));
      glass = Math.min(glass, Math.hypot(Math.hypot(x - sc.lamp.x, y - sc.lamp.y), lz - z) - rg);
    }
  }
  return { above, glass };
}

/**
 * How far the mesh sits below the analytic top: the largest `top − z` over top
 * vertices. Skipped: those within `skipMm` of arc of a bin-boundary ray (the
 * exact cliff line, where the top is ambiguous) and those under the glass
 * keep-out, where a facet over the convex sphere is lowered whatever the cone
 * does.
 */
export function loweringAwayFromCliffs(
  sc: Scene,
  pr: PolarProfile,
  piece: Piece,
  skipMm = 0.01,
): { max: number; triangles: number } {
  const mesh = pieceMesh(sc, pr, piece);
  const p = mesh.positions;
  const binW = (2 * Math.PI) / pr.bins;
  let max = 0;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i] ?? 0;
    const y = p[i + 1] ?? 0;
    const z = p[i + 2] ?? 0;
    if (z === 0) continue;
    const dx = x - pr.center.x;
    const dy = y - pr.center.y;
    const f = Math.atan2(dy, dx) / binW;
    if (Math.abs(f - Math.round(f)) * binW * Math.hypot(dx, dy) < skipMm) continue;
    const top = pieceTopHeight(sc, pr, piece, x, y);
    if (glassClearHeight(sc, Math.hypot(x - sc.lamp.x, y - sc.lamp.y)) <= top + 1e-6) continue;
    max = Math.max(max, top - z);
  }
  return { max, triangles: triangleCount(mesh) };
}
