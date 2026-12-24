/**
 * What stops the lamp from working, in words, with the change that mends it. Each field is inside
 * its own range, but some combinations put the glass against the board or the glow outside the
 * glass, and then no solve can run. The rules and their numbers are the core's (`sceneProblems`).
 */

import { type SceneProblem, sceneProblems } from '../core/scene';
import { type Scene } from '../core/types';
import { DEFAULT_SETTINGS, type Settings, sceneOf } from './settings';
import { lengthWords } from './words';

export const LAMP_KEYS = [
  'lampHeightMm',
  'autoHeight',
  'glassDiameterMm',
  'emitterLateralMm',
  'emitterAxialMm',
] as const satisfies readonly (keyof Settings)[];

export type LampFields = Pick<Settings, (typeof LAMP_KEYS)[number]>;

export interface LampProblem {
  readonly key: string;
  /** What is wrong, as one sentence with the number that would do. */
  readonly text: string;
  readonly fix: { readonly label: string; readonly patch: Partial<Settings> };
}

/** "A 45 mm bulb", "An 80 mm bulb": the article follows the number as it is said. */
function article(n: number): string {
  const whole = String(Math.trunc(n));
  return whole.startsWith('8') || whole === '11' || whole === '18' ? 'An' : 'A';
}

const short = (v: number): string => String(Math.round(v * 100) / 100);

function wordsFor(problem: SceneProblem, { lamp }: Scene): LampProblem[] {
  const { code } = problem;
  switch (code) {
    case 'lamp-too-low': {
      const height = String(problem.minHeightMm);
      const glass = lamp.glassDiameterMm;
      return [
        {
          key: code,
          text: `${article(glass)} ${short(glass)} mm bulb needs the light at least ${height} mm up.`,
          fix: {
            label: `Set height to ${height} mm`,
            patch: { lampHeightMm: problem.minHeightMm },
          },
        },
      ];
    }
    case 'glow-too-big': {
      const max = short(problem.maxMm);
      const out: LampProblem[] = [];
      if (lamp.emitterLateralMm > problem.maxMm) {
        out.push({
          key: `${code}-width`,
          text: `The glow can't be wider than the glass, which is ${max} mm.`,
          fix: {
            label: `Set glow width to ${max} mm`,
            patch: { emitterLateralMm: problem.maxMm },
          },
        });
      }
      if (lamp.emitterAxialMm > problem.maxMm) {
        out.push({
          key: `${code}-height`,
          text: `The glow can't be taller than the glass, which is ${max} mm.`,
          fix: {
            label: `Set glow height to ${max} mm`,
            patch: { emitterAxialMm: problem.maxMm },
          },
        });
      }
      return out;
    }
    case 'lamp-off-board':
      return [
        {
          key: code,
          text: 'The lamp is not on the picture.',
          fix: {
            label: 'Move it onto the picture',
            patch: { lampX: Math.trunc(problem.x), lampY: Math.trunc(problem.y) },
          },
        },
      ];
    // The fields' own ranges keep these out; a way back all the same, in place of a dead end.
    case 'board-size':
      return [
        {
          key: code,
          text: 'The picture has no size.',
          fix: {
            label: `Make it ${lengthWords(DEFAULT_SETTINGS.boardLongMm)}`,
            patch: { boardLongMm: DEFAULT_SETTINGS.boardLongMm },
          },
        },
      ];
    case 'glass-size':
    case 'glow-negative':
      return [
        {
          key: code,
          text: 'The bulb has a size it cannot have.',
          fix: { label: 'Use the usual bulb', patch: lampOf(DEFAULT_SETTINGS) },
        },
      ];
  }
}

export function lampProblems(scene: Scene): LampProblem[] {
  return sceneProblems(scene).flatMap((p) => wordsFor(p, scene));
}

/** Whether a solve can run with these settings, on a board of any shape. */
export function lampFits(settings: Settings): boolean {
  return sceneProblems(sceneOf(settings)).length === 0;
}

/** Only the lamp's fields of a settings record. */
export function lampOf(settings: LampFields): LampFields {
  const { lampHeightMm, autoHeight, glassDiameterMm, emitterLateralMm, emitterAxialMm } = settings;
  return { lampHeightMm, autoHeight, glassDiameterMm, emitterLateralMm, emitterAxialMm };
}
