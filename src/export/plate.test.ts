import { describe, expect, it } from 'vitest';
import { nestParts, plateMesh, type PartToNest } from './plate';
import { extrudeRing, meshBounds, triangleCount } from '../core/mesh';
import { boundsOverlap } from '../core/polygon';
import { type Ring } from '../core/types';

function square(size: number): Ring {
  const h = size / 2;
  return [
    { x: -h, y: -h },
    { x: h, y: -h },
    { x: h, y: h },
    { x: -h, y: h },
  ];
}

function allIds(result: { plates: readonly (readonly { id: number }[])[] }): number[] {
  return result.plates.flatMap((plate) => plate.map((p) => p.id));
}

describe('nestParts', () => {
  it('never drops a part: every id placed exactly once', () => {
    const parts: PartToNest[] = Array.from({ length: 25 }, (_, i) => ({
      id: i,
      footprint: square(20 + (i % 5) * 6),
    }));
    const result = nestParts(parts, { bedWidthMm: 220, bedHeightMm: 220, spacingMm: 4 });
    const ids = allIds(result).sort((a, b) => a - b);
    expect(ids).toEqual(parts.map((p) => p.id));
  });

  it('places no two parts overlapping on the same plate', () => {
    const parts: PartToNest[] = Array.from({ length: 30 }, (_, i) => ({
      id: i,
      footprint: square(15 + (i % 7) * 5),
    }));
    const result = nestParts(parts, { bedWidthMm: 220, bedHeightMm: 220, spacingMm: 4 });
    for (const plate of result.plates) {
      for (let i = 0; i < plate.length; i++) {
        for (let j = i + 1; j < plate.length; j++) {
          const a = plate[i];
          const b = plate[j];
          if (!a || !b) continue;
          expect(boundsOverlap(a.bounds, b.bounds)).toBe(false);
        }
      }
    }
  });

  it('keeps every placed part within the bed extents', () => {
    const parts: PartToNest[] = Array.from({ length: 12 }, (_, i) => ({
      id: i,
      footprint: square(40),
    }));
    const result = nestParts(parts, { bedWidthMm: 220, bedHeightMm: 220, spacingMm: 4 });
    for (const plate of result.plates) {
      for (const part of plate) {
        // Oversized parts (checked separately) are exempt.
        if (result.oversized.includes(part.id)) continue;
        expect(part.bounds.minX).toBeGreaterThanOrEqual(-1e-6);
        expect(part.bounds.minY).toBeGreaterThanOrEqual(-1e-6);
        expect(part.bounds.maxX).toBeLessThanOrEqual(220 + 1e-6);
        expect(part.bounds.maxY).toBeLessThanOrEqual(220 + 1e-6);
      }
    }
  });

  it('spills onto a second plate once the bed is full, without dropping anything', () => {
    // Nine 150x150 mm squares cannot share one 220x220 plate two-per-row, so
    // this forces multiple plates.
    const parts: PartToNest[] = Array.from({ length: 9 }, (_, i) => ({
      id: i,
      footprint: square(150),
    }));
    const result = nestParts(parts, { bedWidthMm: 220, bedHeightMm: 220, spacingMm: 4 });
    expect(result.plates.length).toBeGreaterThan(1);
    expect(allIds(result).sort((a, b) => a - b)).toEqual(parts.map((p) => p.id));
  });

  it('still places an oversized part rather than dropping it, and flags it', () => {
    const parts: PartToNest[] = [
      { id: 0, footprint: square(50) },
      { id: 1, footprint: square(300) },
    ];
    const result = nestParts(parts, { bedWidthMm: 220, bedHeightMm: 220, spacingMm: 4 });
    expect(result.oversized).toEqual([1]);
    expect(allIds(result).sort((a, b) => a - b)).toEqual([0, 1]);
  });
});

describe('plateMesh', () => {
  it('merges a plate into one mesh, translated to each part offset', () => {
    const meshA = extrudeRing(square(20), 0, 10);
    const meshB = extrudeRing(square(30), 0, 10);
    const meshesById = new Map([
      [0, meshA],
      [1, meshB],
    ]);
    const plate = [
      { id: 0, offset: { x: 10, y: 10 }, bounds: { minX: 0, minY: 0, maxX: 20, maxY: 20 } },
      { id: 1, offset: { x: 60, y: 15 }, bounds: { minX: 45, minY: 0, maxX: 75, maxY: 30 } },
    ];
    const merged = plateMesh(plate, meshesById);
    expect(triangleCount(merged)).toBe(triangleCount(meshA) + triangleCount(meshB));
    const b = meshBounds(merged);
    // Part 1's square spans [-15,15] locally, offset by (60,15) → [45,75].
    expect(b.max.x).toBeCloseTo(75, 6);
  });

  it('skips ids that have no mesh, rather than throwing', () => {
    const meshesById = new Map<number, ReturnType<typeof extrudeRing>>();
    const plate = [{ id: 0, offset: { x: 0, y: 0 }, bounds: { minX: 0, minY: 0, maxX: 1, maxY: 1 } }];
    expect(() => plateMesh(plate, meshesById)).not.toThrow();
    expect(triangleCount(plateMesh(plate, meshesById))).toBe(0);
  });
});
