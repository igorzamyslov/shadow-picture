/**
 * Wiring: picture → board-sized mask → worker solve → 3D view and readout.
 *
 * The board takes its aspect from the picture. Masks are built on the main
 * thread at the solver's own pitch so the worker does no resampling of its
 * own, and solves are debounced so a burst of edits costs one solve.
 *
 * Layout is the insert generator's workspace: a header with the one Download,
 * the rail (the picture and the few controls; a sheet on a phone) and the
 * stage (status, the 3D or the flat view, notes). A first visit, with no
 * picture yet, shows its own stage. The pictures and the settings are one
 * value with one history, so Undo covers all of them alike.
 */

import {
  type ComponentType,
  type JSX,
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import { placeSilhouette } from './core/mosaic';
import { type Mask, gridAtResolution, resampleMask } from './core/raster';
import { meshPitchFor, solverPitchFor } from './core/scale';
import { DEFAULT_CLUSTER_SIZE, type SolveOptions } from './core/solve';
import { type Assembly, type Vec2 } from './core/types';
import { type BuildKitOptions, type KitSummary } from './export/index';
import {
  downloadBlob,
  dragHasFiles,
  fileFromDataUrl,
  maskToDataUrl,
  pictureFrom,
  readPictureFile,
  smallSize,
} from './io/imageLoader';
import type * as Exporters from './export/index';
import { PlainError, plainWords } from './io/plainError';
import { baseName, zip } from './io/zip';
import { Controls, PRINT_HEIGHT_ID } from './ui/Controls';
import { EmptyState } from './ui/EmptyState';
import { FlatLegend, FlatView } from './ui/FlatView';
import { Header } from './ui/Header';
import { useHistory } from './ui/history';
import { hasNativeUndo, historyKeyOf } from './ui/historyKeys';
import { NOT_A_PICTURE, type PictureView } from './ui/ImageDrop';
import { thresholdId } from './ui/fieldRules';
import { KitDialog, type KitError } from './ui/KitDialog';
import { Button } from './ui/kit/Button';
import { Notice, type NoticeChoice } from './ui/kit/Notice';
import { Sheet } from './ui/kit/Sheet';
import { focusStatus } from './ui/kit/statusFocus';
import { type StatusTone } from './ui/kit/StatusHeading';
import { lampOf, lampProblems } from './ui/lampRules';
import { loadSettings, saveSettings } from './ui/persist';
import { type Picture, THUMB_PX, examplePicture, makePicture } from './ui/picture';
import { boardMask, fitMask, headExample, heartExample, maskOutline } from './ui/pictures';
import { type Look, type Prepared, prepare, speckled, turned } from './ui/prepare';
import { type StoredPicture, kitFrom, makeProject, readProjectFile } from './ui/project';
import { Readout } from './ui/Readout';
import { type NoteAction } from './ui/reasonNotes';
import {
  DEFAULT_PRINTER,
  DEFAULT_SETTINGS,
  type Design,
  type Printer,
  type Settings,
  betterHeight,
  changeSettings,
  designOf,
  madeOn,
  printerOf,
  resetKeys,
  sameBed,
  sceneOf,
  silhouetteCluster,
  usableBed,
} from './ui/settings';
import { type OutlineChip, Stage, type StageView, ViewControls } from './ui/Stage';
import { type StageNote, StageNotes } from './ui/StageNotes';
import {
  type FailureFix,
  bigPrint,
  failureWords,
  noteKey,
  printRows,
  summarise,
} from './ui/summary';
import { useTheme } from './ui/theme';
import { type FileKind, useFilePickers } from './ui/useFilePickers';
import { lengthWords } from './ui/words';
import { PHONE_QUERY, useMediaQuery } from './ui/useMediaQuery';
import { useSolver } from './ui/useSolver';
import { type Viewer3DProps } from './ui/Viewer3D';
import { ViewerBoundary } from './ui/ViewerBoundary';
import { type ViewerOutlines } from './ui/viewerEngine';

/**
 * three.js is two thirds of the app and nothing shows it before there is a picture, so it comes on
 * its own: fetched as soon as a picture is chosen, while the blocks are worked out.
 */
let viewerChunk: Promise<{ readonly default: ComponentType<Viewer3DProps> }> | null = null;
function loadViewer(): NonNullable<typeof viewerChunk> {
  viewerChunk ??= import('./ui/Viewer3D').then(
    (m) => ({ default: m.Viewer3D }),
    (e: unknown) => {
      // A fetch ahead that failed is tried again when the view is drawn.
      viewerChunk = null;
      throw e;
    },
  );
  return viewerChunk;
}
const Viewer3D = lazy(loadViewer);
const preloadViewer = (): void => {
  loadViewer().catch(() => undefined);
};

const SOLVE_DEBOUNCE_MS = 250;
/** Outline overlays are drawn from a mask of 1 mm or coarser: finer than the line, far fewer segments. */
const OUTLINE_MM_PER_PX = 1;
/** The plates and pages are counted once the person rests: it takes up to a fifth of a second. */
const COUNT_AFTER_MS = 400;
/** Long enough for "Preparing…" to be on screen before the kit takes the main thread. */
const PAINT_MS = 30;
/**
 * A solve for the same picture shorter than this changes nothing on screen but the result: no
 * "working" flash. A new picture says it is being worked on at once: the old heading would be wrong.
 */
const QUIET_SOLVE_MS = 700;

/** What is being made: everything Undo takes back and opening a kit replaces. Not the printer. */
interface Work {
  readonly picture: Picture | null;
  readonly silhouette: Picture | null;
  readonly design: Design;
}

/** The pictures each request was made from, so a result can say whose it is. */
const INPUTS_OF = new WeakMap<SolveOptions, Pick<Work, 'picture' | 'silhouette'>>();

/** Note buttons that take the person somewhere: the note stays, and the focus is theirs. */
const LEADING: ReadonlySet<NoteAction['kind']> = new Set([
  'show-printer',
  'show-threshold',
  'choose-picture',
]);

const FILE_KINDS: readonly FileKind[] = ['picture', 'silhouette', 'kit'];

/** The same picture the same way round; only how much of it counts as dark may differ. */
const samePicture = (a: Picture | null, b: Picture | null): boolean =>
  a?.tone === b?.tone && a?.look.invert === b?.look.invert;

/** What the kit is printed on, for the summary and the files alike. */
function printOptions(
  assembly: Assembly,
  s: Printer & Pick<Settings, 'mounting' | 'fittingMm'>,
): BuildKitOptions {
  return {
    // A large picture needs no finer mesh than its own detail, and its files would be huge.
    meshPitchMm: meshPitchFor(assembly.scene),
    bed: { widthMm: s.bedWidthMm, depthMm: s.bedDepthMm, heightMm: s.bedHeightMm },
    paper: s.paper,
    mounting: s.mounting,
    ...(s.mounting === 'surface' ? { holderDiameterMm: s.fittingMm } : {}),
  };
}

function kitOptions(
  assembly: Assembly,
  { picture, silhouette }: Work,
  settings: Settings,
): BuildKitOptions {
  return {
    ...printOptions(assembly, settings),
    ...(picture ? { project: makeProject(settings, picture, silhouette) } : {}),
  };
}

const firstWork = (): Work => ({
  picture: null,
  silhouette: null,
  design: designOf(loadSettings()),
});

/** What a file that could not be read is said to be, and what a person may do about it. */
const UNREADABLE = "That picture couldn't be read. Try another file, or save it as a PNG first.";
const UNREADABLE_KIT =
  "Something in that kit couldn't be read. Try the zip you first downloaded, not a changed copy.";
const NOT_COUNTED =
  'Something went wrong while counting the blocks. Shuffle them, then download again.';
const NOT_MADE = 'Something went wrong while making the files. Shuffle the blocks, then try again.';

/** The exporters come on their own, and may not: the connection dropped, or the app was updated. */
class DidNotLoad extends PlainError {}
async function loadExport(): Promise<typeof Exporters> {
  try {
    return await import('./export/index');
  } catch (e) {
    console.error(e);
    throw new DidNotLoad(
      'A part of this page did not load. Check your connection and try again. If that does not help, reload the page. Your settings are kept, but you will have to choose the picture again.',
    );
  }
}
const kitError = (e: unknown, otherwise: string): KitError => ({
  text: plainWords(e, otherwise),
  reload: e instanceof DidNotLoad,
});

const BLANK_WORDS: Readonly<
  Record<'picture' | 'silhouette', { readonly title: string; readonly line: string }>
> = {
  picture: {
    title: 'This picture is one plain colour',
    line: 'There is no shape in it for a shadow to draw. Choose one with a dark shape on a light ground.',
  },
  silhouette: {
    title: 'This silhouette is one plain colour',
    line: 'There is no shape in it for the blocks to form. Choose another one, or go on without it.',
  },
};

async function readPicture(file: File): Promise<Picture> {
  return makePicture(file.name || 'Pasted picture', await readPictureFile(file));
}

/** A picture out of a kit, by the same way in as a file, so that it gives the same pixels. */
async function storedPicture({ name, source, look }: StoredPicture): Promise<Picture> {
  return makePicture(name, await readPictureFile(fileFromDataUrl(source, name)), look);
}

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

/** `value`, but true only once it has stayed true for `ms`. */
function useLate(value: boolean, ms: number): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!value) {
      setLate(false);
      return undefined;
    }
    const t = setTimeout(() => {
      setLate(true);
    }, ms);
    return (): void => {
      clearTimeout(t);
    };
  }, [value, ms]);
  return value && late;
}

