import { describe, expect, it } from 'vitest';
import { validateScene } from '../core/scene';
import {
  type LampFields,
  type LampProblem,
  lampFits as settingsFit,
  lampOf,
  lampProblems as problemsOf,
} from './lampRules';
import { DEFAULT_SETTINGS, sceneOf } from './settings';

const DEFAULT_LAMP = lampOf(DEFAULT_SETTINGS);
const lamp = (p: Partial<LampFields>): LampFields => ({ ...DEFAULT_LAMP, ...p });
const lampFits = (l: LampFields): boolean => settingsFit({ ...DEFAULT_SETTINGS, ...l });
const lampProblems = (l: LampFields): LampProblem[] =>
  problemsOf(sceneOf({ ...DEFAULT_SETTINGS, ...l }));

const solves = (l: LampFields): boolean =>
  validateScene(sceneOf({ ...DEFAULT_SETTINGS, ...l })).length === 0;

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

  it('gives glass too small for any glowing part the usual size', () => {
    const [problem] = lampProblems(lamp({ glassDiameterMm: 5 }));
    expect(problem?.fix.patch).toMatchObject({ glassDiameterMm: DEFAULT_LAMP.glassDiameterMm });
  });

  it('finds every lamp the fields allow that the core refuses, and its fixes always pass', () => {
    for (const lampHeightMm of [12, 20, 25, 40, 60, 200]) {
      for (const glassDiameterMm of [10, 12.5, 45, 80, 95, 150]) {
        const l = { autoHeight: false, lampHeightMm, glassDiameterMm };
        const problems = lampProblems(l);
        if (!solves(l)) expect(problems.length, JSON.stringify(l)).toBeGreaterThan(0);
        const fixed = problems.reduce<LampFields>((f, p) => ({ ...f, ...p.fix.patch }), l);
        expect(lampFits(fixed) && solves(fixed), JSON.stringify(l)).toBe(true);
      }
    }
  });
});
