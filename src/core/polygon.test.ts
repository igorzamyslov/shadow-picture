import { describe, it, expect } from 'vitest';
import {
  approximateMinFeature,
  area,
  bounds,
  boundsOverlap,
  centroid,
  chaikinOnce,
  decimate,
  perimeter,
  pointInRing,
  reverse,
  scaleAbout,
  signedArea,
  simplify,
  smooth,
  toCounterClockwise,
  translate,
} from './polygon';
import { type Ring, type Vec2 } from './types';

const square: Ring = [
  { x: 0, y: 0 },
  { x: 10, y: 0 },
  { x: 10, y: 10 },
  { x: 0, y: 10 },
];

function circle(radius: number, segments: number, cx = 0, cy = 0): Ring {
  const out: Vec2[] = [];
  for (let i = 0; i < segments; i++) {
    const t = (2 * Math.PI * i) / segments;
    out.push({ x: cx + radius * Math.cos(t), y: cy + radius * Math.sin(t) });
  }
  return out;
}

describe('area and winding', () => {
  it('is positive for counter-clockwise rings', () => {
    expect(signedArea(square)).toBe(100);
    expect(signedArea(reverse(square))).toBe(-100);
    expect(area(reverse(square))).toBe(100);
  });

  it('normalises winding', () => {
    expect(signedArea(toCounterClockwise(reverse(square)))).toBeGreaterThan(0);
    expect(toCounterClockwise(square)).toBe(square);
  });

  it('is zero for degenerate rings', () => {
    expect(signedArea([{ x: 0, y: 0 }, { x: 1, y: 1 }])).toBe(0);
    expect(area([])).toBe(0);
  });

  it('converges to πr² for a fine circle', () => {
    expect(area(circle(10, 512))).toBeCloseTo(Math.PI * 100, 1);
  });
});

describe('centroid', () => {
  it('finds the centre of a square', () => {
    const c = centroid(square);
    expect(c.x).toBeCloseTo(5, 9);
    expect(c.y).toBeCloseTo(5, 9);
  });

  it('is winding-independent', () => {
    const a = centroid(square);
    const b = centroid(reverse(square));
    expect(b.x).toBeCloseTo(a.x, 9);
    expect(b.y).toBeCloseTo(a.y, 9);
  });

  it('falls back to the vertex mean for a zero-area ring', () => {
    const c = centroid([{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 4, y: 0 }]);
    expect(c.x).toBeCloseTo(2, 9);
    expect(c.y).toBeCloseTo(0, 9);
  });
});

describe('bounds and perimeter', () => {
  it('bounds a square', () => {
    expect(bounds(square)).toEqual({ minX: 0, minY: 0, maxX: 10, maxY: 10 });
  });

  it('measures perimeter including the closing edge', () => {
    expect(perimeter(square)).toBeCloseTo(40, 9);
  });

  it('detects box overlap with a margin', () => {
    const a = bounds(square);
    const b = bounds(translate(square, 12, 0));
    expect(boundsOverlap(a, b)).toBe(false);
    expect(boundsOverlap(a, b, 3)).toBe(true);
  });
});

describe('transforms', () => {
  it('translates', () => {
    expect(bounds(translate(square, 5, -5))).toEqual({ minX: 5, minY: -5, maxX: 15, maxY: 5 });
  });

  it('scales about an origin, which is exactly what casting a shadow does', () => {
    const scaled = scaleAbout(square, { x: 0, y: 0 }, 3);
    expect(area(scaled)).toBeCloseTo(area(square) * 9, 9);
    expect(bounds(scaled)).toEqual({ minX: 0, minY: 0, maxX: 30, maxY: 30 });
  });

  it('leaves the origin fixed', () => {
    const scaled = scaleAbout(square, { x: 5, y: 5 }, 2);
    const c = centroid(scaled);
    expect(c.x).toBeCloseTo(5, 9);
    expect(c.y).toBeCloseTo(5, 9);
  });
});

