import { describe, it, expect } from 'vitest';
import { defaultContourOptions, largestRing, maskToContours, refineRing, traceRings } from './contour';
import { area, pointInRing, signedArea } from './polygon';
import { type GridSpec, type Mask, createMask, gridForWall, ringToMask, countTrue } from './raster';

const spec: GridSpec = gridForWall({ width: 200, height: 200 }, 100);

/** Fill a world-space disc into a fresh mask. */
function discMask(radiusMm: number, cx = 0, cy = 0, base?: Mask): Mask {
  const mask = base ?? createMask(spec.width, spec.height);
  for (let y = 0; y < spec.height; y++) {
    for (let x = 0; x < spec.width; x++) {
      const wx = ((x + 0.5) / spec.width - 0.5) * 200;
      const wy = (0.5 - (y + 0.5) / spec.height) * 200;
      if (Math.hypot(wx - cx, wy - cy) <= radiusMm) mask.data[y * spec.width + x] = 1;
    }
  }
  return mask;
}

describe('traceRings', () => {
  it('traces a disc as one counter-clockwise ring of about the right area', () => {
    const rings = traceRings(spec, discMask(50));
    expect(rings.length).toBe(1);
    const ring = rings[0];
    expect(ring).toBeDefined();
    if (!ring) return;
    expect(signedArea(ring)).toBeGreaterThan(0);
    expect(area(ring)).toBeGreaterThan(Math.PI * 50 * 50 * 0.95);
    expect(area(ring)).toBeLessThan(Math.PI * 50 * 50 * 1.05);
  });

  it('traces a hole with the opposite winding', () => {
    const mask = discMask(60);
    // Punch a hole.
    for (let y = 0; y < spec.height; y++) {
      for (let x = 0; x < spec.width; x++) {
        const wx = ((x + 0.5) / spec.width - 0.5) * 200;
        const wy = (0.5 - (y + 0.5) / spec.height) * 200;
        if (Math.hypot(wx, wy) <= 25) mask.data[y * spec.width + x] = 0;
      }
    }
    const rings = traceRings(spec, mask);
    expect(rings.length).toBe(2);
    const areas = rings.map(signedArea).sort((a, b) => a - b);
    expect(areas[0]).toBeLessThan(0);
    expect(areas[1]).toBeGreaterThan(0);
  });

  it('traces two separate blobs as two rings', () => {
    const mask = discMask(20, -50, 0);
    discMask(20, 50, 0, mask);
    expect(traceRings(spec, mask).length).toBe(2);
  });

  it('closes shapes that run off the edge of the grid', () => {
    const mask = createMask(spec.width, spec.height);
    for (let y = 0; y < spec.height; y++) {
      for (let x = 0; x < spec.width / 2; x++) mask.data[y * spec.width + x] = 1;
    }
    const rings = traceRings(spec, mask);
    expect(rings.length).toBe(1);
    const ring = rings[0];
    if (!ring) return;
    expect(signedArea(ring)).toBeGreaterThan(0);
    expect(area(ring)).toBeGreaterThan(200 * 100 * 0.9);
  });

  it('returns nothing for an empty mask', () => {
    expect(traceRings(spec, createMask(spec.width, spec.height))).toEqual([]);
  });
});

describe('refineRing', () => {
  it('removes the pixel staircase from a traced circle', () => {
    const rings = traceRings(spec, discMask(50));
    const raw = rings[0];
    expect(raw).toBeDefined();
    if (!raw) return;
    const refined = refineRing(raw, defaultContourOptions(spec));
    expect(refined.length).toBeLessThan(raw.length);
    // Turning angles should be small and even — no 90° pixel corners left.
    let sharp = 0;
    for (let i = 0; i < refined.length; i++) {
      const a = refined[(i - 1 + refined.length) % refined.length];
      const b = refined[i];
      const c = refined[(i + 1) % refined.length];
      if (!a || !b || !c) continue;
      const angle = Math.abs(
        Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(b.y - a.y, b.x - a.x),
      );
      const turn = Math.min(angle, 2 * Math.PI - angle);
      if (turn > Math.PI / 4) sharp++;
    }
    expect(sharp).toBe(0);
  });

  it('keeps the enclosed area within a few percent', () => {
    const rings = traceRings(spec, discMask(50));
    const raw = rings[0];
    if (!raw) return;
    expect(area(refineRing(raw, defaultContourOptions(spec))) / area(raw)).toBeGreaterThan(0.95);
  });
});

describe('maskToContours', () => {
  it('nests a hole inside its parent outer ring', () => {
    const mask = discMask(60);
    for (let y = 0; y < spec.height; y++) {
      for (let x = 0; x < spec.width; x++) {
        const wx = ((x + 0.5) / spec.width - 0.5) * 200;
        const wy = (0.5 - (y + 0.5) / spec.height) * 200;
        if (Math.hypot(wx, wy) <= 25) mask.data[y * spec.width + x] = 0;
      }
    }
    const contours = maskToContours(spec, mask);
    expect(contours.length).toBe(1);
    const c = contours[0];
    if (!c) return;
    expect(c.holes.length).toBe(1);
    const hole = c.holes[0];
    if (!hole) return;
    const probe = hole[0];
    if (!probe) return;
    expect(pointInRing(c.outer, probe)).toBe(true);
  });

  it('sorts outers largest first', () => {
    const mask = discMask(40, -55, 0);
    discMask(15, 55, 0, mask);
    const contours = maskToContours(spec, mask);
    expect(contours.length).toBe(2);
    const first = contours[0];
    const second = contours[1];
    if (!first || !second) return;
    expect(area(first.outer)).toBeGreaterThan(area(second.outer));
  });

  it('drops rings below the minimum area', () => {
    const mask = discMask(40, -55, 0);
    discMask(3, 55, 0, mask);
    expect(maskToContours(spec, mask, { minAreaMm2: 500 }).length).toBe(1);
  });
});

describe('largestRing', () => {
  it('round-trips through rasterisation within a few percent', () => {
    const original = discMask(50);
    const ring = largestRing(spec, original);
    expect(ring).not.toBeNull();
    if (!ring) return;
    const back = ringToMask(spec, ring);
    const before = countTrue(original);
    const after = countTrue(back);
    expect(after / before).toBeGreaterThan(0.95);
    expect(after / before).toBeLessThan(1.05);
  });

  it('returns null for an empty mask', () => {
    expect(largestRing(spec, createMask(spec.width, spec.height))).toBeNull();
  });
});
