/**
 * From the pictures and the settings to what the solver is asked: the board and its lamp, the
 * masks at the solver's own pitch, and the request, sent once the person rests.
 */

import { useEffect, useMemo } from 'react';
import { placeSilhouette } from '../core/mosaic';
import { type Mask, gridAtResolution, resampleMask } from '../core/raster';
import { solverPitchFor } from '../core/scale';
import { DEFAULT_CLUSTER_SIZE, type SolveOptions } from '../core/solve';
import { type Scene } from '../core/types';
import { maskToDataUrl } from '../io/imageLoader';
import { type PictureView } from './ImageDrop';
import { type LampProblem, lampProblems } from './lampRules';
import { type Picture, THUMB_PX } from './picture';
import { boardMask, fitMask, maskOutline } from './pictures';
import { type Prepared, prepare } from './prepare';
import { DEFAULT_SETTINGS, type Settings, sceneOf, silhouetteCluster, usableBed } from './settings';
import { type SolverState } from './useSolver';
import { type ViewerOutlines } from './viewerEngine';
import { INPUTS_OF, type Work } from './work';

const SOLVE_DEBOUNCE_MS = 250;
/** Outline overlays are drawn from a mask of 1 mm or coarser: finer than the line, far fewer segments. */
const OUTLINE_MM_PER_PX = 1;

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
      hasMargins: prepared.hasMargins,
      maskUrl: thumbnail(prepared.mask),
      maskUrlAt: (threshold): string =>
        thumbnail(prepare(tone, auto, { ...look, threshold }, canTrim).mask),
    };
  }, [picture, prepared, canTrim]);
}

export interface SolveInputs {
  readonly preparedPicture: Prepared | null;
  readonly pictureView: PictureView | null;
  readonly silhouetteView: PictureView | null;
  readonly scene: Scene;
  /** The picture on the solver's own grid. */
  readonly target: Mask | null;
  readonly outlines: ViewerOutlines;
  readonly lampProblem: LampProblem | undefined;
  /** A picture without a shape: nothing is worked out from it. */
  readonly blank: 'picture' | 'silhouette' | null;
  /** What the solver is asked, or null while there is nothing to ask. */
  readonly options: SolveOptions | null;
}

export function useSolveInputs(
  { picture, silhouette }: Pick<Work, 'picture' | 'silhouette'>,
  settings: Settings,
  { result: shownResult, request }: Pick<SolverState, 'result' | 'request'>,
  { showTarget, showSilhouette }: Pick<ViewerOutlines, 'showTarget' | 'showSilhouette'>,
): SolveInputs {
  const preparedPicture = usePrepared(picture, true);
  // The core sizes a silhouette by its shape alone, so its margins make no difference.
  const preparedSilhouette = usePrepared(silhouette, false);
  const pictureMask = preparedPicture?.mask ?? null;
  const silhouetteMask = preparedSilhouette?.mask ?? null;
  const pictureView = usePictureView(picture, preparedPicture, true);
  const silhouetteView = usePictureView(silhouette, preparedSilhouette, false);

  const aspect = pictureMask ? pictureMask.width / pictureMask.height : 1;
  const {
    boardLongMm,
    lampHeightMm,
    glassDiameterMm,
    emitterLateralMm,
    emitterAxialMm,
    lampX,
    lampY,
    mounting,
    fittingMm,
  } = settings;
  const scene = useMemo(
    () =>
      sceneOf(
        // Only what the scene is made of: the blocks slider must not make a new board.
        {
          ...DEFAULT_SETTINGS,
          boardLongMm,
          lampHeightMm,
          glassDiameterMm,
          emitterLateralMm,
          emitterAxialMm,
          lampX,
          lampY,
          mounting,
          fittingMm,
        },
        aspect,
      ),
    [
      aspect,
      boardLongMm,
      lampHeightMm,
      glassDiameterMm,
      emitterLateralMm,
      emitterAxialMm,
      lampX,
      lampY,
      mounting,
      fittingMm,
    ],
  );

  const { width: boardW, height: boardH } = scene.board;
  const solverGrid = useMemo(
    () => gridAtResolution(scene.board, solverPitchFor(scene.board)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a lamp that moved makes a new scene, not a new grid
    [boardW, boardH],
  );
  const outlineGrid = useMemo(() => {
    const board = { width: boardW, height: boardH };
    return gridAtResolution(board, Math.max(OUTLINE_MM_PER_PX, solverPitchFor(board)));
  }, [boardW, boardH]);

  const target = useMemo(
    () => (pictureMask ? boardMask(pictureMask, solverGrid) : null),
    [pictureMask, solverGrid],
  );
  const silhouetteBoard = useMemo(
    () => (silhouetteMask ? fitMask(silhouetteMask, solverGrid.width, solverGrid.height) : null),
    [silhouetteMask, solverGrid],
  );

  // The silhouette outline is where the solver put B, not B stretched over
  // the board: rasterised with the solver's own mapping (placement, image and
  // grid of the request that produced the shown assembly), so the line traces
  // exactly the region the tiles were cut from.
  const placedOutline = useMemo((): Float32Array | null => {
    const placement = shownResult?.assembly.placement;
    const image = shownResult?.options.silhouette;
    if (!shownResult || !placement || !image) return null;
    const { board } = shownResult.assembly.scene;
    const grid = gridAtResolution(
      board,
      shownResult.options.solverMmPerPx ?? solverPitchFor(board),
    );
    return maskOutline(placeSilhouette(grid, image, placement), board);
  }, [shownResult]);

  const outlines = useMemo((): ViewerOutlines => {
    const board = { width: boardW, height: boardH };
    return {
      target: pictureMask ? maskOutline(boardMask(pictureMask, outlineGrid), board) : null,
      silhouette: placedOutline,
      showTarget,
      showSilhouette: showSilhouette && silhouetteMask !== null && placedOutline !== null,
    };
  }, [
    pictureMask,
    silhouetteMask,
    placedOutline,
    outlineGrid,
    boardW,
    boardH,
    showTarget,
    showSilhouette,
  ]);

  const { pieces, clusterPosition, gapMm, seed, autoLamp, tileStyle } = settings;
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
      ...(silhouetteBoard ? { silhouette: silhouetteBoard, tileStyle, mosaicClusterSize } : {}),
      pieces,
      // The place on the slider decides; the size stands in for it where there is none.
      clusterSize: DEFAULT_CLUSTER_SIZE,
      clusterPosition,
      maxPieceMm: usableBed({ bedWidthMm, bedDepthMm, bedHeightMm }),
      gapMm,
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
    tileStyle,
    mosaicClusterSize,
    pieces,
    clusterPosition,
    bedWidthMm,
    bedDepthMm,
    bedHeightMm,
    gapMm,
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
    outlines,
    lampProblem,
    blank,
    options,
  };
}
