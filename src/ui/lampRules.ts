/**
 * Whether the lamp's fields go together, and the change that makes them. Each field is inside its
 * own range, but some combinations put the glass against the board or the glow outside the glass,
 * and then no solve can run.
 *
 * To be replaced by the core's `sceneProblems(scene)` (docs/plan/round-3.md, "Shared contracts"):
 * until then the yes or no is `validateScene`'s, and only the arithmetic of the fix lives here.
 */

import {
  GLASS_CLEARANCE_MM,
  LAMP_HEADROOM_MM,
  MIN_PIECE_HEIGHT_MM,
  SOCKET_KEEP_OUT_MM,
  defaultScene,
  validateScene,
} from '../core/scene';
import { type Settings } from './settings';

export const LAMP_KEYS = [
  'lampHeightMm',
  'glassDiameterMm',
  'emitterLateralMm',
  'emitterAxialMm',
] as const satisfies readonly (keyof Settings)[];

export type LampFields = Pick<Settings, (typeof LAMP_KEYS)[number]>;

export interface LampProblem {
  readonly code: 'lamp-too-low' | 'glow-too-wide' | 'glow-too-tall';
  /** What is wrong, as one sentence with the number that would do. */
  readonly text: string;
  readonly fix: { readonly label: string; readonly patch: Partial<LampFields> };
}

/**
 * The lowest light that leaves room for the shortest block under the clearance round the glass:
 * the clearance sphere may dip below that height only inside the socket's hole.
 */
function lowestLight(glassDiameterMm: number): number {
  const keepOut = glassDiameterMm / 2 + GLASS_CLEARANCE_MM;
  const overSocket = Math.sqrt(Math.max(0, keepOut ** 2 - SOCKET_KEEP_OUT_MM ** 2));
  return Math.max(LAMP_HEADROOM_MM, overSocket) + MIN_PIECE_HEIGHT_MM;
}

/** `lowestLight` in whole millimetres, rounded up so that the suggested height always passes. */
export function suggestedLampHeight(glassDiameterMm: number): number {
  const lowest = lowestLight(glassDiameterMm);
  const up = Math.ceil(lowest);
  // The headroom rule asks for more than its limit, not for the limit itself.
  return up > lowest ? up : up + 1;
}

/** "a 45 mm bulb", "an 80 mm bulb": the article follows the number as it is said. */
function article(n: number): string {
  const whole = String(Math.trunc(n));
  return whole.startsWith('8') || whole === '11' || whole === '18' ? 'An' : 'A';
}

const short = (v: number): string => String(Math.round(v * 100) / 100);

export function lampProblems(lamp: LampFields): LampProblem[] {
  const { lampHeightMm, glassDiameterMm, emitterLateralMm, emitterAxialMm } = lamp;
  const out: LampProblem[] = [];
  if (lampHeightMm < lowestLight(glassDiameterMm)) {
    const height = suggestedLampHeight(glassDiameterMm);
    out.push({
      code: 'lamp-too-low',
      text: `${article(glassDiameterMm)} ${short(glassDiameterMm)} mm bulb needs the light at least ${String(height)} mm up.`,
      fix: { label: `Set height to ${String(height)} mm`, patch: { lampHeightMm: height } },
    });
  }
  const glass = short(glassDiameterMm);
  if (emitterLateralMm > glassDiameterMm) {
    out.push({
      code: 'glow-too-wide',
      text: `The glow can't be wider than the glass, which is ${glass} mm.`,
      fix: { label: `Set glow width to ${glass} mm`, patch: { emitterLateralMm: glassDiameterMm } },
    });
  }
  if (emitterAxialMm > glassDiameterMm) {
    out.push({
      code: 'glow-too-tall',
      text: `The glow can't be taller than the glass, which is ${glass} mm.`,
      fix: { label: `Set glow height to ${glass} mm`, patch: { emitterAxialMm: glassDiameterMm } },
    });
  }
  return out;
}

/** Whether a solve can run with this lamp, on a board of any size. */
export function lampFits(lamp: LampFields): boolean {
  if (lampProblems(lamp).length > 0) return false;
  const base = defaultScene(1);
  const { lampHeightMm: heightMm, glassDiameterMm, emitterLateralMm, emitterAxialMm } = lamp;
  return (
    validateScene({
      ...base,
      lamp: { ...base.lamp, heightMm, glassDiameterMm, emitterLateralMm, emitterAxialMm },
    }).length === 0
  );
}

/** Only the lamp's fields of a settings record. */
export function lampOf(settings: LampFields): LampFields {
  const { lampHeightMm, glassDiameterMm, emitterLateralMm, emitterAxialMm } = settings;
  return { lampHeightMm, glassDiameterMm, emitterLateralMm, emitterAxialMm };
}
