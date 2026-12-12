import { beforeAll, describe, expect, it } from 'vitest';
import { pieceHeight, pieceMaxHeight, pieceTopHeight } from './cone';
import { fixtureMask } from './fixtures';
import {
  MeshBuilder,
  PREVIEW_PITCH_MM,
  heightfieldPrism,
  meshBounds,
  meshOpenEdges,
  meshVolume,
  mergeMeshes,
  pieceMesh,
  pieceMeshForPrint,
  prismMesh,
  translateMesh,
  triangleCount,
  triangulate,
} from './mesh';
import { area, centroid } from './polygon';
import { gridAtResolution } from './raster';
import { defaultScene, glassClearHeight, keepOutRadius } from './scene';
import { defaultSolveOptions, solve } from './solve';
import {
  type Assembly,
  type Piece,
  type PolarProfile,
  type Ring,
  type Scene,
  type Vec2,
} from './types';

const square: Ring = [
  { x: -10, y: -10 },
  { x: 10, y: -10 },
  { x: 10, y: 10 },
  { x: -10, y: 10 },
];

function circle(radius: number, segments: number, cx = 0, cy = 0): Ring {
  const out: Vec2[] = [];
  for (let i = 0; i < segments; i++) {
    const t = (2 * Math.PI * i) / segments;
    out.push({ x: cx + radius * Math.cos(t), y: cy + radius * Math.sin(t) });
  }
  return out;
}

/** An L whose re-entrant corner sits exactly on a 1 mm grid line. */
const lShape: Ring = [
  { x: 40, y: 10 },
  { x: 70, y: 10 },
  { x: 70, y: 20 },
  { x: 52, y: 20 },
  { x: 52, y: 42 },
  { x: 40, y: 42 },
];

/** A comb: several local maxima and minima in y, horizontal edges, slanted teeth. */
const comb: Ring = [
  { x: 0, y: 0 },
  { x: 30, y: 0 },
  { x: 30, y: 12.3 },
  { x: 26, y: 18 },
  { x: 22, y: 6 },
  { x: 17, y: 15.55 },
  { x: 12, y: 6 },
  { x: 7, y: 21 },
  { x: 3.3, y: 6 },
  { x: 0, y: 6 },
];

/** Every top triangle centroid: how far the facet sits from the analytic top. */
function topDeviations(
  mesh: { positions: Float32Array },
  h: (x: number, y: number) => number,
): number[] {
  const out: number[] = [];
  const p = mesh.positions;
  for (let t = 0; t < p.length; t += 9) {
    const v = Array.from(p.subarray(t, t + 9));
    const [ax = 0, ay = 0, az = 0, bx = 0, by = 0, bz = 0, cx = 0, cy = 0, cz = 0] = v;
    // Only top facets: no base vertex, and facing up (walls are vertical).
    if (az === 0 || bz === 0 || cz === 0) continue;
    const nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (nz <= 1e-9) continue;
    // A cliff is meshed as a ramp a few µm wide: steeper than ~80° it is a
    // wall, whose half-way centroid says nothing about the top.
    const nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    if (nz < 0.17 * Math.hypot(nx, ny, nz)) continue;
    out.push(Math.abs((az + bz + cz) / 3 - h((ax + bx + cx) / 3, (ay + by + cy) / 3)));
  }
  return out;
}

describe('the closed-surface checks themselves', () => {
  it('report open edges when a face is missing, so the checks below can fail', () => {
    const solid = prismMesh(square, 3);
    expect(meshOpenEdges(solid)).toBe(0);
    // Drop one triangle: its three edges lose a partner.
    const holed = { positions: solid.positions.slice(0, solid.positions.length - 9) };
    expect(meshOpenEdges(holed)).toBe(3);
  });

  it('report negative volume when the winding is inverted', () => {
    const solid = prismMesh(square, 3);
    const flipped = new Float32Array(solid.positions);
    for (let t = 0; t < flipped.length; t += 9) {
      for (let c = 0; c < 3; c++) {
        const b = flipped[t + 3 + c] ?? 0;
        flipped[t + 3 + c] = flipped[t + 6 + c] ?? 0;
        flipped[t + 6 + c] = b;
      }
    }
    expect(meshVolume(solid)).toBeCloseTo(1200, 3);
    expect(meshVolume({ positions: flipped })).toBeCloseTo(-1200, 3);
  });
});

