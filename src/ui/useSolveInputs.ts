/**
 * From the pictures and the settings to what the solver is asked: the board and its lamp, the
 * masks at the solver's own pitch, and the request, sent once the person rests.
 */

import { useEffect, useMemo } from 'react';
import { type Mask, gridAtResolution, resampleMask } from '../core/raster';
import { solverPitchFor } from '../core/scale';
import { clusterPositionFor } from '../core/sizes';
import { DEFAULT_CLUSTER_SIZE, type SolveOptions } from '../core/solve';
import { type Scene, type Vec2 } from '../core/types';
import { maskToDataUrl } from '../io/imageLoader';
import { type PictureView } from './ImageDrop';
import { type LampProblem, lampProblems } from './lampRules';
import { type Picture, THUMB_PX } from './picture';
import { boardMask, fitMask } from './pictures';
import { type Prepared, prepare } from './prepare';
import { type LampSpot, pictureSpot, silhouetteSpot, spotFromBoard } from './lampSpots';
import { type Settings, sceneOf, silhouetteCluster, usableBed } from './settings';
import { type SolverState } from './useSolver';
import { INPUTS_OF, type Work } from './work';

const SOLVE_DEBOUNCE_MS = 250;

function thumbnail(mask: Mask): string {
  const scale = Math.min(1, THUMB_PX / Math.max(mask.width, mask.height));
  const px = (v: number): number => Math.max(1, Math.round(v * scale));
  return maskToDataUrl(resampleMask(mask, px(mask.width), px(mask.height)));
}

function usePrepared(picture: Picture | null, canTrim: boolean): Prepared | null {
  return useMemo(
    () => (picture ? prepare(picture.tone, picture.auto, picture.look, canTrim) : null),
    [picture, canTrim],
  );
}

function usePictureView(
  picture: Picture | null,
  prepared: Prepared | null,
  canTrim: boolean,
): PictureView | null {
  return useMemo(() => {
    if (!picture || !prepared) return null;
    const { name, originalUrl, seeThrough, blank, look, tone, auto } = picture;
    return {
      name,
      originalUrl,
      seeThrough,
      blank,
      look,
      threshold: prepared.threshold,
      maskUrl: thumbnail(prepared.mask),
      maskUrlAt: (threshold): string =>
        thumbnail(prepare(tone, auto, { ...look, threshold }, canTrim).mask),
    };
  }, [picture, prepared, canTrim]);
}

/** A lamp held in an image, and where it would go from another place asked for. */
export interface PlacedLamp {
  readonly spot: LampSpot;
  readonly snap: (asked: Vec2) => LampSpot;
}

export interface SolveInputs {
  readonly preparedPicture: Prepared | null;
  readonly pictureView: PictureView | null;
  readonly silhouetteView: PictureView | null;
  readonly scene: Scene;
  /** The picture on the solver's own grid. */
  readonly target: Mask | null;
  readonly lampProblem: LampProblem | undefined;
  /** A picture without a shape: nothing is worked out from it. */
  readonly blank: 'picture' | 'silhouette' | null;
  /** The lamp's places while they are the person's; null while the app chooses. */
  readonly spots: Record<'picture' | 'silhouette', PlacedLamp | null>;
  /** What the solver is asked, or null while there is nothing to ask. */
  readonly options: SolveOptions | null;
}

