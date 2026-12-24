import { describe, it, expect } from 'vitest';
import {
  area,
  bounds,
  boundsOverlap,
  centroid,
  chaikinOnce,
  convexHull,
  convexInradius,
  inradius,
  insetConvex,
  isConvex,
  minWidth,
  ringDistance,
  perimeter,
  pointInRing,
  reverse,
  signedArea,
  simplify,
  smooth,
  toCounterClockwise,
} from './polygon';
import { mulberry32, uniform } from './random';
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
    expect(
      signedArea([
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ]),
    ).toBe(0);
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
    const c = centroid([
      { x: 0, y: 0 },
      { x: 2, y: 0 },
      { x: 4, y: 0 },
    ]);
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
    const b = bounds(square.map((p) => ({ x: p.x + 12, y: p.y })));
    expect(boundsOverlap(a, b)).toBe(false);
    expect(boundsOverlap(a, b, 3)).toBe(true);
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
      { x: 0, y: 0 },
      { x: 2, y: 0 },
      { x: 4, y: 0 },
      { x: 6, y: 0 },
      { x: 8, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 5, y: 10 },
      { x: 0, y: 10 },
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
    const tri: Ring = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 0, y: 1 },
    ];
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

describe('what holds for any polygon', () => {
  // Counted, then asserted once: a list of the seeds that broke a rule says
  // more than the first failure.
  const seeds = Array.from({ length: 300 }, (_, i) => i + 1);
  const failing = (ok: (seed: number) => boolean): number[] => seeds.filter((s) => !ok(s));
  const points = (seed: number, n = 12): Vec2[] => {
    const rng = mulberry32(seed);
    return Array.from({ length: n }, () => ({
      x: uniform(rng, -30, 30),
      y: uniform(rng, -20, 40),
    }));
  };
  const hull = (seed: number): Ring => convexHull(points(seed));
  /** Star-shaped, so simple, and mostly not convex. */
  const star = (seed: number): Ring => {
    const rng = mulberry32(seed);
    return Array.from({ length: 11 }, (_, i) => {
      const r = uniform(rng, 5, 25);
      const t = (2 * Math.PI * i) / 11;
      return { x: r * Math.cos(t), y: r * Math.sin(t) };
    });
  };

  it('reversing flips the sign of the area and keeps its size, and moves no width', () => {
    expect(
      failing(
        (s) =>
          Math.abs(signedArea(star(s)) + signedArea(reverse(star(s)))) < 1e-9 &&
          signedArea(star(s)) > 0,
      ),
    ).toEqual([]);
    expect(failing((s) => Math.abs(minWidth(hull(s)) - minWidth(reverse(hull(s)))) < 1e-9)).toEqual(
      [],
    );
  });

  it('a hull is convex, counter-clockwise and holds every point', () => {
    const inside = (h: Ring, p: Vec2): boolean =>
      pointInRing(h, p) || ringDistance(h, [p, p, p]) < 1e-9;
    expect(
      failing(
        (s) =>
          isConvex(hull(s)) &&
          signedArea(hull(s)) > 0 &&
          points(s).every((p) => inside(hull(s), p)),
      ),
    ).toEqual([]);
  });

  /** The inscribed radius, by halving on the inset that still leaves something. */
  const inscribed = (h: Ring): number => {
    let [lo, hi] = [0, 40];
    for (let k = 0; k < 40; k++) {
      const mid = (lo + hi) / 2;
      if (insetConvex(h, mid).length > 0) lo = mid;
      else hi = mid;
    }
    return lo;
  };

  it('an inset ring lies inside, no nearer the edge than asked', () => {
    let kept = 0;
    const nearest = (h: Ring, inner: Ring): number =>
      Math.min(
        ...inner.flatMap((p) => h.map((a, i) => segmentDistance(p, a, h[(i + 1) % h.length] ?? a))),
      );
    const holds = (s: number): boolean => {
      const h = hull(s);
      const inner = insetConvex(h, 2);
      if (inner.length > 0) kept++;
      return inner.length > 0
        ? area(inner) < area(h) &&
            inner.every((p) => pointInRing(h, p)) &&
            nearest(h, inner) > 2 - 1e-6
        : minWidth(h) < 8;
    };
    expect(failing(holds)).toEqual([]);
    expect(kept).toBeGreaterThan(290);
  });

  it('both searches for the inscribed circle may fall a little short, never over', () => {
    for (const search of [convexInradius, inradius]) {
      expect(failing((s) => search(hull(s)) <= inscribed(hull(s)) + 1e-6)).toEqual([]);
      expect(failing((s) => search(hull(s)) > 0.92 * inscribed(hull(s)))).toEqual([]);
    }
    expect(failing((s) => 2 * inscribed(hull(s)) <= minWidth(hull(s)) + 1e-6)).toEqual([]);
  });
});

function segmentDistance(p: Vec2, a: Vec2, b: Vec2): number {
  const l2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
  const t =
    l2 > 0
      ? Math.min(1, Math.max(0, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / l2))
      : 0;
  return Math.hypot(p.x - a.x - t * (b.x - a.x), p.y - a.y - t * (b.y - a.y));
}
