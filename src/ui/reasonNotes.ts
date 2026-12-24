/**
 * What the core found wrong with a result (`Assembly.reasons`), in plain words, each with the
 * change that answers it where there is one. The core gives codes and numbers and never wording;
 * every code has its words here, and the compiler refuses a new one without them.
 */

import { type SolveMode, type SolveReason } from '../core/types';
import { RANGES } from './fieldRules';
import { type Settings } from './settings';
import { BOARD_DEFAULT_MM, BOARD_MAX_MM } from './limits';
import { count, mm, percent } from './words';

export type NoteAction =
  | { readonly kind: 'settings'; readonly label: string; readonly patch: Partial<Settings> }
  | { readonly kind: 'shuffle'; readonly label: string }
  | { readonly kind: 'auto-threshold'; readonly label: string }
  | { readonly kind: 'remove-silhouette'; readonly label: string };

export interface Note {
  /** Said in bold first: what is wrong, in a few words. */
  readonly title: string;
  readonly text: string;
  /** A change that answers it, when one is well defined. */
  readonly action?: NoteAction;
}

/** What the wording depends on besides the reason: the result's own settings, not the next ones. */
export interface ReasonContext {
  readonly boardLongMm: number;
  readonly mode: SolveMode;
  /** False when the person placed the lamp: then a lamp off the picture is theirs to move. */
  readonly autoLamp: boolean;
  /** How much of the picture is dark was set by hand. */
  readonly ownThreshold: boolean;
  readonly pieces: number;
  readonly clusterSize: number;
}

/** A silhouette that sticks out this far is worth a fix of its own. */
const OVERHANG_FIX = 0.05;
/** How much one press of "Use more blocks" moves the blocks slider. */
const MORE_BLOCKS = 0.25;

/** A bigger board, rounded up to 10 mm, when one is allowed. */
function biggerBoard(boardLongMm: number, scale: number): { readonly action?: NoteAction } {
  const bigger = Math.ceil((boardLongMm * scale) / 10) * 10;
  return Number.isFinite(bigger) && bigger <= BOARD_MAX_MM && bigger > boardLongMm
    ? { action: boardAction(bigger) }
    : {};
}

const boardAction = (boardLongMm: number): NoteAction => ({
  kind: 'settings',
  label: `Use a ${String(boardLongMm)} mm board`,
  patch: { boardLongMm },
});

const REMOVE_SILHOUETTE: NoteAction = {
  kind: 'remove-silhouette',
  label: 'Remove the silhouette',
};

/** "Set height to 55 mm", when the height field takes it. */
function lampHeight(height: number): { readonly action?: NoteAction } {
  const { min, max } = RANGES.lampHeightMm;
  return height >= min && height <= max
    ? {
        action: {
          kind: 'settings',
          label: `Set height to ${String(height)} mm`,
          patch: { lampHeightMm: height },
        },
      }
    : {};
}

