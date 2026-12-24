import { describe, expect, it } from 'vitest';
import {
  GLASS_CLEARANCE_MM,
  MIN_PIECE_HEIGHT_MM,
  SOCKET_KEEP_OUT_MM,
  defaultScene,
  glassClearHeight,
  validateScene,
} from '../core/scene';
import { RANGES, type Range } from './fieldRules';
import { type LampFields, lampFits, lampOf, lampProblems, suggestedLampHeight } from './lampRules';
import { DEFAULT_SETTINGS } from './settings';

const DEFAULT_LAMP = lampOf(DEFAULT_SETTINGS);
const lamp = (p: Partial<LampFields>): LampFields => ({ ...DEFAULT_LAMP, ...p });

function solves(l: LampFields): boolean {
  const base = defaultScene(1);
  const { lampHeightMm: heightMm, ...rest } = l;
  return validateScene({ ...base, lamp: { ...base.lamp, heightMm, ...rest } }).length === 0;
}

describe('lampProblems', () => {
  it('has none for the defaults', () => {
    expect(lampProblems(DEFAULT_LAMP)).toEqual([]);
    expect(lampFits(DEFAULT_LAMP)).toBe(true);
  });

  it('says how high an 80 mm bulb needs the light, and sets it', () => {
    const [problem] = lampProblems(lamp({ glassDiameterMm: 80 }));
    expect(problem?.text).toBe('An 80 mm bulb needs the light at least 45 mm up.');
    expect(problem?.fix).toEqual({
      label: 'Set height to 45 mm',
      patch: { lampHeightMm: 45 },
    });
  });

  it('says a or an as the number is spoken', () => {
    const text = (glassDiameterMm: number): string =>
      lampProblems(lamp({ glassDiameterMm, lampHeightMm: 1 }))[0]?.text ?? '';
    expect(text(95)).toMatch(/^A 95 mm/);
    expect(text(11)).toMatch(/^An 11 mm/);
    expect(text(18)).toMatch(/^An 18 mm/);
    expect(text(110)).toMatch(/^A 110 mm/);
  });

  it('keeps the glow inside the glass, both ways', () => {
    const problems = lampProblems(
      lamp({ glassDiameterMm: 12, emitterLateralMm: 20, emitterAxialMm: 30 }),
    );
    expect(problems.map((p) => p.code)).toEqual(['glow-too-wide', 'glow-too-tall']);
  });

  it('leaves room for the shortest block under the glass at the suggested height', () => {
    const { min, max }: Range = RANGES.glassDiameterMm;
    for (let glass = min; glass <= max; glass++) {
      const base = defaultScene(1);
      const scene = {
        ...base,
        lamp: { ...base.lamp, glassDiameterMm: glass, heightMm: suggestedLampHeight(glass) },
      };
      // Where the glass is wider than the socket's hole, right at the hole's edge.
      if (glass / 2 + GLASS_CLEARANCE_MM > SOCKET_KEEP_OUT_MM) {
        expect(glassClearHeight(scene, SOCKET_KEEP_OUT_MM)).toBeGreaterThanOrEqual(
          MIN_PIECE_HEIGHT_MM,
        );
      }
      expect(scene.lamp.heightMm).toBeLessThanOrEqual(RANGES.lampHeightMm.max);
    }
  });

  it('finds every lamp the fields allow that the core refuses, and its fixes always pass', () => {
    for (const lampHeightMm of [12, 20, 25, 40, 60, 200]) {
      for (const glassDiameterMm of [10, 12.5, 45, 80, 95, 150]) {
        for (const emitterLateralMm of [0, 8, 40]) {
          for (const emitterAxialMm of [0, 11, 40]) {
            const l = { lampHeightMm, glassDiameterMm, emitterLateralMm, emitterAxialMm };
            const problems = lampProblems(l);
            if (!solves(l)) expect(problems.length, JSON.stringify(l)).toBeGreaterThan(0);
            const fixed = problems.reduce<LampFields>((s, p) => ({ ...s, ...p.fix.patch }), l);
            expect(lampFits(fixed) && solves(fixed), JSON.stringify(l)).toBe(true);
          }
        }
      }
    }
  });
});