/** Whole seconds since `running` turned true. */
function useSeconds(running: boolean): number {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    setSeconds(0);
    if (!running) return undefined;
    const started = performance.now();
    const t = setInterval(() => {
      setSeconds(Math.floor((performance.now() - started) / 1000));
    }, 500);
    return (): void => {
      clearInterval(t);
    };
  }, [running]);
  return seconds;
}

/** "220 × 220 × 250 mm". */
const bedWords = ({ bedWidthMm, bedDepthMm, bedHeightMm }: Printer): string =>
  `${String(bedWidthMm)} × ${String(bedDepthMm)} × ${String(bedHeightMm)} mm`;

/** A touch screen turns and zooms with fingers, not a wheel. */
function coarsePointer(): boolean {
  return globalThis.matchMedia('(pointer: coarse)').matches;
}

function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement)
  );
}

export function App(): JSX.Element {
  const history = useHistory(firstWork);
  const { change, undo, redo, canUndo, canRedo } = history;
  const work = history.present;
  const { picture, silhouette, design } = work;
  const [printer, setPrinter] = useState<Printer>(() => printerOf(loadSettings()));
  const settings = useMemo(() => madeOn(design, printer), [design, printer]);
  /** The printer the open kit was made for, and the picture it came with. */
  const [kitPrinter, setKitPrinter] = useState<{
    readonly printer: Printer;
    readonly with: Picture;
  } | null>(null);
  const [chosenView, setChosenView] = useState<StageView>('on');
  /** Why there is no 3D view, once that is known. */
  const [no3d, setNo3d] = useState<'webgl' | 'chunk' | null>(null);
  const [showTarget, setShowTarget] = useState(false);
  const [showSilhouette, setShowSilhouette] = useState(true);
  /** The Download dialog, and the result it is about. */
  const [kitFor, setKitFor] = useState<Assembly | null>(null);
  const [kitSummary, setKitSummary] = useState<KitSummary | null>(null);
  /** The plates and pages of the shown result, for the details, and the paper they were counted for. */
  const [counted, setCounted] = useState<{
    readonly for: Assembly;
    readonly kit: KitSummary;
  } | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [downloadError, setDownloadError] = useState<KitError | null>(null);
  /** Files that could not be read. Each stands until another is chosen, or the person goes on without. */
  const [fileErrors, setFileErrors] = useState<Partial<Record<FileKind, string>>>({});
  /** What "Reset all" left behind: while it stands, the reset can be undone in its place. */
  const [resetWork, setResetWork] = useState<Work | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [hiddenNotes, setHiddenNotes] = useState<ReadonlySet<string>>(new Set());
  /** Where a file held over the page would go, while one is. */
  const [dragging, setDragging] = useState<'picture' | 'silhouette' | 'kit' | null>(null);
  /** The kit last saved, and for which result: the notice says so until the result changes. */
  const [downloaded, setDownloaded] = useState<{
    readonly file: string;
    readonly for: Assembly;
  } | null>(null);
  const [resetCount, setResetCount] = useState(0);
  const theme = useTheme();
  const [coarse] = useState(coarsePointer);
  const phone = useMediaQuery(PHONE_QUERY);
  const stageRef = useRef<HTMLElement | null>(null);
  const solver = useSolver();
  const { request } = solver;
  const lastAssembly = solver.result?.assembly ?? null;
  /**
   * Reading a file takes as long as the file is big, so a small one dropped second can be ready
   * first. Each choice takes a number, and only the newest may land.
   */
  const pictureChoice = useRef(0);
  const silhouetteChoice = useRef(0);
  /** The Download dialog's count: only the one asked for last may land in it. */
  const countChoice = useRef(0);

  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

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
  const shownResult = solver.result;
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
  const { bedWidthMm, bedDepthMm, bedHeightMm, paper } = settings;
  const mosaicClusterSize = silhouetteCluster(settings);
  // Lamp fields that do not go together cannot be solved: they wait for the person, with the fix.
  const [lampProblem] = useMemo(() => lampProblems(scene), [scene]);
  const lampOk = lampProblem === undefined;
  /** A picture without a shape: nothing is worked out from it. */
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

  const patch = useCallback(
    (p: Partial<Design>, key?: string): void => {
      change((w) => {
        const was = madeOn(w.design, printer);
        // Switching to manual starts from where the solver last put the lamp.
        const lamp =
          p.autoLamp === false && was.autoLamp && lastAssembly
            ? {
                lampX: Math.round(lastAssembly.scene.lamp.x),
                lampY: Math.round(lastAssembly.scene.lamp.y),
              }
            : {};
        const next = changeSettings(was, { ...p, ...lamp });
        const same = (Object.keys(next) as (keyof Settings)[]).every((k) => next[k] === was[k]);
        return same ? w : { ...w, design: designOf(next) };
      }, key);
    },
    [change, lastAssembly, printer],
  );
  /** A field's own change: nudging one slider or number is one step back, not twenty. */
  const patchField = useCallback(
    (p: Partial<Design>): void => {
      const numbers = Object.values(p).every((v) => typeof v === 'number');
      patch(p, numbers ? Object.keys(p).join() : undefined);
    },
    [patch],
  );

  const placeLamp = useCallback(
    (p: Vec2): void => {
      patch({ lampX: Math.round(p.x), lampY: Math.round(p.y) });
    },
    [patch],
  );

  const setFileError = useCallback((kind: FileKind, text: string | null): void => {
    setFileErrors(({ [kind]: _was, ...rest }) =>
      text === null ? rest : { ...rest, [kind]: text },
    );
  }, []);

  const loadPicture = useCallback(
    (file: File): void => {
      const choice = ++pictureChoice.current;
      setFileError('picture', null);
      setFileError('kit', null);
      preloadViewer();
      readPicture(file).then(
        (p) => {
          if (choice !== pictureChoice.current) return;
          change((w) => ({ ...w, picture: p }));
          setHiddenNotes(new Set());
        },
        (e: unknown) => {
          const text = plainWords(e, UNREADABLE);
          if (choice === pictureChoice.current) setFileError('picture', text);
        },
      );
    },
    [change, setFileError],
  );

  const loadSilhouette = (file: File): void => {
    const choice = ++silhouetteChoice.current;
    setFileError('silhouette', null);
    readPicture(file).then(
      (p) => {
        if (choice === silhouetteChoice.current) change((w) => ({ ...w, silhouette: p }));
      },
      (e: unknown) => {
        const text = plainWords(e, UNREADABLE);
        if (choice === silhouetteChoice.current) setFileError('silhouette', text);
      },
    );
  };

  const removeSilhouette = (): void => {
    silhouetteChoice.current++;
    setFileError('silhouette', null);
    change((w) => (w.silhouette ? { ...w, silhouette: null } : w));
  };

  const loadExample = (withHeart: boolean): void => {
    pictureChoice.current++;
    silhouetteChoice.current++;
    preloadViewer();
    setFileErrors({});
    setHiddenNotes(new Set());
    const head = examplePicture('Head (example)', headExample());
    const heart = withHeart ? examplePicture('Heart (example)', heartExample()) : null;
    change((w) => ({ ...w, picture: head, silhouette: heart }));
  };

  /**
   * A kit replaces the pictures and the design together, as one step that Undo takes back. Not the
   * printer: it may have been made for somebody else's. A note offers that one.
   */
  const openKit = useCallback(
    (file: File): void => {
      const choice = ++pictureChoice.current;
      silhouetteChoice.current++;
      setFileErrors({});
      preloadViewer();
      const open = async (): Promise<{ readonly work: Work; readonly madeFor: Printer }> => {
        const kit = await readProjectFile(file);
        const [main, other] = await Promise.all([
          storedPicture(kit.picture),
          kit.silhouette ? storedPicture(kit.silhouette) : null,
        ]);
        return {
          work: { picture: main, silhouette: other, design: designOf(kit.settings) },
          madeFor: printerOf(kit.settings),
        };
      };
      open().then(
        (opened) => {
          if (choice !== pictureChoice.current) return;
          change(() => opened.work);
          const { picture: main } = opened.work;
          setKitPrinter(main && { printer: opened.madeFor, with: main });
          setHiddenNotes(new Set());
        },
        (e: unknown) => {
          const text = plainWords(e, UNREADABLE_KIT);
          if (choice === pictureChoice.current) setFileError('kit', text);
        },
      );
    },
    [change, setFileError],
  );

  const files = useFilePickers((kind, file) => {
    if (kind === 'picture') loadPicture(file);
    else if (kind === 'silhouette') loadSilhouette(file);
    else openKit(file);
  });

  const stepBack = useCallback((step: () => void): void => {
    // A file still being read must not land on top of what was gone back to.
    pictureChoice.current++;
    silhouetteChoice.current++;
    setFileErrors({});
    step();
  }, []);

  // One listener for the whole page. A text field keeps its own undo, and behind an open dialog
  // nothing changes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const key = historyKeyOf(e);
      if (key === null || e.defaultPrevented || hasNativeUndo(e.target)) return;
      if (document.querySelector('dialog[open]')) return;
      e.preventDefault();
      if (key === 'undo' ? canUndo : canRedo) stepBack(key === 'undo' ? undo : redo);
    };
    document.addEventListener('keydown', onKey);
    return (): void => {
      document.removeEventListener('keydown', onKey);
    };
  }, [undo, redo, canUndo, canRedo, stepBack]);

  // A new error is over the view: the stage goes back to where it can be seen.
  useEffect(() => {
    if (Object.keys(fileErrors).length > 0) stageRef.current?.scrollTo({ top: 0 });
  }, [fileErrors]);

  // The first picture replaces the whole stage, and the button that chose it: the keyboard moves
  // to the heading that says what is happening. Redo in the header stays put and keeps it.
  const hasPicture = picture !== null;
  useEffect(() => {
    if (hasPicture && !document.activeElement?.closest('.hd-history')) focusStatus();
  }, [hasPicture]);

  // A picture dropped anywhere on the page, or pasted, is the picture; a kit is opened. The
  // silhouette field takes its own drops and stops them reaching here; while a
  // file is held over it, the page's message says it will be the silhouette.
  // Entering and leaving are counted, not judged by `relatedTarget` (null in
  // Safari between children), so the message does not flicker.
  useEffect(() => {
    let depth = 0;
    const targetOf = (e: DragEvent): 'picture' | 'silhouette' | 'kit' => {
      // While it is held only its type is known, not its name.
      const { items } = e.dataTransfer ?? {};
      if (Array.from(items ?? []).some((i) => /zip|json/.test(i.type))) return 'kit';
      return e.target instanceof Element && e.target.closest('[data-drop="silhouette"]')
        ? 'silhouette'
        : 'picture';
    };
    const enter = (e: DragEvent): void => {
      if (!dragHasFiles(e.dataTransfer)) return;
      depth++;
      setDragging(targetOf(e));
    };
    const over = (e: DragEvent): void => {
      if (!dragHasFiles(e.dataTransfer)) return;
      e.preventDefault();
      setDragging(targetOf(e));
    };
    const leave = (): void => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(null);
    };
    const end = (): void => {
      depth = 0;
      setDragging(null);
    };
    const drop = (e: DragEvent): void => {
      if (!dragHasFiles(e.dataTransfer)) return;
      e.preventDefault();
      const kit = kitFrom(e.dataTransfer);
      const file = pictureFrom(e.dataTransfer);
      if (kit) openKit(kit);
      else if (file) loadPicture(file);
      else setFileError('picture', NOT_A_PICTURE);
    };
    const paste = (e: ClipboardEvent): void => {
      if (isTyping(e.target)) return;
      const file = pictureFrom(e.clipboardData);
      if (!file) return;
      e.preventDefault();
      loadPicture(file);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    // Capture: a field's own drop stops the event before it bubbles to the window.
    window.addEventListener('drop', end, true);
    window.addEventListener('dragend', end);
    document.addEventListener('paste', paste);
    return (): void => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
      window.removeEventListener('drop', end, true);
      window.removeEventListener('dragend', end);
      document.removeEventListener('paste', paste);
    };
  }, [loadPicture, openKit, setFileError]);

  // Export only what the user is looking at *and* asked for: the result of the
  // current inputs (same request object), with nothing newer in flight and no
  // failure since. Anything else would ship a stale kit.
  const current =
    solver.result !== null &&
    solver.result.options === options &&
    !solver.busy &&
    solver.failure === null
      ? solver.result.assembly
      : null;

  const shownOptions = solver.result?.options;
  const elapsedMs = solver.result?.elapsedMs ?? null;
  const shownInputs = shownOptions ? INPUTS_OF.get(shownOptions) : undefined;
  /** The shown result's plates and pages. */
  const shownKit = counted !== null && counted.for === lastAssembly ? counted.kit : null;
  const shownPicture = shownInputs?.picture ?? null;
  const specks = useMemo(
    () =>
      shownPicture !== null &&
      speckled(prepare(shownPicture.tone, shownPicture.auto, shownPicture.look).mask),
    [shownPicture],
  );
  const summaryInputs = useMemo(
    () => ({
      elapsedMs,
      autoLamp: shownOptions?.autoLamp ?? true,
      ownThreshold: (shownInputs?.picture?.look.threshold ?? 'auto') !== 'auto',
      pieces: shownOptions?.pieces ?? DEFAULT_SETTINGS.pieces,
      clusterPosition: shownOptions?.clusterPosition ?? DEFAULT_SETTINGS.clusterPosition,
      speckled: specks,
      plates: shownKit?.plates ?? null,
      limit: shownOptions?.maxPieceMm,
    }),
    [elapsedMs, shownOptions, shownInputs, specks, shownKit],
  );
  const summary = useMemo(
    () => (lastAssembly ? summarise(lastAssembly, summaryInputs) : null),
    [lastAssembly, summaryInputs],
  );

  // A failure is this request's or nothing: while a new one waits, the old one is history.
  const failure =
    solver.failure !== null && solver.failure.options === options && !solver.busy
      ? failureWords(solver.failure.code, {
          hasSilhouette: silhouette !== null,
          ownThreshold: picture !== null && picture.look.threshold !== 'auto',
        })
      : null;

  const downloadBlocked = ((): string | undefined => {
    if (!picture) return 'Choose a picture first.';
    if (blank) return `The ${blank} is one plain colour, so there is no shape to make.`;
    if (lampProblem) return 'The lamp needs a change first.';
    if (failure) return "The blocks couldn't be worked out.";
    if (!current) return 'Wait until the blocks are worked out.';
    if (current.pieces.length === 0) return 'There are no blocks to print.';
    if (current === lastAssembly && summary?.blocked !== undefined) return summary.blocked;
    return undefined;
  })();

  // Counted in the background for the details, so that a big job shows before anyone asks for it.
  const countable = current !== null && current.pieces.length > 0 ? current : null;
  useEffect(() => {
    if (!countable) return undefined;
    let wanted = true;
    const t = setTimeout(() => {
      const count = async (): Promise<void> => {
        const kit = await loadExport();
        if (!wanted) return;
        const print = printOptions(countable, {
          bedWidthMm,
          bedDepthMm,
          bedHeightMm,
          paper,
          mounting,
          fittingMm,
        });
        setCounted({ for: countable, kit: kit.summariseKit(countable, print) });
      };
      // The Download dialog asks again, and says so if it fails.
      count().catch(console.error);
    }, COUNT_AFTER_MS);
    return (): void => {
      wanted = false;
      clearTimeout(t);
    };
  }, [countable, bedWidthMm, bedDepthMm, bedHeightMm, paper, mounting, fittingMm]);

  const openDownload = (): void => {
    if (!current) return;
    const choice = ++countChoice.current;
    setKitFor(current);
    setKitSummary(null);
    setDownloadError(null);
    const count = async (): Promise<KitSummary> => {
      const kit = await loadExport();
      return kit.summariseKit(current, kitOptions(current, work, settings));
    };
    count().then(
      (counted) => {
        if (choice === countChoice.current) setKitSummary(counted);
      },
      (e: unknown) => {
        const error = kitError(e, NOT_COUNTED);
        if (choice === countChoice.current) setDownloadError(error);
      },
    );
  };

  const download = async (): Promise<void> => {
    if (!current || !picture) return;
    setSaving(true);
    setDownloadError(null);
    setDownloaded(null);
    try {
      const kit = await loadExport();
      await new Promise((resolve) => setTimeout(resolve, PAINT_MS));
      const base = `${baseName(picture.name)}-shadow-kit`;
      const archive = zip(
        kit
          .buildKit(current, kitOptions(current, work, settings))
          .map((f) => ({ name: `${base}/${f.name}`, data: f.content })),
      );
      downloadBlob(new Blob([archive], { type: 'application/zip' }), `${base}.zip`);
      setDownloaded({ file: `${base}.zip`, for: current });
      setKitFor(null);
    } catch (e) {
      setDownloadError(kitError(e, NOT_MADE));
    } finally {
      setSaving(false);
    }
  };

  // --- the status heading --------------------------------------------------
  const pending = options !== null && failure === null && (solver.busy || shownOptions !== options);
  const slow = useLate(pending, QUIET_SOLVE_MS);
  const seconds = useSeconds(pending);
  // The shown result is for another picture or silhouette: its heading would be about the old one.
  const otherPicture = !samePicture(shownInputs?.picture ?? null, picture);
  const otherInputs = otherPicture || !samePicture(shownInputs?.silhouette ?? null, silhouette);
  const newPicture = pending && otherInputs;
  // A silhouette that failed leaves the blocks of the picture in view; another picture's go.
  const shown = (failure || blank) && otherPicture ? null : solver.result;

  // The person has looked at how the picture is read: the app's guess no longer needs saying.
  const lookAt = (
    which: 'picture' | 'silhouette',
    next: (look: Look) => Look,
    key?: string,
  ): void => {
    change((w) => {
      const was = w[which];
      return was ? { ...w, [which]: { ...was, look: next(was.look), guessedInvert: false } } : w;
    }, key);
  };
  /** Nudging what counts as dark is one step back; a tick of a box is a step of its own. */
  const setLook = (which: 'picture' | 'silhouette', look: Look): void => {
    const was = work[which]?.look.threshold;
    const nudged = typeof look.threshold === 'number' && look.threshold !== was;
    lookAt(which, () => look, nudged ? `${which}-threshold` : undefined);
  };
  const invert = (which: 'picture' | 'silhouette', to: boolean): void => {
    lookAt(which, (look) => turned(look, to));
  };

  const autoThreshold = (): void => {
    lookAt('picture', (look) => ({ ...look, threshold: 'auto' }));
  };
  const shuffle = (): void => {
    patch({ seed: settings.seed + 1 });
  };

  const fixes: Record<FailureFix, NoticeChoice> = {
    retry: {
      label: 'Retry',
      onClick: (): void => {
        if (options) request(options);
      },
    },
    'invert-picture': {
      label: 'Invert the picture',
      onClick: (): void => {
        invert('picture', !picture?.look.invert);
      },
    },
    'invert-silhouette': {
      label: 'Invert the silhouette',
      onClick: (): void => {
        invert('silhouette', !silhouette?.look.invert);
      },
    },
    'remove-silhouette': { label: 'Remove the silhouette', onClick: removeSilhouette },
    'auto-threshold': { label: 'Choose what is dark for me', onClick: autoThreshold },
    'default-lamp': {
      label: 'Use the usual lamp',
      onClick: (): void => {
        patch(lampOf(DEFAULT_SETTINGS));
      },
    },
    'default-cluster': {
      label: 'Use the usual size',
      onClick: (): void => {
        patch({ clusterPosition: DEFAULT_SETTINGS.clusterPosition });
      },
    },
    'default-printer': {
      label: 'Use the usual printer size',
      onClick: (): void => {
        setPrinter({ ...DEFAULT_PRINTER, paper });
      },
    },
  };

  let tone: StatusTone;
  let title: string;
  let line: string | undefined;
  /** Said before the line, in bold: what a large job takes. */
  let cost: string | undefined;
  /** What the heading asks for, beside it. */
  let choices: readonly NoticeChoice[] = [];
  if (blank) {
    tone = 'error';
    ({ title, line } = BLANK_WORDS[blank]);
    choices = [
      {
        label: `Choose another ${blank}`,
        leads: true,
        onClick: (): void => {
          files.choose(blank);
        },
      },
      ...(blank === 'silhouette' ? [fixes['remove-silhouette']] : []),
    ];
  } else if (lampProblem) {
    tone = 'warn';
    title = 'The lamp needs a change first';
    line = lampProblem.text;
    choices = [
      {
        label: lampProblem.fix.label,
        onClick: (): void => {
          patch(lampProblem.fix.patch);
        },
      },
    ];
  } else if (failure) {
    tone = 'error';
    title = failure.title;
    line = failure.line;
    choices = failure.fixes.map((f) => fixes[f]);
  } else if (!summary || newPicture || (slow && pending)) {
    tone = 'info';
    title = summary && !newPicture ? 'Updating the blocks…' : 'Working out the blocks…';
    line =
      summary && !newPicture
        ? 'The view shows the last result until the new one is ready.'
        : `It takes a few seconds${seconds > 0 ? ` · ${String(seconds)} s` : ''}`;
  } else {
    tone = summary.tone;
    title = summary.title;
    ({ line, cost } = summary);
  }

  const shownDownload = downloaded !== null && downloaded.for === current ? downloaded : null;

  const announce = ((): string => {
    if (tone === 'info' || tone === 'error') return '';
    if (lampProblem) return `${title}. ${lampProblem.text}`;
    return shownDownload !== null ? `${title}. Kit downloaded.` : title;
  })();

  const runNote = (action: NoteAction): void => {
    switch (action.kind) {
      case 'settings':
        patch(action.patch);
        break;
      case 'shuffle':
        shuffle();
        break;
      case 'auto-threshold':
        autoThreshold();
        break;
      case 'remove-silhouette':
        removeSilhouette();
        break;
      case 'show-printer':
        // On screen first, so that there is a field to go to.
        flushSync(() => {
          setSheetOpen(true);
          setMoreOpen(true);
        });
        document.getElementById(PRINT_HEIGHT_ID)?.focus();
        break;
      case 'show-threshold':
        flushSync(() => {
          setSheetOpen(true);
        });
        document.getElementById(thresholdId('picture'))?.focus();
        break;
      case 'choose-picture':
        files.choose('picture');
        break;
    }
  };
  const noteChoice = (action: NoteAction): NoticeChoice => ({
    label: action.label,
    leads: LEADING.has(action.kind),
    onClick: (): void => {
      runNote(action);
    },
  });

  const hideNote = (key: string) => (): void => {
    setHiddenNotes((was) => new Set([...was, key]));
  };
  /** Every note that holds; the ones hidden are left out where they are drawn. */
  const allNotes: StageNote[] = [];
  if (shownDownload !== null) {
    allNotes.push({
      key: 'downloaded',
      tone: 'info',
      title: 'Kit downloaded.',
      text: `${shownDownload.file} has the blocks to print, a template to place them by, the gnomon and a guide. Start with guide.html.`,
      onHide: (): void => {
        setDownloaded(null);
      },
    });
  }
  if (
    kitPrinter !== null &&
    picture?.tone === kitPrinter.with.tone &&
    !sameBed(kitPrinter.printer, printer)
  ) {
    const key = `kit-printer ${bedWords(kitPrinter.printer)} ${bedWords(printer)}`;
    allNotes.push({
      key,
      tone: 'info',
      title: `This kit was made for a ${bedWords(kitPrinter.printer)} printer.`,
      text: `The blocks shown are for yours, ${bedWords(printer)}, so they may differ from the ones in the kit.`,
      choices: [
        {
          label: 'Use that printer',
          onClick: (): void => {
            setPrinter({ ...kitPrinter.printer, paper });
          },
        },
      ],
      onHide: hideNote(key),
    });
  }
  if (picture?.guessedInvert) {
    allNotes.push({
      key: 'inverted',
      tone: 'info',
      title: 'Light on dark?',
      text: 'This picture looks like a light shape on a dark ground, so it was inverted.',
      choices: [
        {
          label: 'Keep it as it was',
          onClick: (): void => {
            invert('picture', false);
          },
        },
      ],
      onHide: hideNote('inverted'),
    });
  }
  // A shape cut out of a large page can itself be small.
  const smallShape = preparedPicture?.trimmed ? smallSize(preparedPicture.mask) : null;
  const small = picture?.small ?? smallShape;
  if (small && !blank) {
    allNotes.push({
      key: 'small',
      tone: 'info',
      title: 'This picture is very small.',
      text: `${picture?.small ? 'It' : 'Its shape'} is ${String(small.width)} × ${String(small.height)} pixels, so the shadow's outline has steps. A bigger copy of it gives a smoother one.`,
      onHide: hideNote('small'),
    });
  }
  if (no3d !== null) {
    allNotes.push({
      key: 'no-3d',
      tone: 'info',
      title: 'The shadow is shown flat.',
      text:
        no3d === 'webgl'
          ? 'This browser cannot draw the 3D view. Everything else works, the download too.'
          : 'The 3D view did not load. Everything else works. To try it again, reload the page; download the kit first, and you can open it afterwards.',
      onHide: hideNote('no-3d'),
    });
  }
  if (summary && !blank && !failure && !lampProblem && !newPicture) {
    for (const n of summary.notes) {
      const key = noteKey(n);
      allNotes.push({
        key,
        tone: n.info ? 'info' : 'warn',
        title: n.title,
        text: n.text,
        choices: [n.action, n.other].filter((a) => a !== undefined).map(noteChoice),
        onHide: hideNote(key),
      });
    }
  }
  // A height the person set is theirs, and a larger picture may have left it far behind. When the
  // result already says what the height does wrong, that note has the better advice.
  const better = betterHeight(settings);
  const heightKey = `height ${String(settings.boardLongMm)} ${String(settings.lampHeightMm)}`;
  const heightSaid =
    lastAssembly?.reasons.some((r) => r.code === 'printer-too-low' || r.code === 'lamp-too-high') ??
    false;
  if (better !== null && picture && !blank && !lampProblem && !heightSaid) {
    const low = settings.lampHeightMm < better;
    allNotes.push({
      key: heightKey,
      tone: 'info',
      title: low ? 'Your light is low for this size.' : 'Your light is high for this size.',
      text: `It is ${lengthWords(settings.lampHeightMm)} from the surface; about ${lengthWords(better)} suits a picture of ${lengthWords(settings.boardLongMm)}.${
        low
          ? ' A low light needs more blocks, farther from the bulb.'
          : ' A high light needs taller blocks and more filament.'
      }`,
      choices: [
        {
          label: `Use ${lengthWords(better)}`,
          onClick: (): void => {
            patch({ autoHeight: true });
          },
        },
      ],
      onHide: hideNote(heightKey),
    });
  }
  const notes = allNotes.filter((n) => !hiddenNotes.has(n.key));
  const silhouetteChip: OutlineChip[] =
    silhouette !== null
      ? [
          {
            label: 'Silhouette outline',
            pressed: showSilhouette,
            swatch: '--outline-silhouette',
            onToggle: (): void => {
              setShowSilhouette(!showSilhouette);
            },
          },
        ]
      : [];

  const view: StageView = no3d === null ? chosenView : 'flat';
  const flat = view === 'flat';
  const placeWords = settings.autoLamp
    ? ''
    : `${coarse ? 'Tap' : 'Click'} the picture to place the lamp. `;

  // Where the next step is, whatever the rail is scrolled to: an error in it can be far off screen.
  const banner = FILE_KINDS.map((kind) => {
    const text = fileErrors[kind];
    if (text === undefined) return null;
    const goOn = (): void => {
      setFileError(kind, null);
      focusStatus();
    };
    const chooseAnother = {
      label: kind === 'kit' ? 'Open another kit' : `Choose another ${kind}`,
      onClick: (): void => {
        files.choose(kind);
      },
    };
    return (
      <Notice
        key={kind}
        tone="error"
        title={`The ${kind} couldn't be opened.`}
        choices={[
          chooseAnother,
          {
            label: kind === 'silhouette' && !silhouette ? 'Go on without one' : 'Keep what is here',
            onClick: goOn,
          },
        ]}
      >
        {text}
      </Notice>
    );
  });

  const stage = picture ? (
    <Stage
      tone={tone}
      title={title}
      line={
        cost === undefined ? (
          line
        ) : (
          <>
            <strong className="k-status__cost">{cost}</strong> {line}
          </>
        )
      }
      announce={announce}
      alert={tone === 'error' ? `${title}. ${line}` : ''}
      action={choices.map((c) => (
        <Button
          key={c.label}
          variant="secondary"
          icon={c.label === fixes.retry.label ? 'refresh' : undefined}
          onClick={(): void => {
            c.onClick();
            if (c.leads) return;
            // The button goes with the problem: the heading says what came of it.
            focusStatus();
          }}
        >
          {c.label}
        </Button>
      ))}
      view={view}
      onView={setChosenView}
      no3d={no3d === null ? undefined : 'The 3D view is not available here.'}
      banner={banner}
      notes={
        <StageNotes
          notes={notes}
          hidden={allNotes.length - notes.length}
          onShowHidden={(): void => {
            setHiddenNotes(new Set());
          }}
        />
      }
      viewer={
        <>
          {no3d === null && (
            // Kept while the flat view is shown, so that coming back is instant and as it was left.
            <div className="viewer-hold" data-hidden={flat ? 'true' : undefined}>
              <ViewerBoundary
                onFail={(): void => {
                  setNo3d('chunk');
                }}
              >
                <Suspense fallback={<div className="viewer" />}>
                  <Viewer3D
                    scene={scene}
                    assembly={shown?.assembly ?? null}
                    litBoard={shown?.litBoard ?? null}
                    lampOn={chosenView !== 'off'}
                    outlines={outlines}
                    onBoardClick={settings.autoLamp ? null : placeLamp}
                    scheme={theme.scheme}
                    resetCount={resetCount}
                    onFail={(): void => {
                      setNo3d('webgl');
                    }}
                  />
                </Suspense>
              </ViewerBoundary>
            </div>
          )}
          {flat && (
            <FlatView
              scene={scene}
              assembly={shown?.assembly ?? null}
              picture={shown?.options.target ?? target}
              onBoardClick={settings.autoLamp ? null : placeLamp}
            />
          )}
        </>
      }
      pill={(!lastAssembly || newPicture) && pending ? 'Working out the blocks…' : null}
      caption={
        placeWords +
        (flat
          ? "The shadow straight on, with the picture's outline."
          : coarse
            ? 'Drag sideways to turn, pinch to zoom.'
            : 'Drag to turn, scroll to zoom.')
      }
      controls={
        flat ? (
          <FlatLegend />
        ) : (
          <ViewControls
            outlines={[
              {
                label: 'Picture outline',
                pressed: showTarget,
                swatch: '--outline-picture',
                onToggle: (): void => {
                  setShowTarget(!showTarget);
                },
              },
              ...silhouetteChip,
            ]}
            onResetView={(): void => {
              setResetCount(resetCount + 1);
            }}
          />
        )
      }
    />
  ) : (
    <EmptyState
      onChoose={(): void => {
        files.choose('picture');
      }}
      onExample={loadExample}
      onKit={(): void => {
        files.choose('kit');
      }}
      error={fileErrors.picture ?? fileErrors.kit ?? null}
    />
  );

  const controls = (
    <Controls
      settings={settings}
      scene={scene}
      onChange={patchField}
      onPrinter={(p): void => {
        setPrinter({ ...printer, ...p });
      }}
      picture={pictureView}
      silhouette={silhouetteView}
      onPicture={loadPicture}
      onSilhouette={loadSilhouette}
      onClearSilhouette={removeSilhouette}
      onPictureReject={(text): void => {
        setFileError('picture', text);
      }}
      onSilhouetteReject={(text): void => {
        setFileError('silhouette', text);
      }}
      onExample={loadExample}
      onChoose={files.choose}
      onShuffle={shuffle}
      onLookPicture={(look): void => {
        setLook('picture', look);
      }}
      onLookSilhouette={(look): void => {
        setLook('silhouette', look);
      }}
      onInvertPicture={(to): void => {
        invert('picture', to);
      }}
      onInvertSilhouette={(to): void => {
        invert('silhouette', to);
      }}
      phone={phone}
      theme={theme.choice}
      onTheme={theme.setChoice}
      onReset={(): void => {
        const reset = { ...work, design: designOf(resetKeys(settings)) };
        change(() => reset);
        setResetWork(reset);
      }}
      moreOpen={moreOpen}
      onMoreOpen={setMoreOpen}
      justReset={resetWork === work}
      onUndoReset={undo}
      details={
        summary && shown ? (
          <Readout
            summary={summary}
            print={shownKit ? printRows(shownKit) : []}
            stale={pending || failure !== null || !lampOk}
          />
        ) : null
      }
    />
  );

  return (
    <div className="ws" data-sheet={phone && picture ? 'true' : undefined}>
      <div className="ws-header">
        <Header
          pictureName={picture?.name ?? null}
          downloadBlocked={downloadBlocked}
          showDownload={picture !== null}
          downloading={saving}
          onDownload={openDownload}
          canUndo={canUndo}
          canRedo={canRedo}
          onUndo={(): void => {
            stepBack(undo);
          }}
          onRedo={(): void => {
            stepBack(redo);
          }}
        />
      </div>
      <div className="ws-body">
        {!(phone && picture) && (
          <aside className="ws-rail" aria-label="Picture and settings">
            {controls}
          </aside>
        )}
        <main ref={stageRef} className="ws-stage">
          {stage}
        </main>
        {phone && picture && (
          <Sheet
            label="Picture and settings"
            title="Picture, size and blocks"
            open={sheetOpen}
            onOpen={(open): void => {
              setSheetOpen(open);
              // The view is what the sliders are moved for: not scrolled away under the sheet.
              if (open) stageRef.current?.scrollTo({ top: 0 });
            }}
          >
            {controls}
          </Sheet>
        )}
      </div>
      {kitFor !== null && kitFor === current && (
        <KitDialog
          summary={kitSummary}
          big={kitSummary && bigPrint(kitFor, kitSummary.plates, usableBed(settings))}
          onSmaller={(fix): void => {
            setKitFor(null);
            runNote(fix);
            focusStatus();
          }}
          saving={saving}
          error={downloadError}
          onDownload={(): void => {
            // Without its summary the part that makes the kit never arrived: ask for it again.
            if (kitSummary) void download();
            else openDownload();
          }}
          onClose={(): void => {
            setKitFor(null);
          }}
        />
      )}
      {files.inputs}
      {dragging !== null && (
        <div className="dropzone" aria-hidden="true">
          <span className="k-pill">
            {dragging === 'kit' ? 'Drop to open the kit' : `Drop to use it as the ${dragging}`}
          </span>
        </div>
      )}
    </div>
  );
}