describe('MeshBuilder', () => {
  it('computes an outward normal for a counter-clockwise triangle', () => {
    const builder = new MeshBuilder();
    builder.addTriangle({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 });
    const mesh = builder.build();
    expect(triangleCount(mesh)).toBe(1);
    expect(mesh.normals[2]).toBeCloseTo(1, 9);
  });

  it('survives a degenerate triangle without emitting NaN', () => {
    const builder = new MeshBuilder();
    builder.addTriangle({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });
    for (const n of builder.build().normals) expect(Number.isFinite(n)).toBe(true);
  });
});

describe('triangulate', () => {
  it('covers a convex and a concave ring exactly', () => {
    const arrow: Ring = [
      { x: 0, y: 0 },
      { x: 20, y: 0 },
      { x: 20, y: 20 },
      { x: 10, y: 6 },
      { x: 0, y: 20 },
    ];
    for (const ring of [circle(20, 24), arrow]) {
      let total = 0;
      for (const [ia, ib, ic] of triangulate(ring)) {
        const a = ring[ia];
        const b = ring[ib];
        const c = ring[ic];
        if (!a || !b || !c) continue;
        total += Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / 2;
      }
      expect(total).toBeCloseTo(area(ring), 6);
    }
  });

  it('returns nothing for a degenerate ring', () => {
    expect(
      triangulate([
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ]),
    ).toEqual([]);
  });
});

describe('heightfieldPrism', () => {
  const slope = (x: number, y: number): number => 5 + 0.2 * x - 0.1 * y;

  it.each([
    ['square', square],
    ['circle', circle(13, 37, 3.3, -7.1)],
    ['L shape', lShape],
    ['comb', comb],
  ] as const)('is closed, outward-facing and exact on a linear top: %s', (_, ring) => {
    for (const pitch of [0.7, 1, 2.5]) {
      const ramp = (x: number, y: number): number => slope(x, y) + 20;
      const mesh = heightfieldPrism(ring, ramp, { pitchMm: pitch });
      expect(meshOpenEdges(mesh)).toBe(0);
      // A linear top is reproduced exactly by linear facets: volume = area × mean height.
      const c = centroid(ring);
      expect(meshVolume(mesh)).toBeCloseTo(area(ring) * ramp(c.x, c.y), 0);
      const b = meshBounds(mesh);
      expect(b.min.z).toBe(0);
    }
  });

  it('accepts either winding and a repeated closing vertex', () => {
    const cw = [...lShape].reverse();
    const closed = [...lShape, lShape[0] ?? { x: 0, y: 0 }];
    for (const ring of [cw, closed]) {
      const mesh = heightfieldPrism(ring, () => 4);
      expect(meshOpenEdges(mesh)).toBe(0);
      expect(meshVolume(mesh)).toBeCloseTo(area(lShape) * 4, 2);
    }
  });

  it('samples the top on the requested pitch', () => {
    const fine = triangleCount(heightfieldPrism(square, () => 3, { pitchMm: 1 }));
    const coarse = triangleCount(heightfieldPrism(square, () => 3, { pitchMm: 4 }));
    expect(fine).toBeGreaterThan(coarse * 8);
  });

  it('stays closed when a slab narrows to a point beside a collinear row (V groove)', () => {
    // A printed footprint with its orientation groove: the slab above the
    // groove's corner is a triangle whose base row carries a grid point.
    const grooved: Ring = [
      { x: 18.268675882467875, y: -98.80867601356911 },
      { x: 17.608704812344698, y: -98.05738500031228 },
      { x: 15.285366427217742, y: -107.81381967720304 },
      { x: 22.625055967277195, y: -116.16909923591554 },
      { x: 28.901467405957874, y: -110.91272281056047 },
      { x: 19.324629594664955, y: -100.01074163478003 },
      { x: 18.195619927960955, y: -99.93768568027312 },
    ];
    for (const pitchMm of [0.5, 1, 3])
      expect(meshOpenEdges(heightfieldPrism(grooved, () => 5, { pitchMm }))).toBe(0);
  });

  it('is empty for a degenerate ring', () => {
    expect(
      triangleCount(
        heightfieldPrism(
          [
            { x: 0, y: 0 },
            { x: 1, y: 0 },
          ],
          () => 1,
        ),
      ),
    ).toBe(0);
  });
});

