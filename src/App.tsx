/**
 * Wiring: picture → board-sized mask → worker solve → 3D view and readout.
 *
 * The board takes its aspect from the picture. Masks are built on the main
 * thread at the solver's own pitch so the worker does no resampling of its
 * own, and solves are debounced so a burst of edits costs one solve.
 *
 * Layout is the insert generator's workspace: a header with the one Download,
 * the rail (the picture and the few controls) and the stage (status, notes,
 * the 3D view). A first visit, with no picture yet, shows its own stage.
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
import { placeSilhouette } from './core/mosaic';
import { type Mask, type RasterImage, binarize, gridAtResolution } from './core/raster';
import { defaultScene } from './core/scene';
import { DEFAULT_SOLVER_MM_PER_PX, type SolveOptions } from './core/solve';
import { type Assembly, type Scene, type Vec2 } from './core/types';
import {
  downloadBlob,
  dragHasFiles,
  invertRaster,
  isSeeThrough,
  type LoadedPicture,
  looksInverted,
  maskToDataUrl,
  pictureFrom,
  type PixelSize,
  rasterToDataUrl,
  readPictureFile,
} from './io/imageLoader';
import { baseName, zip } from './io/zip';
import { Controls } from './ui/Controls';
import { EmptyState } from './ui/EmptyState';
import { clampTo, lampReach } from './ui/fieldRules';
import { Header } from './ui/Header';
import { NOT_A_PICTURE, type PictureView } from './ui/ImageDrop';
import { Button } from './ui/kit/Button';
import { Notice, type NoticeChoice } from './ui/kit/Notice';
import { focusStatus } from './ui/kit/statusFocus';
import { type StatusTone } from './ui/kit/StatusHeading';
import { lampFits, lampProblems } from './ui/lampRules';
import { loadSettings, saveSettings } from './ui/persist';
import { boardMask, fitMask, headExample, heartExample, maskOutline } from './ui/pictures';
import { Readout } from './ui/Readout';
import { type Settings, resetKeys } from './ui/settings';
import { Stage, type OutlineChip } from './ui/Stage';
import { type StageNote, StageNotes } from './ui/StageNotes';
import { type FailureFix, type NoteAction, failureWords, noteKey, summarise } from './ui/summary';
import { useTheme } from './ui/theme';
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
/** Outline overlays are drawn from a ~1 mm mask: finer than the line, far fewer segments. */
const OUTLINE_MM_PER_PX = 1;
/**
 * A solve for the same picture shorter than this changes nothing on screen but the result: no
 * "working" flash. A new picture says it is being worked on at once: the old heading would be wrong.
 */
const QUIET_SOLVE_MS = 700;

/** Which picture and silhouette each request was made from, so a result can say whose it is. */
const INPUTS_OF = new WeakMap<SolveOptions, readonly [Picture | null, Picture | null]>();

/** The slice of `src/export` this file relies on, stated so the contract is explicit. */
interface KitModule {
  readonly buildKit: (assembly: Assembly) => readonly {
    readonly name: string;
    readonly content: string | ArrayBuffer;
    readonly mime: string;
  }[];
}

interface Picture {
  readonly name: string;
  /** As the shadow is made from it: opaque, transparency read as shape or as white. */
  readonly image: RasterImage;
  /** As given. */
  readonly originalUrl: string;
  readonly seeThrough: boolean;
  /** The file's size when it is too small for a smooth outline. */
  readonly small: PixelSize | null;
  /** Light shape on dark: swap light and dark before the threshold. */
  readonly invert: boolean;
  /** The invert was the app's guess, not the person's: say so. */
  readonly guessedInvert: boolean;
}

function makePicture(name: string, loaded: LoadedPicture, threshold: number): Picture {
  const { image, original, small } = loaded;
  const invert = looksInverted(binarize(image, threshold));
  return {
    name,
    image,
    originalUrl: rasterToDataUrl(original),
    seeThrough: isSeeThrough(original),
    small,
    invert,
    guessedInvert: invert,
  };
}

async function readPicture(file: File, threshold: number): Promise<Picture> {
  return makePicture(file.name || 'Pasted picture', await readPictureFile(file), threshold);
}

function examplePicture(name: string, image: RasterImage, threshold: number): Picture {
  return makePicture(name, { image, original: image, small: null }, threshold);
}

