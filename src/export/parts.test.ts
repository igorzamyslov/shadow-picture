import { describe, it, expect } from 'vitest';
import { tilePartFootprint, tilePartMesh } from './parts';
import { meshBounds, triangleCount } from '../core/mesh';
import { centroid } from '../core/polygon';
import { type Ring, type Standoff, type Tile } from '../core/types';

const square: Ring = [
  { x: 10, y: 10 },
  { x: 30, y: 10 },
  { x: 30, y: 30 },
  { x: 10, y: 30 },
];

const tile: Tile = {
  id: 0,
  outline: square,
  z: 50,
  thickness: 4,
  magnification: 2,
  decorative: false,
};

const standoff: Standoff = {
  tileId: 0,
  // Off-centre, so the peg's translated position is a real test of the offset
  // rather than coinciding with the origin by coincidence.
  wallPoint: { x: 15, y: 15 },
  length: 40,
  diameter: 3,
  insertDepth: 6,
};

describe('tilePartFootprint', () => {
  it('centres the outline on its own centroid', () => {
    const footprint = tilePartFootprint(tile);
    const c = centroid(footprint);
    expect(c.x).toBeCloseTo(0);
    expect(c.y).toBeCloseTo(0);
    // Shape is preserved: still a 20x20 square, just re-centred.
    const xs = footprint.map((p) => p.x);
    const ys = footprint.map((p) => p.y);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(20);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(20);
  });
});

describe('tilePartMesh', () => {
  it('spans from the bed (z=0) to thickness + peg length + insert depth', () => {
    const mesh = tilePartMesh(tile, standoff, { chamferMm: 0 });
    const b = meshBounds(mesh);
    expect(b.min.z).toBeCloseTo(0);
    expect(b.max.z).toBeCloseTo(tile.thickness + standoff.length + standoff.insertDepth);
  });

  it('keeps the peg within the tile footprint for a centred anchor near the middle', () => {
    const mesh = tilePartMesh(tile, standoff, { chamferMm: 0 });
    const b = meshBounds(mesh);
    // The un-chamfered slab spans exactly [-10, 10] in both x and y; the peg
    // (anchor (-5,-5), radius 1.5) sits well inside that, so overall bounds
    // should equal the slab's, not the peg's.
    expect(b.min.x).toBeCloseTo(-10);
    expect(b.max.x).toBeCloseTo(10);
    expect(b.min.y).toBeCloseTo(-10);
    expect(b.max.y).toBeCloseTo(10);
  });

  it('produces real geometry for both the slab and the peg', () => {
    const withPeg = tilePartMesh(tile, standoff, { chamferMm: 0 });
    const slabOnly = tilePartMesh(
      { ...tile },
      { ...standoff, length: 0, insertDepth: 0 },
      { chamferMm: 0 },
    );
    // A zero-height peg contributes no triangles (cylinder() returns nothing
    // for zTop <= zBottom), so the full part must have strictly more.
    expect(triangleCount(withPeg)).toBeGreaterThan(triangleCount(slabOnly));
    expect(triangleCount(slabOnly)).toBeGreaterThan(0);
  });

  it('defaults the chamfer to 0.6mm, which softens the slab silhouette near top and bottom', () => {
    const chamfered = tilePartMesh(tile, standoff);
    const sharp = tilePartMesh(tile, standoff, { chamferMm: 0 });
    // Both still reach the same overall xy extent (chamfer only insets the cap
    // rings, not the outer wall), but the chamfered version has extra loops and
    // therefore more triangles.
    expect(triangleCount(chamfered)).toBeGreaterThan(triangleCount(sharp));
  });
});
