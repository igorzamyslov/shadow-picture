import { describe, expect, it } from 'vitest';
import {
  LAMP_HEADROOM_MM,
  MIN_PIECE_HEIGHT_MM,
  SOCKET_KEEP_OUT_MM,
  defaultScene,
  emitterSamples,
  glassClearHeight,
  keepOutRadius,
  minLampHeight,
  penumbraMm,
  sceneProblems,
  validateScene,
} from './scene';
import { type Scene } from './types';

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

  it('leaves room under the glass for the lowest block, not just for the board', () => {
    // 24.3 to 25.5 mm used to pass, and every block by the socket then stood
    // closer than 6 mm to the glass.
    const s = defaultScene(1);
    const at = (heightMm: number): Scene => ({ ...s, lamp: { ...s.lamp, heightMm } });
    for (const h of [24.3, 25, 25.5])
      expect(sceneProblems(at(h)), String(h)).toMatchObject([
        { code: 'lamp-too-low', minHeightMm: 26 },
      ]);
    expect(sceneProblems(at(26))).toEqual([]);
    expect(glassClearHeight(at(26), SOCKET_KEEP_OUT_MM)).toBeGreaterThanOrEqual(
      MIN_PIECE_HEIGHT_MM,
    );
  });

  it('asks less height where a wide fitting keeps the blocks out from under the glass', () => {
    expect(minLampHeight(45, 4)).toBe(minLampHeight(45, 4, SOCKET_KEEP_OUT_MM));
    // Past the glass and its clearance only the headroom counts.
    expect(minLampHeight(45, 4, 40)).toBe(MIN_PIECE_HEIGHT_MM + LAMP_HEADROOM_MM);
    const s = defaultScene(1);
    const wide: Scene = { ...s, lamp: { ...s.lamp, heightMm: 24, socketRadiusMm: 25 } };
    expect(sceneProblems(wide)).toEqual([]);
    expect(sceneProblems({ ...s, lamp: { ...s.lamp, heightMm: 24 } })).not.toEqual([]);
  });

  it('offers fixes that pass when applied, over the whole range of lamps', () => {
    const s = defaultScene(1);
    let fixed = 0;
    for (const glassDiameterMm of [10, 23, 45, 45.5, 80, 150, 300]) {
      for (const emitterAxialMm of [0, 4, 10]) {
        for (const heightMm of [1, 9.6, 12, 20, 24.3, 40, 79.9]) {
          const lamp = {
            ...s.lamp,
            glassDiameterMm,
            emitterAxialMm,
            heightMm,
            emitterLateralMm: 4,
          };
          for (const p of sceneProblems({ ...s, lamp })) {
            if (p.code !== 'lamp-too-low') throw new Error(p.code);
            fixed++;
            expect(Number.isInteger(p.minHeightMm)).toBe(true);
            expect(sceneProblems({ ...s, lamp: { ...lamp, heightMm: p.minHeightMm } })).toEqual([]);
            // Rounded up, not padded.
            expect(p.minHeightMm - minLampHeight(glassDiameterMm, emitterAxialMm)).toBeLessThan(1);
            if (p.maxGlassMm === undefined) continue;
            expect(
              sceneProblems({
                ...s,
                lamp: { ...lamp, glassDiameterMm: p.maxGlassMm, emitterLateralMm: 0 },
              }),
            ).toEqual([]);
          }
        }
      }
    }
    expect(fixed).toBeGreaterThan(40);
  });

  it('keeps a tall glow out of the board', () => {
    const s = defaultScene(1);
    const lamp = { ...s.lamp, glassDiameterMm: 22, emitterAxialMm: 22, heightMm: 10 };
    expect(sceneProblems({ ...s, lamp })).toMatchObject([
      { code: 'lamp-too-low', minHeightMm: 13 },
    ]);
  });

  it('names every other problem, with the value that answers it', () => {
    const s = defaultScene(1);
    const codes = (scene: Scene): string[] => sceneProblems(scene).map((p) => p.code);
    expect(sceneProblems({ ...s, lamp: { ...s.lamp, x: 500, y: -3 } })).toEqual([
      { code: 'lamp-off-board', x: 200, y: -3 },
    ]);
    expect(codes({ ...s, lamp: { ...s.lamp, x: Number.NaN } })).toEqual(['lamp-off-board']);
    expect(codes({ ...s, board: { width: 0, height: 400 } })).toEqual(['board-size']);
    expect(codes({ ...s, board: { width: Number.POSITIVE_INFINITY, height: 400 } })).toEqual([
      'board-size',
    ]);
    expect(codes({ ...s, lamp: { ...s.lamp, glassDiameterMm: Number.NaN } })).toEqual([
      'glass-size',
    ]);
    expect(codes({ ...s, lamp: { ...s.lamp, heightMm: Number.NaN } })).toEqual(['lamp-too-low']);
    expect(codes({ ...s, lamp: { ...s.lamp, emitterLateralMm: -1 } })).toEqual(['glow-negative']);
    expect(sceneProblems({ ...s, lamp: { ...s.lamp, emitterAxialMm: 60 } })).toEqual([
      { code: 'glow-too-big', maxMm: 45 },
    ]);
    // Every problem has words too.
    expect(validateScene({ ...s, lamp: { ...s.lamp, x: 500, heightMm: 5 } })).toHaveLength(2);
  });
});