/**
 * A synthetic outline with a smooth wobble and one hard cliff in b, so the
 * cone top is curved and stepped like a real one.
 */
function syntheticProfile(): PolarProfile {
  const bins = 720;
  const runs = Array.from({ length: bins }, (_, i) => {
    const t = ((i + 0.5) * 2 * Math.PI) / bins;
    const b = 110 + 12 * Math.sin(3 * t) + (i >= 40 && i < 80 ? 25 : 0);
    return [{ a: 0, b }];
  });
  return { bins, center: { x: 0, y: 0 }, runs };
}

const scene: Scene = defaultScene(1, 300);
const profile = syntheticProfile();

function chip(
  cx: number,
  cy: number,
  rot: number,
  w: number,
  h: number,
  id: number,
  plane: Piece['plane'] = null,
): Piece {
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  const corners: [number, number][] = [
    [-w / 2, -h / 2],
    [w / 2, -h / 2],
    [w / 2 - 2, h / 2],
    [-w / 2 + 1, h / 2],
    [-w / 2 - 1.5, 0],
  ];
  return {
    id,
    footprint: corners.map(([x, y]) => ({ x: cx + c * x - s * y, y: cy + s * x + c * y })),
    role: plane ? 'inner' : 'rim',
    plane,
    minHeightMm: 1.5,
  };
}

const lPiece: Piece = {
  id: 99,
  footprint: lShape.map((p) => ({ x: p.x, y: p.y - 5 })),
  role: 'tile',
  plane: { z0: 14, gx: -0.05, gy: 0.08 },
  minHeightMm: 1.5,
};

const pieces: Piece[] = [
  chip(60, 10, 0.3, 24, 11, 1),
  chip(15, 58, 1.2, 20, 12, 2),
  chip(-45, -40, 2.4, 30, 14, 3),
  chip(-30, 20, 0.7, 18, 10, 4, { z0: 9, gx: 0.05, gy: -0.03 }),
  // Straddles the 3 mm cliff at θ = 20°.
  chip(55, 21, 1.0, 20, 10, 5),
  lPiece,
];

/** Midpoint-rule integral of the analytic height over the footprint's box. */
function integratedVolume(piece: Piece, step = 0.1): number {
  const xs = piece.footprint.map((p) => p.x);
  const ys = piece.footprint.map((p) => p.y);
  let v = 0;
  for (let y = Math.min(...ys) + step / 2; y < Math.max(...ys); y += step) {
    for (let x = Math.min(...xs) + step / 2; x < Math.max(...xs); x += step) {
      v += pieceHeight(scene, profile, piece, x, y);
    }
  }
  return v * step * step;
}

/** Checks one piece's mesh; returns the summed vertex lowering and the top vertex count. */
function checkPieceMesh(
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
  for (let i = 0; i < p.length; i += 3) {
    const z = p[i + 2] ?? 0;
    if (z === 0) continue;
    const h = pieceTopHeight(sc, pr, piece, p[i] ?? 0, p[i + 1] ?? 0);
    expect(z).toBeLessThanOrEqual(h + 1e-3);
    top++;
    lowered += h - z;
  }
  return { lowered, top };
}

/**
 * Worst excess of any top facet's centroid or edge midpoint over the analytic
 * top, and its least clearance from the glass keep-out sphere.
 */
