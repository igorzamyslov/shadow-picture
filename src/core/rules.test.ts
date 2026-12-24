import { describe, expect, it } from 'vitest';
import { buildRuleViolations, localWidthExcess } from './rules';
import { defaultScene } from './scene';
import { type Piece, type PolarProfile, type Ring, type TopPlane } from './types';

/** A wide target all round, so the cone is never the binding cap here. */
const profile: PolarProfile = {
  bins: 720,
  center: { x: 0, y: 0 },
  runs: Array.from({ length: 720 }, () => [{ a: 0, b: 400 }]),
};
const scene = defaultScene(1, 400);
const flat = (z0: number): TopPlane => ({ z0, gx: 0, gy: 0 });
const tile = (footprint: Ring, plane: TopPlane): Piece => ({
  id: 1,
  footprint,
  role: 'tile',
  plane,
  minHeightMm: 1.5,
});

/** An L: a 30 × 30 body on the left with a `w`-wide arm reaching right to x = 60 + 30·long. */
function ell(w: number, long: number): Ring {
  const x0 = 60;
  return [
    { x: x0, y: 0 },
    { x: x0 + 30 + 30 * long, y: 0 },
    { x: x0 + 30 + 30 * long, y: w },
    { x: x0 + 30, y: w },
    { x: x0 + 30, y: 30 },
    { x: x0, y: 30 },
  ];
}

describe('h ≤ 3w for non-convex tiles, judged where the height is', () => {
  it('fails a long thin arm as tall as the body', () => {
    // 4 mm arm, 60 mm long, 20 mm tall: a fin, whatever the body's width.
    const piece = tile(ell(4, 2), flat(20));
    expect(localWidthExcess(scene, profile, piece).excess).toBeGreaterThan(5);
    expect(buildRuleViolations(scene, profile, piece).join(' ')).toContain('local width');
  });

  it('passes the same arm when it is low', () => {
    const piece = tile(ell(4, 2), flat(11));
    expect(localWidthExcess(scene, profile, piece).excess).toBeLessThanOrEqual(0);
    expect(buildRuleViolations(scene, profile, piece)).toEqual([]);
  });

  it('passes a stub shorter than it is tall, braced by the body', () => {
    // 8 mm wide, 6 mm long stub beside a 30 mm body, all 20 mm tall.
    const ring: Ring = [
      { x: 60, y: 0 },
      { x: 96, y: 0 },
      { x: 96, y: 8 },
      { x: 90, y: 8 },
      { x: 90, y: 30 },
      { x: 60, y: 30 },
    ];
    expect(localWidthExcess(scene, profile, tile(ring, flat(20))).excess).toBeLessThanOrEqual(0);
  });

  it('does not treat a sharp corner of a nearly convex tile as a fin', () => {
    // A 25° wedge with a small bite out of its back edge.
    const ring: Ring = [
      { x: 60, y: 0 },
      { x: 120, y: 0 },
      { x: 60, y: 28 },
      { x: 60, y: 16 },
      { x: 63, y: 14 },
      { x: 60, y: 12 },
    ];
    expect(localWidthExcess(scene, profile, tile(ring, flat(15))).excess).toBeLessThanOrEqual(0);
  });

  it('fails a thin neck between two wide parts, which the inscribed circle misses', () => {
    const ring: Ring = [
      { x: 60, y: 0 },
      { x: 85, y: 0 },
      { x: 85, y: 11 },
      { x: 135, y: 11 },
      { x: 135, y: 0 },
      { x: 160, y: 0 },
      { x: 160, y: 25 },
      { x: 135, y: 25 },
      { x: 135, y: 14 },
      { x: 85, y: 14 },
      { x: 85, y: 25 },
      { x: 60, y: 25 },
    ];
    expect(localWidthExcess(scene, profile, tile(ring, flat(20))).widthMm).toBeLessThan(4);
  });
});
