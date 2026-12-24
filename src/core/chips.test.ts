import { describe, expect, it } from 'vitest';
import { chipLength, chipSize, diameter, isNearRotationallySymmetric, makeChip } from './chips';
import { convexInradius, isConvex, minWidth, signedArea } from './polygon';
import { mulberry32 } from './random';
import { type Ring } from './types';

function hasParallelPair(ring: Ring): boolean {
  const dirs = ring.map((a, i) => {
    const b = ring[(i + 1) % ring.length] ?? a;
    return Math.atan2(b.y - a.y, b.x - a.x);
  });
  for (let i = 0; i < dirs.length; i++) {
    for (let j = i + 1; j < dirs.length; j++) {
      const d = Math.abs(Math.sin((dirs[i] ?? 0) - (dirs[j] ?? 0)));
      if (d < 1e-9) return true;
    }
  }
  return false;
}

describe('chips', () => {
  it('are convex, CCW, 4–6 sided, elongated, with a parallel pair', () => {
    const rng = mulberry32(3);
    for (let i = 0; i < 300; i++) {
      const c = makeChip(rng, { x: 10, y: -5 }, rng() * Math.PI, chipLength(rng, chipSize(1)));
      expect(isConvex(c)).toBe(true);
      expect(signedArea(c)).toBeGreaterThan(0);
      expect(c.length).toBeGreaterThanOrEqual(4);
      expect(c.length).toBeLessThanOrEqual(6);
      expect(hasParallelPair(c)).toBe(true);
      expect(convexInradius(c)).toBeGreaterThan(1.5);
      expect(minWidth(c) / diameter(c)).toBeLessThan(0.85);
    }
  });

  it('draw lognormal sizes within 12–45 mm at a 400 mm board, scaled with it', () => {
    const rng = mulberry32(9);
    const sizes = Array.from({ length: 2000 }, () => chipLength(rng, chipSize(1))).sort(
      (a, b) => a - b,
    );
    expect(sizes[0]).toBeGreaterThanOrEqual(12);
    expect(sizes[sizes.length - 1]).toBeLessThanOrEqual(45);
    expect(sizes[1000]).toBeGreaterThan(22);
    expect(sizes[1000]).toBeLessThan(28);
    expect(chipLength(mulberry32(1), chipSize(0.5))).toBeCloseTo(
      chipLength(mulberry32(1), chipSize(1)) / 2,
      9,
    );
  });

  it('are deterministic per seed', () => {
    const a = makeChip(mulberry32(5), { x: 0, y: 0 }, 0.3, 25);
    expect(makeChip(mulberry32(5), { x: 0, y: 0 }, 0.3, 25)).toEqual(a);
    expect(makeChip(mulberry32(6), { x: 0, y: 0 }, 0.3, 25)).not.toEqual(a);
  });

  it('flags regular, round-ish shapes', () => {
    const square: Ring = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ];
    const hexagon: Ring = Array.from({ length: 6 }, (_, i) => ({
      x: 10 * Math.cos((i * Math.PI) / 3),
      y: 10 * Math.sin((i * Math.PI) / 3),
    }));
    const slab: Ring = [
      { x: 0, y: 0 },
      { x: 30, y: 0 },
      { x: 26, y: 10 },
      { x: 3, y: 10 },
    ];
    expect(isNearRotationallySymmetric(hexagon)).toBe(true);
    expect(isNearRotationallySymmetric(square)).toBe(true);
    expect(isNearRotationallySymmetric(slab)).toBe(false);
  });
});
