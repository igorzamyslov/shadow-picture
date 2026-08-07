import { describe, expect, it } from 'vitest';
import { leanOverhangDegrees, piecePartFootprint, piecePartMesh } from './parts';
import { meshBounds, triangleCount } from '../core/mesh';
import { centroid } from '../core/polygon';
import { createMask, gridForWall } from '../core/raster';
import { defaultScene } from '../core/scene';
import { solve } from '../core/solve';
import { type Piece, type Ring } from '../core/types';

/**
 * A closed surface has every edge shared by exactly two triangles. Counting
 * undirected edges catches holes, duplicated faces and missing caps — exactly
 * the failures a lofted, capped stack of layers is prone to.
 */
function openEdgeCount(mesh: { positions: Float32Array }): number {
  const key = (a: number, b: number): string => {
    const q = (i: number): string => {
      const round = (v: number): number => Math.round((mesh.positions[i + v] ?? 0) * 1e4) / 1e4;
      return `${String(round(0))},${String(round(1))},${String(round(2))}`;
    };
    const ka = q(a);
    const kb = q(b);
    return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
  };
  const counts = new Map<string, number>();
  for (let t = 0; t < mesh.positions.length; t += 9) {
    for (const [i, j] of [[0, 3], [3, 6], [6, 0]] as const) {
      const k = key(t + i, t + j);
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
  }
  let open = 0;
  for (const count of counts.values()) if (count !== 2) open++;
  return open;
}

// A square base, off-centre in world space, so translating to the origin is a
// real assertion rather than a no-op.
const worldSquare: Ring = [
  { x: 40, y: 70 },
  { x: 60, y: 70 },
  { x: 60, y: 90 },
  { x: 40, y: 90 },
];

function makePiece(overrides: Partial<Piece> = {}): Piece {
  return {
    id: 1,
    base: worldSquare,
    top: 40,
    taper: 1,
    lean: { x: 0, y: 0 },
    topMagnification: 2,
    decorative: false,
    ...overrides,
  };
}

describe('piecePartFootprint', () => {
  it('centres the base on the origin', () => {
    const footprint = piecePartFootprint(makePiece());
    const c = centroid(footprint);
    expect(c.x).toBeCloseTo(0, 6);
    expect(c.y).toBeCloseTo(0, 6);
  });
});

describe('piecePartMesh', () => {
  it('produces a closed mesh for a plain prism', () => {
    const mesh = piecePartMesh(makePiece());
    expect(triangleCount(mesh)).toBeGreaterThan(0);
    expect(openEdgeCount(mesh)).toBe(0);
  });

  it('produces a closed mesh once taper and lean are in play', () => {
    const mesh = piecePartMesh(makePiece({ taper: 0.7, lean: { x: 6, y: -4 } }));
    expect(openEdgeCount(mesh)).toBe(0);
  });

  it('sits on the bed at z = 0 and spans exactly to piece.top', () => {
    const piece = makePiece({ top: 55, taper: 0.8, lean: { x: 3, y: 2 } });
    const b = meshBounds(piecePartMesh(piece));
    expect(b.min.z).toBeCloseTo(0, 6);
    expect(b.max.z).toBeCloseTo(55, 6);
  });

  it('centres the bottom layer on the origin, matching the footprint', () => {
    // At z = 0 the cross-section is the base itself (t = 0), so every vertex
    // the mesh places at z = 0 should land within the footprint's bounds —
    // checked directly on those vertices, since taper and lean can push
    // *other* layers (and so the mesh's overall bounds) further out.
    const piece = makePiece({ taper: 0.6, lean: { x: 10, y: -5 } });
    const mesh = piecePartMesh(piece);
    const footprint = piecePartFootprint(piece);
    const footprintMaxX = Math.max(...footprint.map((p) => p.x));
    const footprintMinX = Math.min(...footprint.map((p) => p.x));

    let sawGroundVertex = false;
    let groundMinX = Infinity;
    let groundMaxX = -Infinity;
    for (let i = 0; i < mesh.positions.length; i += 3) {
      const z = mesh.positions[i + 2] ?? -1;
      if (Math.abs(z) > 1e-6) continue;
      sawGroundVertex = true;
      const x = mesh.positions[i] ?? 0;
      groundMinX = Math.min(groundMinX, x);
      groundMaxX = Math.max(groundMaxX, x);
    }
    expect(sawGroundVertex).toBe(true);
    expect(groundMinX).toBeCloseTo(footprintMinX, 4);
    expect(groundMaxX).toBeCloseTo(footprintMaxX, 4);
  });

  it('respects a coarser layer request without breaking closure', () => {
    const mesh = piecePartMesh(makePiece({ top: 30, taper: 0.75, lean: { x: 4, y: 4 } }), {
      minLayers: 4,
      layerHeightMm: 50,
    });
    expect(openEdgeCount(mesh)).toBe(0);
  });

  it('builds a valid closed mesh for a piece taken from a real solve', () => {
    const scene = defaultScene(1, 400, 25);
    const grid = gridForWall(scene.wall, 120);
    const target = createMask(grid.width, grid.height);
    for (let py = 0; py < grid.height; py++) {
      for (let px = 0; px < grid.width; px++) {
        const x = ((px + 0.5) / grid.width - 0.5) * scene.wall.width;
        const y = (0.5 - (py + 0.5) / grid.height) * scene.wall.height;
        if (Math.hypot(x, y) <= 140) target.data[py * grid.width + px] = 1;
      }
    }
    const { assembly } = solve({ scene, grid, target, detail: 0.3, seed: 3 });
    expect(assembly.pieces.length).toBeGreaterThan(0);
    for (const piece of assembly.pieces) {
      const mesh = piecePartMesh(piece);
      expect(openEdgeCount(mesh)).toBe(0);
      const b = meshBounds(mesh);
      expect(b.min.z).toBeCloseTo(0, 4);
      expect(b.max.z).toBeCloseTo(piece.top, 4);
    }
  });
});

describe('leanOverhangDegrees', () => {
  it('is zero for an upright piece', () => {
    expect(leanOverhangDegrees(makePiece({ lean: { x: 0, y: 0 } }))).toBeCloseTo(0, 9);
  });

  it('is zero for a piece with no height', () => {
    expect(leanOverhangDegrees(makePiece({ top: 0, lean: { x: 5, y: 5 } }))).toBe(0);
  });

  it('reaches 45 degrees when the lean equals the height', () => {
    const piece = makePiece({ top: 40, lean: { x: 40, y: 0 } });
    expect(leanOverhangDegrees(piece)).toBeCloseTo(45, 6);
  });

  it('grows with the lean magnitude', () => {
    const small = leanOverhangDegrees(makePiece({ top: 40, lean: { x: 4, y: 0 } }));
    const large = leanOverhangDegrees(makePiece({ top: 40, lean: { x: 20, y: 0 } }));
    expect(large).toBeGreaterThan(small);
  });
});