export function reasonNote(reason: SolveReason, context: ReasonContext): Note {
  const { boardLongMm, mode } = context;
  switch (reason.code) {
    case 'picture-all-dark':
      return {
        title: 'The whole picture is dark.',
        text: 'A shadow needs some light round it to have a shape. Use a picture with a light ground.',
        ...(context.ownThreshold
          ? { action: { kind: 'auto-threshold', label: 'Choose what is dark for me' } }
          : {}),
      };
    case 'no-lamp-room':
      return {
        title: 'There is no room for the lamp.',
        text: `The bulb needs a dark part ${mm(2 * reason.neededRadiusMm)} across to hide in, and the widest here is ${mm(2 * reason.widestRadiusMm)}. A bigger board, a smaller bulb or a bolder picture makes room.`,
        // A little over, so that the lamp has somewhere to stand and not a single spot.
        ...biggerBoard(boardLongMm, (1.1 * reason.neededRadiusMm) / reason.widestRadiusMm),
      };
    case 'lamp-off-picture':
      return context.autoLamp
        ? {
            title: 'The lamp is not in the dark of the picture.',
            text: 'Too little of the picture is round it for the blocks to work with. A bolder picture, with one large dark part, works better.',
          }
        : {
            title: 'The lamp is not on the picture.',
            text: 'No dark part of the picture is round the place you put it. Click a dark part of the board, or let the app find the best spot.',
            action: { kind: 'settings', label: 'Use the best spot', patch: { autoLamp: true } },
          };
    case 'picture-too-small':
      return {
        title: 'The picture is small for the lamp.',
        text: `The blocks crowd the bulb, so the shadow's edge goes soft. A board about ${reason.scaleNeeded.toFixed(1)} times as big fixes it.`,
        ...biggerBoard(boardLongMm, reason.scaleNeeded),
      };
    case 'lamp-too-high':
      return {
        title: 'The light is too high for this picture.',
        text: `With it ${mm(reason.heightMm)} up, blocks that reach the outline would be too slender to stand. This picture works with the light ${String(reason.minHeightMm)} to ${mm(reason.maxHeightMm)} up.`,
        ...lampHeight(reason.maxHeightMm),
      };
    case 'glow-too-large': {
      const { maxGlowHeightMm: high, maxGlowWidthMm: wide, minLampHeightMm: height } = reason;
      const bulb =
        high !== undefined
          ? `A bulb with a glow at most ${mm(high)} tall gives a sharper one.`
          : wide !== undefined
            ? `A bulb with a glow at most ${mm(wide)} wide gives a sharper one.`
            : 'A bulb with a smaller glow gives a sharper one.';
      return {
        title: "The shadow's edge is soft.",
        text: `The glow is large for this picture, so the edge fades over about ${mm(reason.penumbraMm)} and corners are lost. ${bulb}${
          height !== undefined ? ` So does the light ${mm(height)} up.` : ''
        }`,
        ...(height !== undefined ? lampHeight(height) : {}),
      };
    }
    case 'detail-too-fine':
      return {
        title: 'Parts of the picture are too fine.',
        text: `About ${percent(reason.lostShare)} of it is finer than ${mm(reason.minWidthMm)}, the least this lamp can draw at this size. A bolder picture or a bigger board keeps more of it.`,
      };
    case 'parts-over-budget':
      return {
        title: 'Some separate parts are left out.',
        text: `They would take ${count(reason.droppedPieces, 'more block')} than the number you chose allows.`,
        ...(context.pieces < 1
          ? {
              action: {
                kind: 'settings',
                label: 'Use more blocks',
                patch: { pieces: Math.min(1, context.pieces + MORE_BLOCKS) },
              },
            }
          : {}),
      };
    case 'pieces-broke-rules':
      return {
        title: `${count(reason.pieces, 'block')} left out.`,
        text: 'There was no room to build there: too thin, too near the bulb or too near a neighbour. Another layout may do without.',
        action: { kind: 'shuffle', label: 'Shuffle the blocks' },
      };
    case 'silhouette-too-thin':
      return {
        title: 'The silhouette is too thin for the lamp.',
        text: `Where the bulb stands it reaches ${mm(reason.depthMm)} out, and the bulb needs ${mm(reason.neededMm)}. A bolder silhouette or a bigger board makes room.`,
        ...biggerBoard(boardLongMm, reason.scaleNeeded),
      };
    case 'silhouette-overhang': {
      const action =
        reason.share < OVERHANG_FIX
          ? undefined
          : boardLongMm < BOARD_DEFAULT_MM
            ? boardAction(BOARD_DEFAULT_MM)
            : REMOVE_SILHOUETTE;
      return {
        title: 'The silhouette sticks out of the picture.',
        text: `${percent(reason.share)} of it lies outside the picture's outline, so the blocks there cast shadow where the picture has none. A smaller silhouette, or a bigger board, avoids it.`,
        ...(action ? { action } : {}),
      };
    }
    case 'cluster-covers-picture': {
      const { min } = RANGES.clusterSize;
      return {
        title: 'The blocks stand on nearly the whole picture.',
        text: `Only ${percent(reason.visibleShare)} of it is left for their shadow to draw.`,
        ...(mode === 'mosaic'
          ? { action: REMOVE_SILHOUETTE }
          : context.clusterSize > min
            ? {
                action: {
                  kind: 'settings',
                  label: 'Use the smallest cluster',
                  patch: { clusterSize: min },
                },
              }
            : {}),
      };
    }
    case 'poor-match':
      return {
        title: 'The blocks cannot cast this picture well.',
        text: `${percent(reason.litShare)} of it stays lit. A bolder picture, with fewer thin parts, works better.`,
      };
  }
}