export function useSolveInputs(
  { picture, silhouette }: Pick<Work, 'picture' | 'silhouette'>,
  settings: Settings,
  { request }: Pick<SolverState, 'request'>,
): SolveInputs {
  const preparedPicture = usePrepared(picture, true);
  // The core sizes a silhouette by its shape alone, so its margins make no difference.
  const preparedSilhouette = usePrepared(silhouette, false);
  const pictureMask = preparedPicture?.mask ?? null;
  const silhouetteMask = preparedSilhouette?.mask ?? null;
  const pictureView = usePictureView(picture, preparedPicture, true);
  const silhouetteView = usePictureView(silhouette, preparedSilhouette, false);

  const aspect = pictureMask ? pictureMask.width / pictureMask.height : 1;
  const { boardLongMm, fittingMm, lampHeightMm, glassDiameterMm, lampX, lampY } = settings;
  const scene = useMemo(
    () =>
      // Only what the scene is made of: the blocks slider must not make a new board.
      sceneOf({ boardLongMm, fittingMm, lampHeightMm, glassDiameterMm, lampX, lampY }, aspect),
    [aspect, boardLongMm, fittingMm, lampHeightMm, glassDiameterMm, lampX, lampY],
  );

  const { width: boardW, height: boardH } = scene.board;
  const solverGrid = useMemo(
    () => gridAtResolution(scene.board, solverPitchFor(scene.board)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a lamp that moved makes a new scene, not a new grid
    [boardW, boardH],
  );
  const target = useMemo(
    () => (pictureMask ? boardMask(pictureMask, solverGrid) : null),
    [pictureMask, solverGrid],
  );
  const silhouetteBoard = useMemo(
    () => (silhouetteMask ? fitMask(silhouetteMask, solverGrid.width, solverGrid.height) : null),
    [silhouetteMask, solverGrid],
  );

  const { autoSilhouetteLamp, silhouetteLampX, silhouetteLampY, silhouetteMaxMm } = settings;
  const spot = useMemo(
    () =>
      silhouetteMask?.data.includes(1) && silhouetteBoard && !autoSilhouetteLamp
        ? silhouetteSpot(
            { x: silhouetteLampX, y: silhouetteLampY },
            silhouetteMask,
            silhouetteBoard,
            scene,
          )
        : null,
    [silhouetteMask, silhouetteBoard, autoSilhouetteLamp, silhouetteLampX, silhouetteLampY, scene],
  );

  const { pieces, seed, autoLamp } = settings;
  const spots = useMemo(
    () => ({
      // As it was given, wherever that is: a hole that is cut does not move because a kit is opened.
      picture:
        target?.data.includes(1) && !autoLamp
          ? {
              spot: { at: spotFromBoard(scene.lamp, scene.board), moved: false },
              snap: (asked: Vec2): LampSpot => pictureSpot(asked, target, scene),
            }
          : null,
      silhouette:
        spot && silhouetteMask && silhouetteBoard
          ? {
              spot,
              snap: (asked: Vec2): LampSpot =>
                silhouetteSpot(asked, silhouetteMask, silhouetteBoard, scene),
            }
          : null,
    }),
    [target, autoLamp, scene, spot, silhouetteMask, silhouetteBoard],
  );
  const { bedWidthMm, bedDepthMm, bedHeightMm } = settings;
  const mosaicClusterSize = silhouetteCluster(settings);
  // Lamp fields that do not go together cannot be solved: they wait for the person, with the fix.
  const [lampProblem] = useMemo(() => lampProblems(scene), [scene]);
  const lampOk = lampProblem === undefined;
  const blank = picture?.blank ? 'picture' : silhouette?.blank ? 'silhouette' : null;
  const options = useMemo((): SolveOptions | null => {
    if (!target || !lampOk || blank) return null;
    const made: SolveOptions = {
      scene,
      target,
      ...(silhouetteBoard
        ? {
            silhouette: silhouetteBoard,
            mosaicClusterSize,
            ...(silhouetteMaxMm > 0 ? { silhouetteMaxMm } : {}),
            ...(spot ? { silhouetteLamp: spot.asked } : {}),
          }
        : {}),
      pieces,
      clusterSize: DEFAULT_CLUSTER_SIZE,
      clusterPosition: clusterPositionFor(boardLongMm),
      maxPieceMm: usableBed({ bedWidthMm, bedDepthMm, bedHeightMm }),
      seed,
      autoLamp,
    };
    INPUTS_OF.set(made, { picture, silhouette });
    return made;
  }, [
    scene,
    target,
    lampOk,
    blank,
    silhouetteBoard,
    mosaicClusterSize,
    silhouetteMaxMm,
    spot,
    pieces,
    boardLongMm,
    bedWidthMm,
    bedDepthMm,
    bedHeightMm,
    seed,
    autoLamp,
    picture,
    silhouette,
  ]);

  useEffect(() => {
    if (!options) return undefined;
    const t = setTimeout(() => {
      request(options);
    }, SOLVE_DEBOUNCE_MS);
    return (): void => {
      clearTimeout(t);
    };
  }, [options, request]);

  return {
    preparedPicture,
    pictureView,
    silhouetteView,
    scene,
    target,
    lampProblem,
    blank,
    spots,
    options,
  };
}
