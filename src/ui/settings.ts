/**
 * Everything the user can set, in one flat record with defaults taken from
 * the core so the UI and the solver cannot disagree on a starting point.
 */

import {
  DEFAULT_EMITTER_AXIAL_MM,
  DEFAULT_EMITTER_LATERAL_MM,
  DEFAULT_GLASS_DIAMETER_MM,
  DEFAULT_LAMP_HEIGHT_MM,
} from '../core/scene';
import { DEFAULT_CLUSTER_SIZE, DEFAULT_GAP_MM, DEFAULT_PIECES } from '../core/solve';

/** Mirrors the core's `TileStyle`; kept local so the UI compiles without mosaic internals. */
export type TileStyleSetting = 'shards' | 'masonry';

export interface Settings {
  readonly pieces: number;
  readonly clusterSize: number;
  readonly seed: number;
  readonly boardLongMm: number;
  readonly threshold: number;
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
  threshold: 128,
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
  'threshold',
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
