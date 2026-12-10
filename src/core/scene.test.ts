import { describe, expect, it } from 'vitest';
import {
  defaultScene,
  emitterSamples,
  glassClearHeight,
  keepOutRadius,
  penumbraMm,
  validateScene,
} from './scene';

describe('scene', () => {
  it('builds a valid default scene of the requested aspect', () => {
    const s = defaultScene(2, 400);
    expect(s.board).toEqual({ width: 400, height: 200 });
    expect(s.lamp.heightMm).toBe(40);
    expect(s.lamp.glassDiameterMm).toBe(45);
    expect(validateScene(s)).toEqual([]);
    expect(defaultScene(0.5, 300).board).toEqual({ width: 150, height: 300 });
  });

  it('rejects a lamp off the board and a negative emitter', () => {
    const s = defaultScene(1);
    expect(validateScene({ ...s, lamp: { ...s.lamp, x: 500 } })).not.toEqual([]);
    expect(validateScene({ ...s, lamp: { ...s.lamp, emitterAxialMm: -1 } })).not.toEqual([]);
  });

  it('keeps every solid at least 6 mm from the glass sphere', () => {
    const s = defaultScene(1);
    const rg = keepOutRadius(s);
    expect(rg).toBeCloseTo(28.5);
    expect(glassClearHeight(s, rg + 0.1)).toBe(Number.POSITIVE_INFINITY);
    for (const r of [0, 5, 15, 25, 28]) {
      const h = glassClearHeight(s, r);
      expect(Math.hypot(r, s.lamp.heightMm - h)).toBeGreaterThanOrEqual(rg - 1e-9);
    }
  });

  it('samples the emitter ellipsoid deterministically and in 3D', () => {
    const s = defaultScene(1);
    const a = emitterSamples(s, 32);
    expect(a).toHaveLength(32);
    expect(emitterSamples(s, 32)).toEqual(a);
    for (const p of a) {
      const u = (p.x - s.lamp.x) / 4;
      const v = (p.y - s.lamp.y) / 4;
      const w = (p.z - s.lamp.heightMm) / 2;
      expect(u * u + v * v + w * w).toBeLessThanOrEqual(1 + 1e-9);
    }
    expect(new Set(a.map((p) => p.z.toFixed(3))).size).toBeGreaterThan(8);
    const point = { ...s, lamp: { ...s.lamp, emitterLateralMm: 0, emitterAxialMm: 0 } };
    expect(emitterSamples(point, 32)).toEqual([{ x: 0, y: 0, z: 40 }]);
  });

  it('computes the amendment-4 penumbra', () => {
    const s = defaultScene(1);
    // 8·(1/0.55 − 1) + 4·150·0.45/(0.55·40)
    expect(penumbraMm(s, 0.55, 150)).toBeCloseTo(8 * (1 / 0.55 - 1) + (4 * 150 * 0.45) / 22, 9);
  });
});
