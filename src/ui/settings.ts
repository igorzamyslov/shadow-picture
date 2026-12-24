/**
 * Everything the user can set, in one flat record with defaults taken from
 * the core so the UI and the solver cannot disagree on a starting point. How
 * a picture is read (its threshold, say) is not here but on the picture.
 */

import { GAUGE_HEIGHT_MM, GAUGE_RADIUS_MM } from '../core/gauge';
import {
  DEFAULT_GAP_MM,
  USUAL_CLUSTER_POSITION,
  clusterRange,
  defaultGapFor,
  maxLampForBed,
  mosaicClusterFor,
  suggestLampHeight,
} from '../core/sizes';
import {
  DEFAULT_EMITTER_AXIAL_MM,
  DEFAULT_EMITTER_LATERAL_MM,
  DEFAULT_GLASS_DIAMETER_MM,
  DEFAULT_LAMP_HEIGHT_MM,
  SOCKET_KEEP_OUT_MM,
  defaultScene,
  minLampHeight,
} from '../core/scene';
import { DEFAULT_PIECES } from '../core/solve';
import { type PieceLimit, type Scene } from '../core/types';
import { BOARD_DEFAULT_MM } from './limits';

/** Mirrors the core's `TileStyle`; kept local so the UI compiles without mosaic internals. */
export type TileStyleSetting = 'shards' | 'masonry';

export type PaperSetting = 'a4' | 'letter';

/** A board the lamp pokes through, or a wall or ceiling with a lamp fitting on it. */
export type MountingSetting = 'board' | 'surface';

export interface Settings {
  readonly pieces: number;
  /** From the most compact (0) to the most spread (1) the picture's size allows. */
  readonly clusterPosition: number;
  readonly seed: number;
  readonly boardLongMm: number;
  readonly mounting: MountingSetting;
  /** The ceiling rose, or the lamp holder's base, across. Used on a wall or ceiling only. */
  readonly fittingMm: number;
  /** While `autoHeight` is on this follows the size (`followSize`), so it is always the height in use. */
  readonly lampHeightMm: number;
  /** The person has not said how high their light is. */
  readonly autoHeight: boolean;
  readonly emitterLateralMm: number;
  readonly emitterAxialMm: number;
  readonly glassDiameterMm: number;
  /** While `autoGap` is on this follows the size (`followSize`), so it is always the gap in use. */
  readonly gapMm: number;
  /** The person has not said how far apart the blocks should be. */
  readonly autoGap: boolean;
  readonly tileStyle: TileStyleSetting;
  readonly autoLamp: boolean;
  readonly lampX: number;
  readonly lampY: number;
  /** The printer: what it can make, as its maker states it. */
  readonly bedWidthMm: number;
  readonly bedDepthMm: number;
  readonly bedHeightMm: number;
  /** What the template is printed on. */
  readonly paper: PaperSetting;
}

export const DEFAULT_SETTINGS: Settings = {
  pieces: DEFAULT_PIECES,
  clusterPosition: USUAL_CLUSTER_POSITION,
  seed: 1,
  boardLongMm: BOARD_DEFAULT_MM,
  mounting: 'board',
  fittingMm: 2 * SOCKET_KEEP_OUT_MM,
  lampHeightMm: DEFAULT_LAMP_HEIGHT_MM,
  autoHeight: true,
  emitterLateralMm: DEFAULT_EMITTER_LATERAL_MM,
  emitterAxialMm: DEFAULT_EMITTER_AXIAL_MM,
  glassDiameterMm: DEFAULT_GLASS_DIAMETER_MM,
  gapMm: DEFAULT_GAP_MM,
  autoGap: true,
  tileStyle: 'shards',
  autoLamp: true,
  lampX: 0,
  lampY: 0,
  bedWidthMm: 220,
  bedDepthMm: 220,
  bedHeightMm: 250,
  paper: 'a4',
};

/** Common printers by the side of their bed, mm, with the height usual for that class. */
export const PRINTER_PRESETS = [
  { side: 180, height: 180 },
  { side: 220, height: 250 },
  { side: 256, height: 256 },
  { side: 300, height: 300 },
  { side: 350, height: 350 },
] as const;

const BED_KEYS = ['bedWidthMm', 'bedDepthMm', 'bedHeightMm'] as const;

type Bed = Pick<Settings, (typeof BED_KEYS)[number]>;

/**
 * The person's own machine and its paper. They belong to this browser: a kit from somebody else
 * does not replace them, and Undo, which takes back what was done to the picture, leaves them be.
 */
export type Printer = Bed & Pick<Settings, 'paper'>;
/** The rest: what Undo takes back and what opening a kit replaces. */
export type Design = Omit<Settings, keyof Printer>;

export function printerOf({ bedWidthMm, bedDepthMm, bedHeightMm, paper }: Printer): Printer {
  return { bedWidthMm, bedDepthMm, bedHeightMm, paper };
}

export function designOf({
  bedWidthMm: _width,
  bedDepthMm: _depth,
  bedHeightMm: _height,
  paper: _paper,
  ...design
}: Settings): Design {
  return design;
}

/** The design made on this printer: a light that follows the size also follows the print height. */
export function madeOn(design: Design, printer: Printer): Settings {
  return followSize({ ...design, ...printer });
}