describe('pointInRing', () => {
  it('classifies inside and outside', () => {
    expect(pointInRing(square, { x: 5, y: 5 })).toBe(true);
    expect(pointInRing(square, { x: 15, y: 5 })).toBe(false);
    expect(pointInRing(square, { x: -1, y: -1 })).toBe(false);
  });

  it('is winding-independent', () => {
    expect(pointInRing(reverse(square), { x: 5, y: 5 })).toBe(true);
  });

  it('handles a concave ring', () => {
    const u: Ring = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 7, y: 10 },
      { x: 7, y: 3 },
      { x: 3, y: 3 },
      { x: 3, y: 10 },
      { x: 0, y: 10 },
    ];
    expect(pointInRing(u, { x: 5, y: 1 })).toBe(true);
    expect(pointInRing(u, { x: 5, y: 8 })).toBe(false);
  });
});

describe('simplify', () => {
  it('removes collinear filler vertices', () => {
    const dense: Ring = [
      { x: 0, y: 0 }, { x: 2, y: 0 }, { x: 4, y: 0 }, { x: 6, y: 0 }, { x: 8, y: 0 },
      { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 5, y: 10 }, { x: 0, y: 10 },
    ];
    const out = simplify(dense, 0.01);
    expect(out.length).toBeLessThan(dense.length);
    expect(area(out)).toBeCloseTo(area(dense), 6);
  });

  it('preserves a shape within tolerance', () => {
    const c = circle(50, 256);
    const out = simplify(c, 0.5);
    expect(out.length).toBeLessThan(c.length / 4);
    // Cutting corners at 0.5 mm on a 50 mm circle loses well under 1 % of area.
    expect(area(out) / area(c)).toBeGreaterThan(0.99);
    expect(area(out) / area(c)).toBeLessThanOrEqual(1);
  });

  it('is a no-op below four vertices or at zero tolerance', () => {
    const tri: Ring = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }];
    expect(simplify(tri, 1)).toBe(tri);
    expect(simplify(square, 0)).toBe(square);
  });

  it('does not depend on where the vertex list starts', () => {
    const c = circle(50, 64);
    const rotated: Ring = [...c.slice(17), ...c.slice(0, 17)];
    expect(simplify(rotated, 1).length).toBe(simplify(c, 1).length);
  });
});

describe('smoothing', () => {
  it('doubles the vertex count each Chaikin round', () => {
    expect(chaikinOnce(square).length).toBe(8);
    expect(smooth(square, 3).length).toBe(32);
  });

  it('shrinks a square slightly toward its inscribed shape but keeps the centre', () => {
    const s = smooth(square, 4);
    const c = centroid(s);
    expect(c.x).toBeCloseTo(5, 3);
    expect(c.y).toBeCloseTo(5, 3);
    expect(area(s)).toBeLessThan(area(square));
    expect(area(s)).toBeGreaterThan(area(square) * 0.8);
  });

  it('rounds off corners — the point of using it', () => {
    const s = smooth(square, 3);
    // No vertex should still sit on the original sharp corner.
    for (const p of s) {
      expect(Math.hypot(p.x, p.y)).toBeGreaterThan(0.3);
    }
  });
});

describe('decimate', () => {
  it('thins dense vertices while keeping the ring closed', () => {
    const c = circle(50, 512);
    const out = decimate(c, 5);
    expect(out.length).toBeLessThan(c.length);
    expect(out.length).toBeGreaterThanOrEqual(3);
    expect(area(out)).toBeCloseTo(area(c), -2);
  });

  it('never drops below three vertices', () => {
    expect(decimate(square, 1000).length).toBeGreaterThanOrEqual(3);
  });
});

describe('approximateMinFeature', () => {
  it('reports roughly the inscribed diameter of a square', () => {
    expect(approximateMinFeature(square)).toBeCloseTo(10, 6);
  });

  it('is small for a sliver', () => {
    const sliver: Ring = [
      { x: 0, y: 0 },
      { x: 40, y: 0 },
      { x: 40, y: 1 },
      { x: 0, y: 1 },
    ];
    expect(approximateMinFeature(sliver)).toBeCloseTo(1, 6);
  });
});
