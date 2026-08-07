import { describe, it, expect } from 'vitest';
import { nestParts, plateMesh, type PartToNest } from './plate';
import { boundsOverlap } from '../core/polygon';
import { extrudeRing, triangleCount, type TriangleMesh } from '../core/mesh';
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

describe('nestParts', () => {
  it('places every part exactly once, with no overlapping bounds on any single plate', () => {
    const parts: PartToNest[] = Array.from({ length: 12 }, (_, i) => ({
      tileId: i,
      footprint: square(15 + (i % 3) * 5),
    }));
    // A bed this small relative to the parts forces multiple plates, which is
    // the case worth checking: the packer must not lose or overlap anything
    // once it has to spill onto a second sheet.
    const { plates, oversized } = nestParts(parts, { bedWidthMm: 50, bedHeightMm: 50, spacingMm: 2 });

    expect(oversized).toHaveLength(0);
    expect(plates.length).toBeGreaterThan(1);

    const seen = new Set<number>();
    for (const plate of plates) {
      for (const part of plate) {
        expect(seen.has(part.tileId)).toBe(false);
        seen.add(part.tileId);
      }
      for (let i = 0; i < plate.length; i++) {
        for (let j = i + 1; j < plate.length; j++) {
          const a = plate[i];
          const b = plate[j];
          if (!a || !b) continue;
          expect(boundsOverlap(a.bounds, b.bounds)).toBe(false);
        }
      }
    }
    expect(seen.size).toBe(parts.length);
    expect([...seen].sort((x, y) => x - y)).toEqual(parts.map((p) => p.tileId));
  });

  it('flags a part too large for the bed and still emits it, alone, on its own plate', () => {
    const parts: PartToNest[] = [
      { tileId: 0, footprint: square(10) },
      { tileId: 1, footprint: square(300) },
    ];
    const { plates, oversized } = nestParts(parts, { bedWidthMm: 220, bedHeightMm: 220 });

    expect(oversized).toEqual([1]);
    const allPlaced = plates.flatMap((p) => p.map((part) => part.tileId));
    expect(allPlaced.sort((a, b) => a - b)).toEqual([0, 1]);

    const bigPlate = plates.find((p) => p.some((part) => part.tileId === 1));
    expect(bigPlate).toHaveLength(1);
  });

  it('respects the configured spacing between neighbours on the same shelf', () => {
    const parts: PartToNest[] = [
      { tileId: 0, footprint: square(10) },
      { tileId: 1, footprint: square(10) },
    ];
    const { plates } = nestParts(parts, { bedWidthMm: 220, bedHeightMm: 220, spacingMm: 5 });
    const plate = plates[0];
    expect(plate).toHaveLength(2);
    const first = plate?.[0];
    const second = plate?.[1];
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    const gap = (second?.bounds.minX ?? 0) - (first?.bounds.maxX ?? 0);
    expect(gap).toBeCloseTo(5);
  });
});

describe('plateMesh', () => {
  it('merges each part mesh translated to its nested offset', () => {
    const ring = square(10);
    const mesh: TriangleMesh = extrudeRing(ring, 0, 4, { chamferMm: 0 });
    const parts: PartToNest[] = [
      { tileId: 0, footprint: ring },
      { tileId: 1, footprint: ring },
    ];
    const { plates } = nestParts(parts, { bedWidthMm: 220, bedHeightMm: 220, spacingMm: 4 });
    const plate = plates[0];
    expect(plate).toBeDefined();
    const meshesByTileId = new Map([
      [0, mesh],
      [1, mesh],
    ]);
    const merged = plateMesh(plate ?? [], meshesByTileId);
    expect(triangleCount(merged)).toBe(triangleCount(mesh) * 2);
  });

  it('skips parts with no matching mesh instead of throwing', () => {
    const ring = square(10);
    const mesh: TriangleMesh = extrudeRing(ring, 0, 4, { chamferMm: 0 });
    const parts: PartToNest[] = [{ tileId: 0, footprint: ring }];
    const { plates } = nestParts(parts, { bedWidthMm: 220, bedHeightMm: 220 });
    const plate = plates[0];
    expect(plate).toBeDefined();
    const merged = plateMesh(plate ?? [], new Map([[99, mesh]]));
    expect(triangleCount(merged)).toBe(0);
  });
});