function facetChecks(sc: Scene, pr: PolarProfile, piece: Piece): { above: number; glass: number } {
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

describe('pieceMesh', () => {
  it.each(pieces.map((p) => [p.id, p] as const))(
    'piece %i is closed, outward and on the analytic top',
    (_, piece) => {
      const { lowered, top } = checkPieceMesh(scene, profile, piece);
      // Piece 5 straddles the 3 mm cliff; only its vertices on the cliff ray
      // itself stand on the low side. Everything else is on the top (was 0.17).
      expect(lowered / top).toBeLessThan(0.06);
    },
  );

  it.each(pieces.map((p) => [p.id, p] as const))(
    'piece %i has the integrated volume within 3 %%',
    (_, piece) => {
      const v = meshVolume(pieceMesh(scene, profile, piece));
      expect(Math.abs(v / integratedVolume(piece) - 1)).toBeLessThan(0.03);
    },
  );

  it('stays within 0.15 mm of the analytic top except at creases', () => {
    const devs: number[] = [];
    for (const piece of pieces) {
      devs.push(
        ...topDeviations(pieceMesh(scene, profile, piece), (x, y) =>
          pieceTopHeight(scene, profile, piece, x, y),
        ),
      );
    }
    devs.sort((a, b) => a - b);
    const p95 = devs[Math.floor(devs.length * 0.95)] ?? Infinity;
    expect(p95).toBeLessThan(0.05);
    // Facets straddling a crease are the only outliers (bin steps are walls).
    expect(devs.filter((d) => d > 0.15).length / devs.length).toBeLessThan(0.002);
  });

  it('builds a coarse preview with far fewer triangles', () => {
    const piece = pieces[2];
    if (!piece) throw new Error('fixture');
    const full = pieceMesh(scene, profile, piece);
    const preview = pieceMesh(scene, profile, piece, { pitchMm: PREVIEW_PITCH_MM });
    expect(meshOpenEdges(preview)).toBe(0);
    expect(triangleCount(preview)).toBeLessThan(triangleCount(full) / 4);
  });

  it('pieceMeshForPrint centres the footprint centroid on the origin, base down', () => {
    const piece = pieces[0];
    if (!piece) throw new Error('fixture');
    const world = pieceMesh(scene, profile, piece);
    const print = pieceMeshForPrint(scene, profile, piece);
    const c = centroid(piece.footprint);
    const bw = meshBounds(world);
    const bp = meshBounds(print);
    expect(bp.min.x).toBeCloseTo(bw.min.x - c.x, 4);
    expect(bp.max.y).toBeCloseTo(bw.max.y - c.y, 4);
    expect(bp.min.z).toBe(0);
    expect(meshOpenEdges(print)).toBe(0);
    expect(meshVolume(print)).toBeCloseTo(meshVolume(world), 0);
  });
});

describe('pieceMesh on a real solve', () => {
  let assembly: Assembly;
  beforeAll(() => {
    // 250 mm trips the lamp gate for the head; 300 mm is the smallest that solves.
    const sc = defaultScene(1, 300);
    const grid = gridAtResolution(sc.board, 1);
    assembly = solve({
      ...defaultSolveOptions(sc, fixtureMask('head', grid)),
      solverMmPerPx: 1,
      metricsMmPerPx: 2,
    });
  }, 60_000);

  it('every piece is closed with positive volume and top on the analytic height', () => {
    expect(assembly.pieces.length).toBeGreaterThan(5);
    let lowered = 0;
    let top = 0;
    for (const piece of assembly.pieces) {
      const c = checkPieceMesh(assembly.scene, assembly.profile, piece);
      lowered += c.lowered;
      top += c.top;
    }
    // The cone's bin steps are walls, not chamfers: the tops stay on the cone.
    expect(lowered / top).toBeLessThan(0.05);
  });
});

describe('pieceMesh facets on real solves', () => {
  // A nearly horizontal footprint edge once made a single 37 mm chord across
  // the top; on the bird it rose 5 mm into the glass keep-out.
  const sc = defaultScene(1, 400);
  const grid = gridAtResolution(sc.board, 0.5);
  const cases = (['blob', 'head', 'bird'] as const).flatMap((fx) =>
    [1, 2].map((seed) => [fx, seed] as const),
  );
  it.each(cases)(
    '%s seed %i: facets stay under the top and clear of the glass',
    (fx, seed) => {
      const a = solve({ ...defaultSolveOptions(sc, fixtureMask(fx, grid)), seed });
      for (const piece of a.pieces) {
        expect(
          meshOpenEdges(pieceMesh(a.scene, a.profile, piece)),
          `piece ${String(piece.id)}`,
        ).toBe(0);
        const { above, glass } = facetChecks(a.scene, a.profile, piece);
        expect(above, `piece ${String(piece.id)} above the top`).toBeLessThanOrEqual(0.15);
        // Float32 vertices: a micron of slack, far below the 6 mm clearance.
        expect(glass, `piece ${String(piece.id)} into the keep-out`).toBeGreaterThan(-1e-3);
      }
    },
    30_000,
  );
});

/**
 * How far the mesh sits below the analytic top: the largest `top − z` over top
 * vertices. Skipped: those within `skipMm` of arc of a bin-boundary ray (the
 * exact cliff line, where the top is ambiguous) and those under the glass
 * keep-out, where a facet over the convex sphere is lowered whatever the cone
 * does.
 */
function loweringAwayFromCliffs(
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

describe('pieceMesh cliffs', () => {
  it('turns a step of the top across a bin boundary into a wall', () => {
    const binW = (2 * Math.PI) / 720;
    const edge = 100 * binW;
    const h = (x: number, y: number): number => (Math.atan2(y, x) >= edge ? 20 : 10);
    const mid = { x: 40 * Math.cos(edge), y: 40 * Math.sin(edge) };
    const ring: Ring = [
      { x: mid.x - 8, y: mid.y - 8 },
      { x: mid.x + 8, y: mid.y - 8 },
      { x: mid.x + 8, y: mid.y + 8 },
      { x: mid.x - 8, y: mid.y + 8 },
    ];
    const radial = { center: { x: 0, y: 0 }, bins: 720 };
    const mesh = heightfieldPrism(ring, h, { radial });
    expect(meshOpenEdges(mesh)).toBe(0);
    expect(meshVolume(mesh)).toBeGreaterThan(0);
    // The ramp is only the width of the flank lines (≲ 0.1 mm), so the volume
    // is that under the step itself; the horizontal slabs would shave ~ a pitch.
    const ref = heightfieldPrism(ring, h, { pitchMm: 0.05 });
    expect(Math.abs(meshVolume(mesh) / meshVolume(ref) - 1)).toBeLessThan(0.002);
    // Without rays the same step is a ramp a pitch wide: far fewer triangles
    // but visibly lower on the high side, which is what the rays prevent.
    const hiSide = (m: { positions: Float32Array }): number => {
      let n = 0;
      for (let i = 0; i < m.positions.length; i += 3) {
        if (m.positions[i + 2] === 20) n++;
      }
      return n;
    };
    expect(hiSide(mesh)).toBeGreaterThan(hiSide(heightfieldPrism(ring, h)));
  });

  it('keeps a synthetic cliff off the chamfer', () => {
    const piece = pieces[4];
    if (!piece) throw new Error('fixture');
    const r = loweringAwayFromCliffs(scene, profile, piece);
    expect(r.max).toBeLessThan(0.02);
  });

  // The bird has cliffs of up to ~17 mm at the wing tips: the horizontal slabs
  // chamfered 15 mm off its tops, the blob 0.6 and the head 1.7.
  const sc = defaultScene(1, 400);
  const grid = gridAtResolution(sc.board, 0.5);
  it.each([['blob'], ['head'], ['bird']] as const)(
    '%s: the mesh stays on the analytic top',
    (fx) => {
      const a = solve({ ...defaultSolveOptions(sc, fixtureMask(fx, grid)), seed: 1 });
      let worst = 0;
      let tris = 0;
      for (const piece of a.pieces) {
        const r = loweringAwayFromCliffs(a.scene, a.profile, piece);
        worst = Math.max(worst, r.max);
        tris += r.triangles;
      }
      expect(worst).toBeLessThan(0.15);
      // The kit exporter meshes every piece: the rays add posts along each
      // cliff, but must not double the size (the slabs gave 64k on the bird;
      // the bird's later runs now start where the picture does, a few more
      // cliffs, and the repair pass adds a few chips: about 112k).
      expect(tris).toBeLessThan(130_000);
    },
    60_000,
  );
});

describe('mergeMeshes and translateMesh', () => {
  it('merge keeps every triangle', () => {
    const a = prismMesh(square, 3);
    const b = prismMesh(circle(4, 12, 40, 0), 5);
    const merged = mergeMeshes([a, b]);
    expect(triangleCount(merged)).toBe(triangleCount(a) + triangleCount(b));
    expect(meshOpenEdges(merged)).toBe(0);
    expect(triangleCount(mergeMeshes([]))).toBe(0);
  });

  it('translate shifts bounds, leaves normals alone and does not alias', () => {
    const mesh = prismMesh(square, 3);
    const moved = translateMesh(mesh, { x: 5, y: -2, z: 1 });
    expect(meshBounds(moved).min.x).toBeCloseTo(meshBounds(mesh).min.x + 5, 6);
    expect(meshBounds(moved).min.z).toBeCloseTo(1, 6);
    expect(Array.from(moved.normals)).toEqual(Array.from(mesh.normals));
    expect(moved.positions).not.toBe(mesh.positions);
  });
});
