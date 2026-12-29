/**
 * Everything the user can set, in one flat record with defaults taken from
 * the core so the UI and the solver cannot disagree on a starting point. How
 * a picture is read (its threshold, say) is not here but on the picture.
 */

import {
  DEFAULT_EMITTER_AXIAL_MM,
  DEFAULT_GLASS_DIAMETER_MM,
  DEFAULT_LAMP_HEIGHT_MM,
  SOCKET_KEEP_OUT_MM,
  defaultScene,
  minLampHeight,
} from '../core/scene';
import { clusterRange, maxLampForBed, mosaicClusterFor, suggestLampHeight } from '../core/sizes';
import { DEFAULT_PIECES } from '../core/solve';
import { type PieceLimit, type Scene, type Vec2 } from '../core/types';
import { BOARD_DEFAULT_MM } from './limits';

/** What puts the blocks in their places: a printed base, stencils, or the paper template. */
export type PlacingSetting = 'base' | 'stencil' | 'paper';

export interface Settings {
  readonly pieces: number;
  /** Which cut of the blocks. Nothing on screen sets it: a kit made when something did keeps its own. */
  readonly seed: number;
  readonly boardLongMm: number;
  /** What the lamp is mounted with, across: a bulb socket in a board's hole, or a ceiling rose. */
  readonly fittingMm: number;
  /** While `autoHeight` is on this follows the size (`followSize`), so it is always the height in use. */
  readonly lampHeightMm: number;
  /** The person has not said how high their light is. */
  readonly autoHeight: boolean;
  readonly glassDiameterMm: number;
  /** Changes what the kit holds, and no block. */
  readonly placing: PlacingSetting;
  readonly autoLamp: boolean;
  /** The lamp's place in the picture while `autoLamp` is off, mm from its centre. */
  readonly lampX: number;
  readonly lampY: number;
  /** The most the silhouette may be across, along its longer side; 0 lets the app choose. */
  readonly silhouetteMaxMm: number;
  readonly autoSilhouetteLamp: boolean;
  /**
   * Where in the silhouette's picture the lamp stands while `autoSilhouetteLamp` is off, from its
   * middle, in percent of its width and height; y is up.
   */
  readonly silhouetteLampX: number;
  readonly silhouetteLampY: number;
  /** The printer: what it can make, as its maker states it. */
  readonly bedWidthMm: number;
  readonly bedDepthMm: number;
  readonly bedHeightMm: number;
}

export const DEFAULT_SETTINGS: Settings = {
  pieces: DEFAULT_PIECES,
  seed: 1,
  boardLongMm: BOARD_DEFAULT_MM,
  fittingMm: 2 * SOCKET_KEEP_OUT_MM,
  lampHeightMm: DEFAULT_LAMP_HEIGHT_MM,
  autoHeight: true,
  glassDiameterMm: DEFAULT_GLASS_DIAMETER_MM,
  placing: 'base',
  autoLamp: true,
  lampX: 0,
  lampY: 0,
  silhouetteMaxMm: 0,
  autoSilhouetteLamp: true,
  silhouetteLampX: 0,
  silhouetteLampY: 0,
  // The smallest common bed: what it prints, a bigger one prints too.
  bedWidthMm: 180,
  bedDepthMm: 180,
  bedHeightMm: 180,
};

/** Common printers, by the side of their bed: the ones a person knows theirs by. */
export const PRINTER_PRESETS = [
  { side: 180, height: 180, names: 'Bambu A1 mini, Prusa Mini' },
  { side: 220, height: 250, names: 'Ender 3, Creality K1' },
  { side: 256, height: 256, names: 'Bambu A1, P1, X1' },
  { side: 300, height: 300, names: 'Creality K1 Max' },
  { side: 350, height: 350, names: 'a large printer' },
] as const;

const BED_KEYS = ['bedWidthMm', 'bedDepthMm', 'bedHeightMm'] as const;

type Bed = Pick<Settings, (typeof BED_KEYS)[number]>;

/**
 * The person's own machine. It belongs to this browser: a kit from somebody else does not replace
 * it, and Undo, which takes back what was done to the picture, leaves it be.
 */
export type Printer = Bed;
/** The rest: what Undo takes back and what opening a kit replaces. */
export type Design = Omit<Settings, keyof Printer>;

export function printerOf({ bedWidthMm, bedDepthMm, bedHeightMm }: Printer): Printer {
  return { bedWidthMm, bedDepthMm, bedHeightMm };
}

export function designOf({
  bedWidthMm: _width,
  bedDepthMm: _depth,
  bedHeightMm: _height,
  ...design
}: Settings): Design {
  return design;
}

/** The design made on this printer: a light that follows the size also follows the print height. */
export function madeOn(design: Design, printer: Printer): Settings {
  return followSize({ ...design, ...printer });
}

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

