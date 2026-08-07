import { describe, it, expect } from 'vitest';
import {
  MeshBuilder,
  cylinder,
  extrudeRing,
  insetRing,
  meshBounds,
  mergeMeshes,
  translateMesh,
  triangleCount,
  triangulate,
} from './mesh';
import { area, pointInRing, signedArea } from './polygon';
import { type Ring, type Vec2 } from './types';

const square: Ring = [
  { x: -10, y: -10 },
  { x: 10, y: -10 },
  { x: 10, y: 10 },
  { x: -10, y: 10 },
];

function circle(radius: number, segments: number): Ring {
  const out: Vec2[] = [];
  for (let i = 0; i < segments; i++) {
    const t = (2 * Math.PI * i) / segments;
    out.push({ x: radius * Math.cos(t), y: radius * Math.sin(t) });
  }
  return out;
}

/**
 * A closed surface has every edge shared by exactly two triangles. Counting
 * undirected edges catches holes, duplicated faces and missing caps — the
 * failures that make a mesh unsliceable.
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

/** Signed volume via the divergence theorem. Positive when normals face out. */
function signedVolume(mesh: { positions: Float32Array }): number {
  let total = 0;
  for (let t = 0; t < mesh.positions.length; t += 9) {
    const p = (o: number): [number, number, number] => [
      mesh.positions[t + o] ?? 0,
      mesh.positions[t + o + 1] ?? 0,
      mesh.positions[t + o + 2] ?? 0,
    ];
    const [ax, ay, az] = p(0);
    const [bx, by, bz] = p(3);
    const [cx, cy, cz] = p(6);
    total +=
      (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
  }
  return total;
}

describe('the closed-surface check itself', () => {
  it('reports open edges when a face is missing, so the checks below can fail', () => {
    const solid = extrudeRing(square, 0, 3);
    expect(openEdgeCount(solid)).toBe(0);
    // Drop one triangle: its three edges lose a partner.
    const holed = { positions: solid.positions.slice(0, solid.positions.length - 9) };
    expect(openEdgeCount(holed)).toBe(3);
  });

  it('reports negative volume when the winding is inverted', () => {
    const solid = extrudeRing(square, 0, 3);
    const flipped = new Float32Array(solid.positions);
    for (let t = 0; t < flipped.length; t += 9) {
      for (let c = 0; c < 3; c++) {
        const b = flipped[t + 3 + c] ?? 0;
        flipped[t + 3 + c] = flipped[t + 6 + c] ?? 0;
        flipped[t + 6 + c] = b;
      }
    }
    expect(signedVolume({ positions: flipped })).toBeCloseTo(-signedVolume(solid), 4);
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

  it('splits a quad into two triangles', () => {
    const builder = new MeshBuilder();
    builder.addQuad(
      { x: 0, y: 0, z: 0 },
      { x: 1, y: 0, z: 0 },
      { x: 1, y: 1, z: 0 },
      { x: 0, y: 1, z: 0 },
    );
    expect(triangleCount(builder.build())).toBe(2);
  });

  it('survives a degenerate triangle without emitting NaN', () => {
    const builder = new MeshBuilder();
    builder.addTriangle({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });
    for (const n of builder.build().normals) expect(Number.isFinite(n)).toBe(true);
  });
});

describe('triangulate', () => {
  it('produces n − 2 triangles for a convex ring', () => {
    expect(triangulate(square).length).toBe(2);
    expect(triangulate(circle(10, 12)).length).toBe(10);
  });

  it('covers the polygon area exactly', () => {
    const ring = circle(20, 24);
    let total = 0;
    for (const [ia, ib, ic] of triangulate(ring)) {
      const a = ring[ia];
      const b = ring[ib];
      const c = ring[ic];
      if (!a || !b || !c) continue;
      total += Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / 2;
    }
    expect(total).toBeCloseTo(area(ring), 6);
  });

  it('handles a concave ring', () => {
    const arrow: Ring = [
      { x: 0, y: 0 },
      { x: 20, y: 0 },
      { x: 20, y: 20 },
      { x: 10, y: 6 },
      { x: 0, y: 20 },
    ];
    const triangles = triangulate(arrow);
    expect(triangles.length).toBe(3);
    let total = 0;
    for (const [ia, ib, ic] of triangles) {
      const a = arrow[ia];
      const b = arrow[ib];
      const c = arrow[ic];
      if (!a || !b || !c) continue;
      total += Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / 2;
    }
    expect(total).toBeCloseTo(area(arrow), 6);
  });

  it('gives the same result whichever way the ring winds', () => {
    expect(triangulate([...square].reverse()).length).toBe(triangulate(square).length);
  });

  it('returns nothing for a degenerate ring', () => {
    expect(triangulate([{ x: 0, y: 0 }, { x: 1, y: 1 }])).toEqual([]);
  });
});

describe('insetRing', () => {
  it('shrinks a square by exactly the offset on each side', () => {
    const inset = insetRing(square, 2);
    expect(inset).not.toBeNull();
    if (!inset) return;
    for (const p of inset) {
      expect(Math.abs(p.x)).toBeCloseTo(8, 6);
      expect(Math.abs(p.y)).toBeCloseTo(8, 6);
    }
  });

  it('keeps the winding and lands inside the original', () => {
    const inset = insetRing(circle(30, 32), 3);
    expect(inset).not.toBeNull();
    if (!inset) return;
    expect(signedArea(inset)).toBeGreaterThan(0);
    for (const p of inset) expect(pointInRing(circle(30, 32), p)).toBe(true);
    expect(area(inset)).toBeCloseTo(Math.PI * 27 * 27, -2);
  });

  it('is winding-independent', () => {
    const a = insetRing(square, 2);
    const b = insetRing([...square].reverse(), 2);
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    if (a && b) expect(area(b)).toBeCloseTo(area(a), 6);
  });

  it('refuses rather than inverting when the offset is too big', () => {
    expect(insetRing(square, 9)).toBeNull();
    expect(insetRing(square, 20)).toBeNull();
  });

  it('refuses on a spike, where the bisector would shoot off to infinity', () => {
    const spike: Ring = [
      { x: 0, y: 0 },
      { x: 40, y: 0.4 },
      { x: 0, y: 0.8 },
      { x: -2, y: 0.4 },
    ];
    expect(insetRing(spike, 1)).toBeNull();
  });

  it('is a no-op at zero or negative distance', () => {
    expect(insetRing(square, 0)).toBeNull();
    expect(insetRing(square, -1)).toBeNull();
  });
});

describe('extrudeRing', () => {
  it('produces a closed solid with outward normals', () => {
    const mesh = extrudeRing(circle(15, 24), 0, 4, { chamferMm: 0.6 });
    expect(triangleCount(mesh)).toBeGreaterThan(0);
    expect(openEdgeCount(mesh)).toBe(0);
    expect(signedVolume(mesh)).toBeGreaterThan(0);
  });

  it('is closed without a chamfer too', () => {
    const mesh = extrudeRing(circle(15, 24), 0, 4);
    expect(openEdgeCount(mesh)).toBe(0);
    expect(signedVolume(mesh)).toBeCloseTo(area(circle(15, 24)) * 4, 0);
  });

  it('spans exactly the requested z range', () => {
    const bounds = meshBounds(extrudeRing(square, 2, 7, { chamferMm: 0.5 }));
    expect(bounds.min.z).toBeCloseTo(2, 6);
    expect(bounds.max.z).toBeCloseTo(7, 6);
  });

  it('chamfering removes volume but keeps the solid closed', () => {
    const plain = extrudeRing(circle(15, 24), 0, 4);
    const chamfered = extrudeRing(circle(15, 24), 0, 4, { chamferMm: 0.8 });
    expect(signedVolume(chamfered)).toBeLessThan(signedVolume(plain));
    expect(signedVolume(chamfered)).toBeGreaterThan(signedVolume(plain) * 0.8);
    expect(openEdgeCount(chamfered)).toBe(0);
  });

  it('falls back to a plain slab when the chamfer cannot be applied', () => {
    // A chamfer wider than the ring itself: insetting would invert it.
    const mesh = extrudeRing(square, 0, 30, { chamferMm: 9 });
    expect(openEdgeCount(mesh)).toBe(0);
    expect(signedVolume(mesh)).toBeGreaterThan(0);
  });

  it('caps the chamfer at a third of the thickness', () => {
    // A 1 mm-thick tile asked for a 5 mm chamfer must still be 1 mm thick.
    const bounds = meshBounds(extrudeRing(circle(15, 20), 0, 1, { chamferMm: 5 }));
    expect(bounds.max.z - bounds.min.z).toBeCloseTo(1, 6);
  });

  it('is empty for a degenerate ring or non-positive thickness', () => {
    expect(triangleCount(extrudeRing([{ x: 0, y: 0 }], 0, 4))).toBe(0);
    expect(triangleCount(extrudeRing(square, 4, 4))).toBe(0);
    expect(triangleCount(extrudeRing(square, 4, 1))).toBe(0);
  });
});

describe('cylinder', () => {
  it('is a closed solid of about the right volume', () => {
    const mesh = cylinder({ x: 0, y: 0 }, 0, 10, 1.5, 32);
    expect(openEdgeCount(mesh)).toBe(0);
    expect(signedVolume(mesh)).toBeCloseTo(Math.PI * 1.5 * 1.5 * 10, 0);
  });

  it('sits where it is told', () => {
    const bounds = meshBounds(cylinder({ x: 20, y: -5 }, 3, 9, 2, 16));
    expect(bounds.min.z).toBeCloseTo(3, 6);
    expect(bounds.max.z).toBeCloseTo(9, 6);
    expect((bounds.min.x + bounds.max.x) / 2).toBeCloseTo(20, 6);
    expect((bounds.min.y + bounds.max.y) / 2).toBeCloseTo(-5, 6);
  });

  it('is empty for a non-positive radius or height', () => {
    expect(triangleCount(cylinder({ x: 0, y: 0 }, 0, 10, 0))).toBe(0);
    expect(triangleCount(cylinder({ x: 0, y: 0 }, 5, 5, 1))).toBe(0);
  });
});

describe('mergeMeshes and translateMesh', () => {
  it('merge keeps every triangle', () => {
    const a = extrudeRing(square, 0, 3);
    const b = cylinder({ x: 40, y: 0 }, 0, 5, 2, 12);
    const merged = mergeMeshes([a, b]);
    expect(triangleCount(merged)).toBe(triangleCount(a) + triangleCount(b));
    expect(merged.normals.length).toBe(merged.positions.length);
  });

  it('merging nothing gives an empty mesh', () => {
    expect(triangleCount(mergeMeshes([]))).toBe(0);
  });

  it('translate shifts bounds and leaves normals alone', () => {
    const mesh = extrudeRing(square, 0, 3);
    const moved = translateMesh(mesh, { x: 5, y: -2, z: 1 });
    const before = meshBounds(mesh);
    const after = meshBounds(moved);
    expect(after.min.x).toBeCloseTo(before.min.x + 5, 6);
    expect(after.min.y).toBeCloseTo(before.min.y - 2, 6);
    expect(after.min.z).toBeCloseTo(before.min.z + 1, 6);
    expect(Array.from(moved.normals)).toEqual(Array.from(mesh.normals));
  });

  it('translate does not alias the source buffers', () => {
    const mesh = extrudeRing(square, 0, 3);
    const moved = translateMesh(mesh, { x: 1, y: 0, z: 0 });
    expect(moved.positions).not.toBe(mesh.positions);
    expect(moved.normals).not.toBe(mesh.normals);
  });
});