/** Whether blocks for one printer may differ from those for the other. Paper changes no block. */
export const sameBed = (a: Bed, b: Bed): boolean => BED_KEYS.every((k) => a[k] === b[k]);

export const DEFAULT_PRINTER: Printer = printerOf(DEFAULT_SETTINGS);

/**
 * Kept free along each edge of the bed. The kit sets blocks 4 mm in from the edge, which is also
 * the room a skirt or a small brim takes, and few printers lay a clean first layer right at the
 * edge: 5 mm covers the lot with a little over.
 */
export const BED_MARGIN_MM = 5;

/** The largest block to ask for: the bed less its margin. Upwards there is nothing to keep clear of. */
export function usableBed({ bedWidthMm, bedDepthMm, bedHeightMm }: Bed): PieceLimit {
  return {
    width: bedWidthMm - 2 * BED_MARGIN_MM,
    depth: bedDepthMm - 2 * BED_MARGIN_MM,
    height: bedHeightMm,
  };
}

/** How far from the lamp's middle its holder or fitting reaches: no block stands closer. */
export const socketOf = (s: Pick<Settings, 'mounting' | 'fittingMm'>): number =>
  s.mounting === 'surface' ? s.fittingMm / 2 : SOCKET_KEEP_OUT_MM;

/**
 * How high the light should be for this size, this printer and this bulb: the core's suggestion is
 * for the usual bulb, and a larger one has to be higher to clear the blocks at all.
 */
export function suggestedHeight(
  s: Pick<
    Settings,
    keyof Bed | 'boardLongMm' | 'glassDiameterMm' | 'emitterAxialMm' | 'mounting' | 'fittingMm'
  >,
): number {
  const glow = Math.min(s.emitterAxialMm, s.glassDiameterMm);
  return Math.max(
    // A small bed makes narrow blocks, and those cannot stand as tall as a high light asks for.
    Math.min(
      suggestLampHeight(s.boardLongMm, s.bedHeightMm),
      Math.floor(maxLampForBed(usableBed(s), false)),
    ),
    Math.ceil(minLampHeight(s.glassDiameterMm, glow, socketOf(s))),
  );
}

/** Settings whose light height and gap go with the size, unless they are the person's own. */
export function followSize(s: Settings): Settings {
  const lampHeightMm = s.autoHeight ? suggestedHeight(s) : s.lampHeightMm;
  const gapMm = s.autoGap ? defaultGapFor(s.boardLongMm) : s.gapMm;
  return lampHeightMm === s.lampHeightMm && gapMm === s.gapMm ? s : { ...s, lampHeightMm, gapMm };
}

/** `s` with a change made: a height or a gap that is named is the person's from then on. */
export function changeSettings(s: Settings, patch: Partial<Settings>): Settings {
  const ownHeight = patch.lampHeightMm !== undefined && patch.autoHeight === undefined;
  const ownGap = patch.gapMm !== undefined && patch.autoGap === undefined;
  return followSize({
    ...s,
    ...patch,
    ...(ownHeight ? { autoHeight: false } : {}),
    ...(ownGap ? { autoGap: false } : {}),
  });
}

/** How far a person's own height may be from the suggestion, as a ratio, before the app speaks up. */
const FAR_OFF = 1.6;

/** The better height, when the person's own is far from it; null when there is nothing to say. */
export function betterHeight(s: Settings): number | null {
  if (s.autoHeight) return null;
  const best = suggestedHeight(s);
  const ratio = s.lampHeightMm / best;
  return ratio > FAR_OFF || ratio < 1 / FAR_OFF ? best : null;
}

/** How large the silhouette is fitted, by the size alone (`mosaicClusterFor`). */
export function silhouetteCluster(s: Omit<Settings, 'seed'>): number {
  // The outline's distance from the lamp is not known before a solve: the core's own guess.
  return mosaicClusterFor(clusterRange(sceneOf(s), 0.3 * s.boardLongMm, usableBed(s)).min);
}

/** Above about this height the shadow's tip hardly moves with the lamp, so it says little of it. */
export const GNOMON_BEST_MM = 60;

/**
 * Lamp height from the measured distance R (axis to the tip of the gnomon's
 * shadow): similar triangles give `Lz = h·R/(R − r)`. Null when R cannot be
 * a real measurement (the tip can never fall inside the post).
 */
export function lampHeightFromGnomon(shadowTipMm: number): number | null {
  if (!(shadowTipMm > GAUGE_RADIUS_MM)) return null;
  return (GAUGE_HEIGHT_MM * shadowTipMm) / (shadowTipMm - GAUGE_RADIUS_MM);
}

/**
 * The settings under "More options", in their order there: what "<n> changed" counts and what
 * "Reset all" puts back. The rail's own size, sliders and Shuffle are not among them, and nor is
 * the printer: it is a machine the person has, not a change they made.
 */
export const MORE_OPTIONS: readonly (keyof Design)[] = [
  'autoGap',
  'tileStyle',
  'autoHeight',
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
  return followSize(out as unknown as Settings);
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
      ...(settings.mounting === 'surface' ? { socketRadiusMm: socketOf(settings) } : {}),
    },
  };
}