/** How far from the lamp's middle its fitting reaches: no block stands closer. */
export const socketOf = (s: Pick<Settings, 'fittingMm'>): number => s.fittingMm / 2;

/**
 * How high the light should be for this size, this printer and this bulb: the core's suggestion is
 * for the usual bulb, and a larger one has to be higher to clear the blocks at all.
 */
export function suggestedHeight(
  s: Pick<Settings, keyof Bed | 'boardLongMm' | 'glassDiameterMm' | 'fittingMm'>,
): number {
  return Math.max(
    // A small bed makes narrow blocks, and those cannot stand as tall as a high light asks for.
    Math.min(
      suggestLampHeight(s.boardLongMm, s.bedHeightMm),
      Math.floor(maxLampForBed(usableBed(s), false)),
    ),
    Math.ceil(minLampHeight(s.glassDiameterMm, DEFAULT_EMITTER_AXIAL_MM, socketOf(s))),
  );
}

/** Settings whose light height goes with the size, unless it is the person's own. */
export function followSize(s: Settings): Settings {
  const lampHeightMm = s.autoHeight ? suggestedHeight(s) : s.lampHeightMm;
  return lampHeightMm === s.lampHeightMm ? s : { ...s, lampHeightMm };
}

/** To the tenth of a millimetre a hole is marked at. */
const tenth = (v: number): number => Math.round(10 * v) / 10;

/**
 * `s` with a change made. A height that is named is the person's from then on. A lamp that has its
 * place keeps it in the picture: on a picture twice as long it is twice as far from the centre.
 */
export function changeSettings(s: Settings, patch: Partial<Settings>): Settings {
  const ownHeight = patch.lampHeightMm !== undefined && patch.autoHeight === undefined;
  const next = { ...s, ...patch, ...(ownHeight ? { autoHeight: false } : {}) };
  const grown = next.boardLongMm / s.boardLongMm;
  const placed = patch.lampX !== undefined || patch.lampY !== undefined;
  return followSize(
    grown === 1 || placed || next.autoLamp
      ? next
      : { ...next, lampX: tenth(s.lampX * grown), lampY: tenth(s.lampY * grown) },
  );
}

/**
 * The settings that put the lamp at a place in the picture, mm from its centre. Finer than anyone
 * can mark: a tenth of a millimetre already cuts the blocks another way.
 */
export const lampAt = ({ x, y }: Vec2): Partial<Design> => ({
  lampX: Math.round(1000 * x) / 1000,
  lampY: Math.round(1000 * y) / 1000,
});

/** What fixes the lamp where it is now: nothing about it moves the hole in a board any more. */
export const heldAt = (lamp: Scene['lamp']): Partial<Design> => ({
  autoLamp: false,
  ...lampAt(lamp),
});

/** What lets the app size the silhouette and choose the lamp's place in it. */
export const OWN_SILHOUETTE = {
  silhouetteMaxMm: DEFAULT_SETTINGS.silhouetteMaxMm,
  autoSilhouetteLamp: true,
} as const satisfies Partial<Design>;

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

/**
 * The settings under "More options" that have a default: what "<n> changed" counts, with the
 * pictures' own thresholds. The height of the light is not there but with the lamp's gauge.
 */
const MORE_OPTIONS: readonly (keyof Design)[] = [
  'pieces',
  'placing',
  'glassDiameterMm',
  'autoLamp',
  // Both go back to their defaults with the silhouette.
  'silhouetteMaxMm',
  'autoSilhouetteLamp',
];

/** How many of them differ from their defaults. */
export function changedCount(settings: Settings): number {
  return MORE_OPTIONS.filter((k) => settings[k] !== DEFAULT_SETTINGS[k]).length;
}

/** The board and lamp the settings describe, for a picture of this aspect (width / height). */
export function sceneOf(
  settings: Pick<
    Settings,
    'boardLongMm' | 'fittingMm' | 'lampHeightMm' | 'glassDiameterMm' | 'lampX' | 'lampY'
  >,
  aspect = 1,
): Scene {
  const base = defaultScene(aspect, settings.boardLongMm);
  // A lamp placed on a larger board stays at the edge of this one; the fields show it there.
  const onBoard = (v: number, side: number): number => {
    const half = Math.floor(side / 2);
    return Math.max(-half, Math.min(half, v));
  };
  return {
    board: base.board,
    lamp: {
      ...base.lamp,
      x: onBoard(settings.lampX, base.board.width),
      y: onBoard(settings.lampY, base.board.height),
      heightMm: settings.lampHeightMm,
      glassDiameterMm: settings.glassDiameterMm,
      socketRadiusMm: socketOf(settings),
    },
  };
}
