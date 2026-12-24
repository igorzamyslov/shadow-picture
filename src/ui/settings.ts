/**
 * Everything the user can set, in one flat record with defaults taken from
 * the core so the UI and the solver cannot disagree on a starting point. How
 * a picture is read (its threshold, say) is not here but on the picture.
 */

import {
  DEFAULT_EMITTER_AXIAL_MM,
  DEFAULT_EMITTER_LATERAL_MM,
  DEFAULT_GLASS_DIAMETER_MM,
  DEFAULT_LAMP_HEIGHT_MM,
  defaultScene,
} from '../core/scene';
import { DEFAULT_CLUSTER_SIZE, DEFAULT_GAP_MM, DEFAULT_PIECES } from '../core/solve';
import { type Scene } from '../core/types';

/** Mirrors the core's `TileStyle`; kept local so the UI compiles without mosaic internals. */
export type TileStyleSetting = 'shards' | 'masonry';

export interface Settings {
  readonly pieces: number;
  readonly clusterSize: number;
  readonly seed: number;
  readonly boardLongMm: number;
  readonly lampHeightMm: number;
  readonly emitterLateralMm: number;
  readonly emitterAxialMm: number;
  readonly glassDiameterMm: number;
  readonly gapMm: number;
  readonly tileStyle: TileStyleSetting;
  readonly autoLamp: boolean;
  readonly lampX: number;
  readonly lampY: number;
}

export const DEFAULT_SETTINGS: Settings = {
  pieces: DEFAULT_PIECES,
  clusterSize: DEFAULT_CLUSTER_SIZE,
  seed: 1,
  boardLongMm: 400,
  lampHeightMm: DEFAULT_LAMP_HEIGHT_MM,
  emitterLateralMm: DEFAULT_EMITTER_LATERAL_MM,
  emitterAxialMm: DEFAULT_EMITTER_AXIAL_MM,
  glassDiameterMm: DEFAULT_GLASS_DIAMETER_MM,
  gapMm: DEFAULT_GAP_MM,
  tileStyle: 'shards',
  autoLamp: true,
  lampX: 0,
  lampY: 0,
};

/** Gnomon (spec amendment 8): a 25 mm post at 40 mm from the axis. */
export const GNOMON_HEIGHT_MM = 25;
export const GNOMON_RADIUS_MM = 40;
/** Above about this height the shadow's tip hardly moves with the lamp, so it says little of it. */
export const GNOMON_BEST_MM = 60;

/**
 * Lamp height from the measured distance R (axis to the tip of the gnomon's
 * shadow): similar triangles give `Lz = h·R/(R − r)`. Null when R cannot be
 * a real measurement (the tip can never fall inside the post).
 */
export function lampHeightFromGnomon(shadowTipMm: number): number | null {
  if (!(shadowTipMm > GNOMON_RADIUS_MM)) return null;
  return (GNOMON_HEIGHT_MM * shadowTipMm) / (shadowTipMm - GNOMON_RADIUS_MM);
}

/**
 * The settings under "More options", in their order there: what "<n> changed" counts and what
 * "Reset all" puts back. The rail's own sliders and Shuffle are not among them.
 */
export const MORE_OPTIONS: readonly (keyof Settings)[] = [
  'boardLongMm',
  'gapMm',
  'tileStyle',
  'lampHeightMm',
  'glassDiameterMm',
  'emitterLateralMm',
  'emitterAxialMm',
  'autoLamp',
];

/** How many of `keys` differ from their defaults. */
export function changedCount(
  settings: Settings,
  keys: readonly (keyof Settings)[] = MORE_OPTIONS,
): number {
  return keys.filter((k) => settings[k] !== DEFAULT_SETTINGS[k]).length;
}

/** `settings` with `keys` back at their defaults. */
export function resetKeys(
  settings: Settings,
  keys: readonly (keyof Settings)[] = MORE_OPTIONS,
): Settings {
  const out: Record<string, unknown> = { ...settings };
  for (const k of keys) out[k] = DEFAULT_SETTINGS[k];
  return out as unknown as Settings;
}

/** The board and lamp the settings describe, for a picture of this aspect (width / height). */
export function sceneOf(settings: Omit<Settings, 'seed'>, aspect = 1): Scene {
  const base = defaultScene(aspect, settings.boardLongMm);
  // A lamp placed on a larger board stays at the edge of this one; the fields show it there.
  const onBoard = (v: number, side: number): number => {
    const half = Math.floor(side / 2);
    return Math.max(-half, Math.min(half, v));
  };
  return {
    board: base.board,
    lamp: {
      x: onBoard(settings.lampX, base.board.width),
      y: onBoard(settings.lampY, base.board.height),
      heightMm: settings.lampHeightMm,
      glassDiameterMm: settings.glassDiameterMm,
      emitterLateralMm: settings.emitterLateralMm,
      emitterAxialMm: settings.emitterAxialMm,
    },
  };
}
