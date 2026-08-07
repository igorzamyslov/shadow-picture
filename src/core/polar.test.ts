import { describe, it, expect } from 'vitest';
import { decomposePolar, sectorMidAngle, sectorRing, segmentsForArc } from './polar';
import { area, pointInRing, signedArea } from './polygon';
import { type GridSpec, type Mask, createMask, gridForWall } from './raster';

const spec: GridSpec = gridForWall({ width: 400, height: 400 }, 200);
const axis = { x: 0, y: 0 };

function fill(predicate: (x: number, y: number) => boolean): Mask {
  const mask = createMask(spec.width, spec.height);
  for (let py = 0; py < spec.height; py++) {
    for (let px = 0; px < spec.width; px++) {
      const x = ((px + 0.5) / spec.width - 0.5) * 400;
      const y = (0.5 - (py + 0.5) / spec.height) * 400;
      if (predicate(x, y)) mask.data[py * spec.width + px] = 1;
    }
  }
  return mask;
}

const disc = (radius: number): Mask => fill((x, y) => Math.hypot(x, y) <= radius);
const annulus = (inner: number, outer: number): Mask =>
  fill((x, y) => {
    const r = Math.hypot(x, y);
    return r >= inner && r <= outer;
  });

describe('decomposePolar', () => {
  it('turns a disc centred on the axis into runs starting at zero', () => {
    const sectors = decomposePolar(spec, disc(120), axis, { angularBins: 36 });
    expect(sectors.length).toBeGreaterThan(0);
    for (const s of sectors) {
      expect(s.innerRadius).toBeLessThan(5);
      expect(s.outerRadius).toBeGreaterThan(110);
      expect(s.outerRadius).toBeLessThan(130);
    }
  });

  it('finds the inner edge of an annulus', () => {
    const sectors = decomposePolar(spec, annulus(60, 140), axis, { angularBins: 36 });
    expect(sectors.length).toBeGreaterThan(0);
    for (const s of sectors) {
      expect(s.innerRadius).toBeGreaterThan(50);
      expect(s.innerRadius).toBeLessThan(70);
      expect(s.outerRadius).toBeGreaterThan(130);
    }
  });

  it('merges neighbouring bins that want the same run', () => {
    // A circle is the same at every angle, so with a wide merge cap it should
    // collapse to a handful of arcs rather than one per bin.
    const sectors = decomposePolar(spec, disc(120), axis, {
      angularBins: 120,
      maxSectorRadians: Math.PI / 2,
    });
    expect(sectors.length).toBeLessThan(12);
  });

  it('merges less when the cap is tighter', () => {
    const wide = decomposePolar(spec, disc(120), axis, {
      angularBins: 120,
      maxSectorRadians: Math.PI / 2,
    });
    const narrow = decomposePolar(spec, disc(120), axis, {
      angularBins: 120,
      maxSectorRadians: Math.PI / 20,
    });
    expect(narrow.length).toBeGreaterThan(wide.length);
  });

  it('never produces a sector wider than the cap', () => {
    const cap = Math.PI / 8;
    for (const s of decomposePolar(spec, disc(120), axis, { angularBins: 120, maxSectorRadians: cap })) {
      expect(s.thetaEnd - s.thetaStart).toBeLessThanOrEqual(cap + 1e-9);
    }
  });

  it('covers the whole turn for a shape surrounding the axis', () => {
    const sectors = decomposePolar(spec, disc(120), axis, { angularBins: 72 });
    let covered = 0;
    for (const s of sectors) covered += s.thetaEnd - s.thetaStart;
    expect(covered).toBeCloseTo(2 * Math.PI, 1);
  });

  it('splits a ray that leaves and re-enters the target into two runs', () => {
    // A disc plus a detached outer ring: each ray sees two separate runs.
    const twoBands = fill((x, y) => {
      const r = Math.hypot(x, y);
      return r <= 50 || (r >= 100 && r <= 140);
    });
    const sectors = decomposePolar(spec, twoBands, axis, { angularBins: 36 });
    const inner = sectors.filter((s) => s.outerRadius < 80);
    const outer = sectors.filter((s) => s.innerRadius > 80);
    expect(inner.length).toBeGreaterThan(0);
    expect(outer.length).toBeGreaterThan(0);
  });

  it('ignores runs shorter than the minimum', () => {
    for (const s of decomposePolar(spec, annulus(100, 106), axis, { angularBins: 36, minRunMm: 20 })) {
      expect(s.outerRadius - s.innerRadius).toBeGreaterThanOrEqual(20);
    }
  });

  it('returns nothing for an empty target', () => {
    expect(decomposePolar(spec, createMask(spec.width, spec.height), axis)).toEqual([]);
  });

  it('is deterministic', () => {
    const a = decomposePolar(spec, disc(120), axis, { angularBins: 48 });
    const b = decomposePolar(spec, disc(120), axis, { angularBins: 48 });
    expect(a).toEqual(b);
  });

  it('follows an off-axis bulb', () => {
    const offset = { x: 60, y: 0 };
    const sectors = decomposePolar(spec, disc(120), offset, { angularBins: 36 });
    // The axis is inside the disc but not at its centre, so runs must vary in
    // length with angle rather than all being the same.
    const lengths = sectors.map((s) => s.outerRadius - s.innerRadius);
    expect(Math.max(...lengths) - Math.min(...lengths)).toBeGreaterThan(20);
  });
});