function maskOf(picture: Picture | null, threshold: number): Mask | null {
  if (!picture) return null;
  return binarize(picture.invert ? invertRaster(picture.image) : picture.image, threshold);
}

function view(picture: Picture | null, mask: Mask | null): PictureView | null {
  return picture && mask
    ? {
        name: picture.name,
        originalUrl: picture.originalUrl,
        seeThrough: picture.seeThrough,
        maskUrl: maskToDataUrl(mask),
      }
    : null;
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

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function App(): JSX.Element {
  const [picture, setPicture] = useState<Picture | null>(null);
  const [silhouette, setSilhouette] = useState<Picture | null>(null);
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [lampOn, setLampOn] = useState(true);
  const [showTarget, setShowTarget] = useState(false);
  const [showSilhouette, setShowSilhouette] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [pictureError, setPictureError] = useState<string | null>(null);
  const [silhouetteError, setSilhouetteError] = useState<string | null>(null);
  const [hiddenNotes, setHiddenNotes] = useState<ReadonlySet<string>>(new Set());
  /** Where a file held over the page would go, while one is. */
  const [dragging, setDragging] = useState<'picture' | 'silhouette' | null>(null);
  /** The kit last saved, and for which result: the notice says so until the result changes. */
  const [downloaded, setDownloaded] = useState<{
    readonly file: string;
    readonly for: Assembly;
  } | null>(null);
  const [resetCount, setResetCount] = useState(0);
  const theme = useTheme();
  const [coarse] = useState(coarsePointer);
  const solver = useSolver();
  const { request } = solver;
  const lastAssembly = solver.result?.assembly ?? null;
  /**
   * Reading a file takes as long as the file is big, so a small one dropped second can be ready
   * first. Each choice takes a number, and only the newest may land.
   */
  const pictureChoice = useRef(0);
  const silhouetteChoice = useRef(0);

  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

  const aspect = picture ? picture.image.width / picture.image.height : 1;
  const {
    boardLongMm,
    lampHeightMm,
    glassDiameterMm,
    emitterLateralMm,
    emitterAxialMm,
    lampX,
    lampY,
  } = settings;
  const scene = useMemo((): Scene => {
    const base = defaultScene(aspect, boardLongMm);
    const { width, height } = base.board;
    return {
      board: base.board,
      lamp: {
        ...base.lamp,
        // A lamp placed on a larger board stays at the edge of this one; the fields show it there.
        x: clampTo(lampX, lampReach(width)),
        y: clampTo(lampY, lampReach(height)),
        heightMm: lampHeightMm,
        glassDiameterMm,
        emitterLateralMm,
        emitterAxialMm,
      },
    };
  }, [
    aspect,
    boardLongMm,
    lampHeightMm,
    glassDiameterMm,
    emitterLateralMm,
    emitterAxialMm,
    lampX,
    lampY,
  ]);

  const { width: boardW, height: boardH } = scene.board;
  const solverGrid = useMemo(
    () => gridAtResolution({ width: boardW, height: boardH }, DEFAULT_SOLVER_MM_PER_PX),
    [boardW, boardH],
  );
  const outlineGrid = useMemo(
    () => gridAtResolution({ width: boardW, height: boardH }, OUTLINE_MM_PER_PX),
    [boardW, boardH],
  );

  const { threshold } = settings;
  const pictureMask = useMemo(() => maskOf(picture, threshold), [picture, threshold]);
  const silhouetteMask = useMemo(() => maskOf(silhouette, threshold), [silhouette, threshold]);
  // Thumbnails show the mask the solver sees, so the threshold is visible.
  const pictureView = useMemo(() => view(picture, pictureMask), [picture, pictureMask]);
  const silhouetteView = useMemo(
    () => view(silhouette, silhouetteMask),
    [silhouette, silhouetteMask],
  );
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
      shownResult.options.solverMmPerPx ?? DEFAULT_SOLVER_MM_PER_PX,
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

  const { pieces, clusterSize, gapMm, seed, autoLamp, tileStyle } = settings;
  // Lamp fields that do not go together cannot be solved: they wait for the person, with the fix.
  const lampOk = lampFits(settings);
  const lampProblem = lampOk ? undefined : lampProblems(settings)[0];
  const options = useMemo((): SolveOptions | null => {
    if (!target || !lampOk) return null;
    const made: SolveOptions = {
      scene,
      target,
      ...(silhouetteBoard ? { silhouette: silhouetteBoard, tileStyle } : {}),
      pieces,
      clusterSize,
      gapMm,
      seed,
      autoLamp,
    };
    INPUTS_OF.set(made, [picture, silhouette]);
    return made;
  }, [
    scene,
    target,
    lampOk,
    silhouetteBoard,
    tileStyle,
    pieces,
    clusterSize,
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
    (p: Partial<Settings>): void => {
      setSettings((s) => {
        // Switching to manual starts from where the solver last put the lamp.
        if (p.autoLamp === false && s.autoLamp && lastAssembly) {
          const { x, y } = lastAssembly.scene.lamp;
          return { ...s, ...p, lampX: Math.round(x), lampY: Math.round(y) };
        }
        return { ...s, ...p };
      });
    },
    [lastAssembly],
  );

  const placeLamp = useCallback(
    (p: Vec2): void => {
      patch({ lampX: Math.round(p.x), lampY: Math.round(p.y) });
    },
    [patch],
  );

  const loadPicture = useCallback(
    (file: File): void => {
      const choice = ++pictureChoice.current;
      setPictureError(null);
      preloadViewer();
      readPicture(file, threshold).then(
        (p) => {
          if (choice !== pictureChoice.current) return;
          setPicture(p);
          setHiddenNotes(new Set());
        },
        (e: unknown) => {
          if (choice === pictureChoice.current) setPictureError(message(e));
        },
      );
    },
    [threshold],
  );

  const loadSilhouette = (file: File): void => {
    const choice = ++silhouetteChoice.current;
    setSilhouetteError(null);
    readPicture(file, threshold).then(
      (p) => {
        if (choice === silhouetteChoice.current) setSilhouette(p);
      },
      (e: unknown) => {
        if (choice === silhouetteChoice.current) setSilhouetteError(message(e));
      },
    );
  };

  const removeSilhouette = (): void => {
    silhouetteChoice.current++;
    setSilhouetteError(null);
    setSilhouette(null);
  };

  const loadExample = (withHeart: boolean): void => {
    pictureChoice.current++;
    silhouetteChoice.current++;
    preloadViewer();
    setPictureError(null);
    setSilhouetteError(null);
    setHiddenNotes(new Set());
    setPicture(examplePicture('Head (example)', headExample(), threshold));
    setSilhouette(withHeart ? examplePicture('Heart (example)', heartExample(), threshold) : null);
  };

  // The first picture replaces the whole stage, and the button that chose it: the keyboard moves
  // to the heading that says what is happening.
  const hasPicture = picture !== null;
  useEffect(() => {
    if (hasPicture) focusStatus();
  }, [hasPicture]);

  // A picture dropped anywhere on the page, or pasted, is the picture. The
  // silhouette field takes its own drops and stops them reaching here; while a
  // file is held over it, the page's message says it will be the silhouette.
  // Entering and leaving are counted, not judged by `relatedTarget` (null in
  // Safari between children), so the message does not flicker.
  useEffect(() => {
    let depth = 0;
    const targetOf = (e: DragEvent): 'picture' | 'silhouette' =>
      e.target instanceof Element && e.target.closest('[data-drop="silhouette"]')
        ? 'silhouette'
        : 'picture';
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
      const file = pictureFrom(e.dataTransfer);
      if (file) loadPicture(file);
      else setPictureError(NOT_A_PICTURE);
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
  }, [loadPicture]);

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
  const solvedAutoLamp = shownOptions?.autoLamp ?? true;
  const summary = useMemo(
    () => (lastAssembly ? summarise(lastAssembly, { elapsedMs, autoLamp: solvedAutoLamp }) : null),
    [lastAssembly, elapsedMs, solvedAutoLamp],
  );

  // A failure is this request's or nothing: while a new one waits, the old one is history.
  const failure =
    solver.failure !== null && solver.failure.options === options && !solver.busy
      ? failureWords(solver.failure.message, silhouette !== null)
      : null;

  const downloadBlocked = ((): string | undefined => {
    if (!picture) return 'Choose a picture first.';
    if (downloading) return 'The kit is being prepared.';
    if (lampProblem) return 'The lamp needs a change first.';
    if (failure) return "The blocks couldn't be worked out.";
    if (!current) return 'Wait until the blocks are worked out.';
    if (current.pieces.length === 0) return 'There are no blocks to print.';
    if (current === lastAssembly && summary?.blocked !== undefined) return summary.blocked;
    return undefined;
  })();

  const download = async (): Promise<void> => {
    if (!current || !picture) return;
    setDownloading(true);
    setDownloadError(null);
    setDownloaded(null);
    try {
      // Lazy: the exporters are heavy and only needed on this click.
      const kit: KitModule = await import('./export/index');
      const base = `${baseName(picture.name)}-shadow-kit`;
      const archive = zip(
        kit.buildKit(current).map((f) => ({ name: `${base}/${f.name}`, data: f.content })),
      );
      downloadBlob(new Blob([archive], { type: 'application/zip' }), `${base}.zip`);
      setDownloaded({ file: `${base}.zip`, for: current });
    } catch (e) {
      setDownloadError(message(e));
    } finally {
      setDownloading(false);
    }
  };

  // --- the status heading --------------------------------------------------
  const pending = options !== null && failure === null && (solver.busy || shownOptions !== options);
  const slow = useLate(pending, QUIET_SOLVE_MS);
  const seconds = useSeconds(pending);
  // The shown result is for another picture or silhouette: its heading would be about the old one.
  const shownInputs = shownOptions ? INPUTS_OF.get(shownOptions) : undefined;
  const otherPicture = shownInputs?.[0] !== picture;
  const otherInputs = otherPicture || shownInputs[1] !== silhouette;
  const newPicture = pending && otherInputs;
  // A silhouette that failed leaves the blocks of the picture in view; another picture's go.
  const shown = failure && otherPicture ? null : solver.result;

  const invertPicture = (invert: boolean): void => {
    if (picture) setPicture({ ...picture, invert, guessedInvert: false });
  };
  const invertSilhouette = (invert: boolean): void => {
    if (silhouette) setSilhouette({ ...silhouette, invert, guessedInvert: false });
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
        invertPicture(!picture?.invert);
      },
    },
    'invert-silhouette': {
      label: 'Invert the silhouette',
      onClick: (): void => {
        invertSilhouette(!silhouette?.invert);
      },
    },
    'remove-silhouette': { label: 'Remove the silhouette', onClick: removeSilhouette },
  };

  let tone: StatusTone;
  let title: string;
  let line: string | undefined;
  /** What the heading asks for, beside it. */
  let choices: readonly NoticeChoice[] = [];
  if (lampProblem) {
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
    line = summary.line;
  }

  const shownDownload = downloaded !== null && downloaded.for === current ? downloaded : null;

  const announce = ((): string => {
    if (tone === 'info' || tone === 'error') return '';
    if (lampProblem) return `${title}. ${lampProblem.text}`;
    return shownDownload !== null ? `${title}. Kit downloaded.` : title;
  })();

  const runNote = (action: NoteAction): void => {
    switch (action.kind) {
      case 'board':
        patch({ boardLongMm: action.boardLongMm });
        break;
      case 'auto-lamp':
        patch({ autoLamp: true });
        break;
      case 'remove-silhouette':
        removeSilhouette();
        break;
    }
  };

  const hideNote = (key: string) => (): void => {
    setHiddenNotes((was) => new Set([...was, key]));
  };
  const notes: StageNote[] = [];
  if (shownDownload !== null) {
    notes.push({
      key: 'downloaded',
      tone: 'info',
      title: 'Kit downloaded.',
      text: `${shownDownload.file} has the blocks to print, a template to place them by, the gnomon and a guide. Start with assembly.md.`,
      onHide: (): void => {
        setDownloaded(null);
      },
    });
  }
  if (picture?.guessedInvert && !hiddenNotes.has('inverted')) {
    notes.push({
      key: 'inverted',
      tone: 'info',
      title: 'Light on dark?',
      text: 'This picture looks like a light shape on a dark ground, so it was inverted.',
      secondary: {
        label: 'Keep it as it was',
        onClick: (): void => {
          invertPicture(false);
        },
      },
      onHide: hideNote('inverted'),
    });
  }
  if (picture?.small && !hiddenNotes.has('small')) {
    const { width, height } = picture.small;
    notes.push({
      key: 'small',
      tone: 'info',
      title: 'This picture is very small.',
      text: `It is ${String(width)} × ${String(height)} pixels, so the shadow's outline has steps. A bigger copy of it gives a smoother one.`,
      onHide: hideNote('small'),
    });
  }
  if (summary && !failure && !lampProblem && !newPicture) {
    for (const n of summary.notes) {
      const { action } = n;
      const key = noteKey(n);
      if (hiddenNotes.has(key)) continue;
      notes.push({
        key,
        tone: 'warn',
        title: n.title,
        text: n.text,
        primary: action && {
          label: action.label,
          onClick: (): void => {
            runNote(action);
          },
        },
        onHide: hideNote(key),
      });
    }
  }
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

  const stage = picture ? (
    <Stage
      tone={tone}
      title={title}
      line={line}
      announce={announce}
      alert={tone === 'error' ? `${title}. ${line}` : ''}
      action={choices.map((c) => (
        <Button
          key={c.label}
          variant="secondary"
          icon={c.label === fixes.retry.label ? 'refresh' : undefined}
          onClick={(): void => {
            c.onClick();
            // The button goes with the problem: the heading says what came of it.
            focusStatus();
          }}
        >
          {c.label}
        </Button>
      ))}
      lampOn={lampOn}
      onLamp={setLampOn}
      banner={
        downloadError !== null ? (
          <Notice
            tone="error"
            title="The kit couldn't be made."
            primary={{
              label: 'Try again',
              onClick: (): void => {
                void download();
                focusStatus();
              },
            }}
            onClose={(): void => {
              setDownloadError(null);
              focusStatus();
            }}
          >
            {downloadError}
          </Notice>
        ) : null
      }
      notes={<StageNotes notes={notes} />}
      viewer={
        <ViewerBoundary>
          <Suspense fallback={<div className="viewer" />}>
            <Viewer3D
              scene={scene}
              assembly={shown?.assembly ?? null}
              litBoard={shown?.litBoard ?? null}
              lampOn={lampOn}
              outlines={outlines}
              onBoardClick={settings.autoLamp ? null : placeLamp}
              scheme={theme.scheme}
              resetCount={resetCount}
            />
          </Suspense>
        </ViewerBoundary>
      }
      pill={(!lastAssembly || newPicture) && pending ? 'Working out the blocks…' : null}
      caption={`${settings.autoLamp ? '' : `${coarse ? 'Tap' : 'Click'} the board to place the lamp. `}${
        coarse ? 'Drag sideways to turn, pinch to zoom.' : 'Drag to turn, scroll to zoom.'
      }`}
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
  ) : (
    <EmptyState onFile={loadPicture} onExample={loadExample} error={pictureError} />
  );

  return (
    <div className="ws">
      <div className="ws-header">
        <Header
          pictureName={picture?.name ?? null}
          downloadBlocked={downloadBlocked}
          showDownload={picture !== null}
          downloading={downloading}
          onDownload={(): void => {
            void download();
          }}
        />
      </div>
      <div className="ws-body">
        <aside className="ws-rail" aria-label="Picture and settings">
          <Controls
            settings={settings}
            board={scene.board}
            onChange={patch}
            picture={pictureView}
            silhouette={silhouetteView}
            pictureError={picture ? pictureError : null}
            silhouetteError={silhouetteError}
            onPicture={loadPicture}
            onSilhouette={loadSilhouette}
            onClearSilhouette={removeSilhouette}
            onPictureReject={setPictureError}
            onSilhouetteReject={setSilhouetteError}
            onExample={loadExample}
            onShuffle={(): void => {
              patch({ seed: settings.seed + 1 });
            }}
            invertPicture={picture?.invert ?? false}
            invertSilhouette={silhouette?.invert ?? false}
            onInvertPicture={invertPicture}
            onInvertSilhouette={invertSilhouette}
            theme={theme.choice}
            onTheme={theme.setChoice}
            onReset={(): void => {
              setSettings(resetKeys(settings));
            }}
            onRestore={setSettings}
            details={
              summary && shown ? (
                <Readout summary={summary} stale={pending || failure !== null || !lampOk} />
              ) : null
            }
          />
        </aside>
        <main className="ws-stage">{stage}</main>
      </div>
      {dragging !== null && (
        <div className="dropzone" aria-hidden="true">
          <span className="k-pill">{`Drop to use it as the ${dragging}`}</span>
        </div>
      )}
    </div>
  );
}
