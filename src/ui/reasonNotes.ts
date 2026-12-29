/**
 * What the core found wrong with a result (`Assembly.reasons`), in plain words, each with the
 * change that answers it where there is one. The core gives codes and numbers and never wording;
 * every code has its words here, and the compiler refuses a new one without them.
 */

import { DEFAULT_PIECES } from '../core/solve';
import { type SolveMode, type SolveReason } from '../core/types';
import { RANGES } from './fieldRules';
import { BED_MARGIN_MM, type Settings } from './settings';
import { BOARD_DEFAULT_MM, BOARD_MAX_MM } from './limits';
import { count, lengthWords, mm, percent } from './words';

export type NoteAction =
  | { readonly kind: 'settings'; readonly label: string; readonly patch: Partial<Settings> }
  | { readonly kind: 'auto-threshold'; readonly label: string }
  /** Not a change: it leads to the printer, which only the person knows. */
  | { readonly kind: 'show-printer'; readonly label: string }
  /** It leads to the slider that says how much of the picture is dark. */
  | { readonly kind: 'show-threshold'; readonly label: string }
  | { readonly kind: 'choose-picture'; readonly label: string }
  | { readonly kind: 'remove-silhouette'; readonly label: string };

export interface Note {
  /** Said in bold first: what is wrong, in a few words. */
  readonly title: string;
  readonly text: string;
  /** A change that answers it, when one is well defined. */
  readonly action?: NoteAction;
  /** Another way out, beside it. */
  readonly other?: NoteAction;
  /** Good to know; nothing is wrong with the result. */
  readonly info?: boolean;
}

/** What the wording depends on besides the reason: the result's own settings, not the next ones. */
export interface ReasonContext {
  readonly boardLongMm: number;
  readonly lampHeightMm: number;
  readonly mode: SolveMode;
  /** False when the person placed the lamp: then a lamp off the picture is theirs to move. */
  readonly autoLamp: boolean;
  /** False when the person placed the lamp in the silhouette. */
  readonly autoSilhouetteLamp: boolean;
  /** How much of the picture is dark was set by hand. */
  readonly ownThreshold: boolean;
  readonly pieces: number;
  /** The lowest the light can be with this bulb: a lower one is no fix. */
  readonly leastLampHeightMm: number;
  /** The picture itself is what to change (`pictureAdvice`): a bigger one would be as poor. */
  readonly pictureFirst: boolean;
}

/** A silhouette that sticks out this far is worth a fix of its own. */
const OVERHANG_FIX = 0.05;
/**
 * Room for the bulb alone leaves the blocks none: with 1.1 times the size it takes, the next answer
 * was that the picture is small for the lamp. This much clears both in one press (measured on the
 * bird, thick and thin, from 150 to 220 mm).
 */
const LAMP_ROOM = 2.2;
/** With less of the picture lit than this, a poor match comes from shadow outside it. */
const LITTLE_LIT = 0.05;
/** How much one press of "Use more blocks" moves the blocks slider. */
const MORE_BLOCKS = 0.25;

/** A bigger picture, rounded up to 10 mm, or to 10 cm from a metre up, when one is allowed. */
function biggerBoard(boardLongMm: number, scale: number): { readonly action?: NoteAction } {
  const exact = boardLongMm * scale;
  const step = exact > 1000 ? 100 : 10;
  const bigger = Math.ceil(exact / step) * step;
  return Number.isFinite(bigger) && bigger <= BOARD_MAX_MM && bigger > boardLongMm
    ? { action: boardAction(bigger) }
    : {};
}

const boardAction = (boardLongMm: number): NoteAction => ({
  kind: 'settings',
  label: `Make the picture ${lengthWords(boardLongMm)}`,
  patch: { boardLongMm },
});

const BEST_SPOT: NoteAction = {
  kind: 'settings',
  label: 'Use the best spot',
  patch: { autoLamp: true },
};
const BEST_SILHOUETTE_SPOT: NoteAction = {
  kind: 'settings',
  label: 'Use the best spot in the silhouette',
  patch: { autoSilhouetteLamp: true },
};
const OWN_SIZE: NoteAction = {
  kind: 'settings',
  label: 'Let the app choose its size',
  patch: { silhouetteMaxMm: 0 },
};
const REMOVE_SILHOUETTE: NoteAction = {
  kind: 'remove-silhouette',
  label: 'Remove the silhouette',
};

/**
 * The ways out of a silhouette that does not go with the lamp's place. The app has looked for a
 * better one itself, but not where the lamp is held; its place in the silhouette goes first, as the
 * one in the picture may be a hole that is cut.
 */