describe('sectorRing', () => {
  it('winds counter-clockwise and encloses the annular area', () => {
    const ring = sectorRing(axis, 40, 60, 0, Math.PI / 4, 24);
    expect(signedArea(ring)).toBeGreaterThan(0);
    const expected = (Math.PI / 4 / 2) * (60 * 60 - 40 * 40);
    expect(area(ring) / expected).toBeGreaterThan(0.998);
    expect(area(ring) / expected).toBeLessThanOrEqual(1);
  });

  it('contains a point in the middle of the band and excludes ones outside', () => {
    const ring = sectorRing(axis, 40, 60, 0, Math.PI / 2, 32);
    const mid = { x: 50 * Math.cos(Math.PI / 4), y: 50 * Math.sin(Math.PI / 4) };
    expect(pointInRing(ring, mid)).toBe(true);
    expect(pointInRing(ring, { x: 20, y: 20 })).toBe(false);
    expect(pointInRing(ring, { x: -50, y: 0 })).toBe(false);
  });

  it('degenerates safely to a pie slice at zero inner radius', () => {
    const ring = sectorRing(axis, 0, 60, 0, Math.PI / 3, 16);
    expect(signedArea(ring)).toBeGreaterThan(0);
    // One apex vertex, not a collapsed arc: repeated identical points leave
    // zero-length edges that stall ear-clipping and hole the printed mesh.
    const apexCount = ring.filter((p) => Math.hypot(p.x, p.y) < 1e-6).length;
    expect(apexCount).toBe(1);
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      if (!a || !b) continue;
      expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeGreaterThan(1e-9);
    }
    // Chords cut inside the arc, so the polygon is a shade under the true area.
    const exact = (Math.PI / 3 / 2) * 60 * 60;
    expect(area(ring) / exact).toBeGreaterThan(0.998);
    expect(area(ring) / exact).toBeLessThanOrEqual(1);
  });
});

describe('segmentsForArc', () => {
  it('uses more segments for a longer arc', () => {
    expect(segmentsForArc(100, Math.PI)).toBeGreaterThan(segmentsForArc(10, Math.PI));
    expect(segmentsForArc(100, Math.PI)).toBeGreaterThan(segmentsForArc(100, Math.PI / 8));
  });

  it('never drops below two', () => {
    expect(segmentsForArc(0.1, 0.001)).toBeGreaterThanOrEqual(2);
  });
});

describe('sectorMidAngle', () => {
  it('is halfway across', () => {
    expect(sectorMidAngle({ thetaStart: 1, thetaEnd: 2, innerRadius: 0, outerRadius: 1 })).toBe(1.5);
  });
});