export function lampWaysOut(
  { autoLamp, autoSilhouetteLamp }: ReasonContext,
  last?: NoteAction,
): Pick<Note, 'action' | 'other'> {
  const [action, other] = [
    ...(autoSilhouetteLamp ? [] : [BEST_SILHOUETTE_SPOT]),
    ...(autoLamp ? [] : [BEST_SPOT]),
    ...(last ? [last] : []),
  ];
  return { ...(action ? { action } : {}), ...(other ? { other } : {}) };
}

const SHOW_PRINTER: NoteAction = { kind: 'show-printer', label: 'Change the printer' };

const CHOOSE_PICTURE: NoteAction = { kind: 'choose-picture', label: 'Choose another picture' };

/** What to do about a picture that is no clear shape, before anything about its size or the lamp. */
export function pictureAdvice(speckled: boolean): Note {
  return {
    title: speckled
      ? 'The picture came out as specks, not as one shape.'
      : 'The blocks cannot cast this picture well.',
    text: 'Move "What counts as dark" until the black-and-white picture shows one bold shape. If it never does, choose a simpler picture.',
    action: { kind: 'show-threshold', label: 'Change what counts as dark' },
    other: CHOOSE_PICTURE,
  };
}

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
        text: `The bulb needs a dark part ${mm(2 * reason.neededRadiusMm)} across to hide in, and the widest here is ${mm(2 * reason.widestRadiusMm)}. ${
          context.pictureFirst
            ? 'A bolder picture makes room.'
            : 'A bigger size, a smaller bulb or a bolder picture makes room.'
        }`,
        ...(context.pictureFirst
          ? {}
          : biggerBoard(boardLongMm, (LAMP_ROOM * reason.neededRadiusMm) / reason.widestRadiusMm)),
      };
    case 'lamp-off-picture':
      return context.autoLamp
        ? {
            title: 'The lamp is not in the dark of the picture.',
            text: 'Too little of the picture is round it for the blocks to work with. A bolder picture, with one large dark part, works better.',
          }
        : {
            title: 'The lamp is not on the picture.',
            text: 'No dark part of the picture is round the place you put it. Move it to a dark part under More options, or let the app find the best spot.',
            action: BEST_SPOT,
          };
    case 'picture-too-small':
      return {
        title: 'The picture is small for the lamp.',
        text: `The blocks crowd the bulb, so the shadow's edge goes soft.${
          context.pictureFirst
            ? ''
            : ` A size about ${reason.scaleNeeded.toFixed(1)} times as big gives them room.`
        }`,
        ...(context.pictureFirst ? {} : biggerBoard(boardLongMm, reason.scaleNeeded)),
      };
    case 'lamp-too-high':
      return {
        title: 'The light is too high for this picture.',
        text: `With it ${mm(reason.heightMm)} up, blocks that reach the outline would be too slender to stand. This picture works with the light ${String(reason.minHeightMm)} to ${mm(reason.maxHeightMm)} up.`,
        ...lampHeight(reason.maxHeightMm),
      };
    case 'lamp-too-low': {
      const height = Math.max(reason.minHeightMm, context.leastLampHeightMm);
      return {
        title: 'The light is too low.',
        text: `With it ${mm(reason.heightMm)} up, there is no room under it for blocks tall enough to reach the outline. It needs to be at least ${mm(height)} up.`,
        ...lampHeight(height),
      };
    }
    case 'picture-too-thin':
      return {
        title: 'The picture is too thin.',
        text: `Its widest part is ${mm(reason.widthMm)}, and a picture that reaches this far needs one of about ${mm(reason.minWidthMm)}. A solid shape works better than a line.`,
        action: CHOOSE_PICTURE,
      };
    case 'silhouette-open':
      return {
        title: 'The silhouette is open on some sides.',
        text: `In ${percent(reason.openShare)} of the directions round the lamp it ends too close to the bulb, and light gets past it there. One solid shape, without holes or separate parts, works better.`,
        ...lampWaysOut(context, REMOVE_SILHOUETTE),
      };
    case 'printer-too-low': {
      const lower = Math.floor(reason.maxLampHeightMm);
      return {
        title: 'Your printer is too low for this light.',
        text: `With the light ${mm(context.lampHeightMm)} up, the tallest blocks need ${mm(reason.neededBedHeightMm)}, and the printer is set to ${mm(reason.bedHeightMm)}. So the blocks stand farther out than they should, or stop short of the outline.`,
        ...(lower >= context.leastLampHeightMm
          ? {
              action: {
                kind: 'settings',
                label: `Lower the light to ${mm(lower)}`,
                patch: { lampHeightMm: lower },
              },
            }
          : {}),
        other: SHOW_PRINTER,
      };
    }
    case 'detail-too-fine':
      return {
        title: 'Parts of the picture are too fine.',
        text: `About ${percent(reason.lostShare)} of it is finer than ${mm(reason.minWidthMm)}, the least this lamp can draw at this size. A bolder picture keeps more of it. A bigger size can help too, but may not be enough.`,
      };
    case 'parts-over-budget':
      return {
        title: 'Some separate parts are left out.',
        text: `They would take ${count(reason.droppedPieces, 'more block')}.`,
        // The usual number was raised by itself, as far as it goes, before this was said.
        ...(context.pieces < 1 && context.pieces !== DEFAULT_PIECES
          ? {
              action: {
                kind: 'settings',
                label: 'Use more blocks',
                patch: { pieces: Math.min(1, context.pieces + MORE_BLOCKS) },
              },
            }
          : {}),
      };
    case 'too-many-blocks': {
      const needs = `On your printer it would take about ${String(reason.blocks)}, and ${String(reason.maxBlocks)} is the most.`;
      const bed = `A bed at least ${mm(reason.neededPieceMm + 2 * BED_MARGIN_MM)} wide and deep makes bigger ones, and so fewer.`;
      return mode === 'mosaic'
        ? {
            title: 'The silhouette would take too many blocks.',
            text: `${needs} ${bed} Without the silhouette the blocks stand closer together and take fewer.`,
            action: REMOVE_SILHOUETTE,
            other: SHOW_PRINTER,
          }
        : {
            title: 'This picture would take too many blocks.',
            text: `${needs} So there are fewer than it asks for, closer to the lamp. ${bed}`,
            other: SHOW_PRINTER,
          };
    }
    case 'pieces-broke-rules':
      return {
        title: `${count(reason.pieces, 'block')} left out.`,
        text: 'There was no room to build there: too thin, too near the bulb or too near a neighbour. Another number of blocks, under More options, may do without.',
      };
    case 'silhouette-too-thin':
      return {
        title: 'The silhouette is too thin for the lamp.',
        text: `Where the bulb stands it reaches ${mm(reason.depthMm)} out, and the bulb needs ${mm(reason.neededMm)}. A bolder silhouette or a bigger size makes room.`,
        ...lampWaysOut(context, biggerBoard(boardLongMm, reason.scaleNeeded).action),
      };
    case 'silhouette-held-small': {
      const { maxMm, leastMm, freeMm } = reason;
      if (leastMm === undefined)
        return {
          title: 'The silhouette is held small.',
          text: `You set it to ${lengthWords(maxMm)} at most. At about ${lengthWords(Math.round(freeMm))}, the size it would have by itself, the shadow may match better and have a sharper edge.`,
          action: OWN_SIZE,
        };
      const least = Math.ceil(leastMm);
      return {
        title: 'The silhouette cannot be that small.',
        text: `${
          context.autoSilhouetteLamp ? '' : 'With the lamp where you put it, '
        }${context.autoSilhouetteLamp ? 'The' : 'the'} bulb needs one ${lengthWords(least)} across to hide behind, so it is that size and not ${lengthWords(maxMm)}.`,
        action: {
          kind: 'settings',
          label: `Set it to ${lengthWords(least)}`,
          patch: { silhouetteMaxMm: least },
        },
        other: context.autoSilhouetteLamp ? OWN_SIZE : BEST_SILHOUETTE_SPOT,
      };
    }
    case 'silhouette-overhang': {
      const action =
        reason.share < OVERHANG_FIX
          ? undefined
          : boardLongMm < BOARD_DEFAULT_MM
            ? boardAction(BOARD_DEFAULT_MM)
            : REMOVE_SILHOUETTE;
      return {
        title: 'The silhouette sticks out of the picture.',
        text: `${percent(reason.share)} of it lies outside the picture's outline, so the blocks there cast shadow where the picture has none. A smaller silhouette, or a bigger size, avoids it.`,
        ...lampWaysOut(context, action),
      };
    }
    case 'cluster-covers-picture':
      return {
        title: 'The blocks stand on nearly the whole picture.',
        text: `Only ${percent(reason.visibleShare)} of it is left for their shadow to draw.`,
        ...(mode === 'mosaic' ? { action: REMOVE_SILHOUETTE } : {}),
      };
    case 'poor-match':
      return reason.severity === 'weak'
        ? {
            title: 'This picture is hard to cast well.',
            text: `${
              reason.litShare < LITTLE_LIT
                ? 'The shadow spills past its outline.'
                : `${percent(reason.litShare)} of it stays lit.`
            } A bolder picture, with fewer thin parts, works better.`,
            action: CHOOSE_PICTURE,
          }
        : {
            title: 'The blocks cannot cast this picture well.',
            text: `${percent(reason.litShare)} of it stays lit. A bolder picture, with fewer thin parts, works better.`,
            action: CHOOSE_PICTURE,
          };
  }
}
