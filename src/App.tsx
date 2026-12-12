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

import { type JSX, useCallback, useEffect, useMemo, useState } from 'react';
import { placeSilhouette } from './core/mosaic';
import { type Mask, type RasterImage, binarize, gridAtResolution } from './core/raster';
import { defaultScene } from './core/scene';
import { DEFAULT_SOLVER_MM_PER_PX, type SolveOptions } from './core/solve';
import { type Assembly, type Scene, type Vec2 } from './core/types';
import {
  downloadBlob,
  dragHasFiles,
  invertRaster,
  loadImageFromFile,
  looksInverted,
  maskToDataUrl,
  pictureFrom,
  rasterToDataUrl,
  rasterise,
} from './io/imageLoader';
import { baseName, zip } from './io/zip';
import { Controls } from './ui/Controls';
import { EmptyState } from './ui/EmptyState';
import { Header } from './ui/Header';
import { type PictureView } from './ui/ImageDrop';
import { Button } from './ui/kit/Button';
import { Notice } from './ui/kit/Notice';
import { type StatusTone } from './ui/kit/StatusHeading';
import { forgetSettings, loadSettings, saveSettings } from './ui/persist';
import { boardMask, fitMask, headExample, heartExample, maskOutline } from './ui/pictures';
import { Readout } from './ui/Readout';
import { DEFAULT_SETTINGS, type Settings } from './ui/settings';
import { Stage, type OutlineChip } from './ui/Stage';
import { summarise } from './ui/summary';
import { useTheme } from './ui/theme';
import { useSolver } from './ui/useSolver';
import { Viewer3D } from './ui/Viewer3D';
import { type ViewerOutlines } from './ui/viewerEngine';

const SOLVE_DEBOUNCE_MS = 250;
/** Outline overlays are drawn from a ~1 mm mask: finer than the line, far fewer segments. */
const OUTLINE_MM_PER_PX = 1;
/** A solve shorter than this changes nothing on screen but the result: no "working" flash. */
const QUIET_SOLVE_MS = 700;

/** The slice of `src/export` this file relies on, stated so the contract is explicit. */
interface KitModule {
  readonly buildKit: (
    assembly: Assembly,
  ) => readonly { readonly name: string; readonly content: string | ArrayBuffer; readonly mime: string }[];
}

interface Picture {
  readonly name: string;
  /** As given, transparency flattened. */
  readonly image: RasterImage;
  readonly originalUrl: string;
  /** Light shape on dark: swap light and dark before the threshold. */
  readonly invert: boolean;
  /** The invert was the app's guess, not the person's: say so. */
  readonly guessedInvert: boolean;
}

function makePicture(name: string, image: RasterImage, threshold: number): Picture {
  const invert = looksInverted(binarize(image, threshold));
  return { name, image, originalUrl: rasterToDataUrl(image), invert, guessedInvert: invert };
}

async function readPicture(file: File, threshold: number): Promise<Picture> {
  const img = await loadImageFromFile(file);
  return makePicture(file.name || 'Pasted picture', rasterise(img), threshold);
}

function maskOf(picture: Picture | null, threshold: number): Mask | null {
  if (!picture) return null;
  return binarize(picture.invert ? invertRaster(picture.image) : picture.image, threshold);
}

function view(picture: Picture | null, mask: Mask | null): PictureView | null {
  return picture && mask ? { name: picture.name, originalUrl: picture.originalUrl, maskUrl: maskToDataUrl(mask) } : null;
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

function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)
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
  const [dragging, setDragging] = useState(false);
  const [resetCount, setResetCount] = useState(0);
  const theme = useTheme();
  const solver = useSolver();
  const { request } = solver;
  const lastAssembly = solver.result?.assembly ?? null;

  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

  const aspect = picture ? picture.image.width / picture.image.height : 1;
  const { boardLongMm, lampHeightMm, glassDiameterMm, emitterLateralMm, emitterAxialMm, lampX, lampY } = settings;
  const scene = useMemo((): Scene => {
    const base = defaultScene(aspect, boardLongMm);
    const { width, height } = base.board;
    return {
      board: base.board,
      lamp: {
        ...base.lamp,
        // A manual lamp left over from a larger board would fail validation.
        x: Math.max(-width / 2, Math.min(width / 2, lampX)),
        y: Math.max(-height / 2, Math.min(height / 2, lampY)),
        heightMm: lampHeightMm,
        glassDiameterMm,
        emitterLateralMm,
        emitterAxialMm,
      },
    };
  }, [aspect, boardLongMm, lampHeightMm, glassDiameterMm, emitterLateralMm, emitterAxialMm, lampX, lampY]);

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
  const silhouetteView = useMemo(() => view(silhouette, silhouetteMask), [silhouette, silhouetteMask]);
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
    const grid = gridAtResolution(board, shownResult.options.solverMmPerPx ?? DEFAULT_SOLVER_MM_PER_PX);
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
  }, [pictureMask, silhouetteMask, placedOutline, outlineGrid, boardW, boardH, showTarget, showSilhouette]);

  const { pieces, clusterSize, gapMm, seed, autoLamp, tileStyle } = settings;
  const options = useMemo((): SolveOptions | null => {
    if (!target) return null;
    return {
      scene,
      target,
      ...(silhouetteBoard ? { silhouette: silhouetteBoard, tileStyle } : {}),
      pieces,
      clusterSize,
      gapMm,
      seed,
      autoLamp,
    };
  }, [scene, target, silhouetteBoard, tileStyle, pieces, clusterSize, gapMm, seed, autoLamp]);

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
      setPictureError(null);
      readPicture(file, threshold).then(
        (p) => {
          setPicture(p);
          setHiddenNotes(new Set());
        },
        (e: unknown) => {
          setPictureError(message(e));
        },
      );
    },
    [threshold],
  );

  const loadSilhouette = (file: File): void => {
    setSilhouetteError(null);
    readPicture(file, threshold).then(setSilhouette, (e: unknown) => {
      setSilhouetteError(message(e));
    });
  };

  const loadExample = (withHeart: boolean): void => {
    setPictureError(null);
    setSilhouetteError(null);
    setHiddenNotes(new Set());
    setPicture(makePicture('Head (example)', headExample(), threshold));
    setSilhouette(withHeart ? makePicture('Heart (example)', heartExample(), threshold) : null);
  };

  // A picture dropped anywhere on the page, or pasted, is the picture. The
  // silhouette field takes its own drops and stops them reaching here.
  useEffect(() => {
    const over = (e: DragEvent): void => {
      if (!dragHasFiles(e.dataTransfer)) return;
      e.preventDefault();
      setDragging(true);
    };
    const leave = (e: DragEvent): void => {
      if (e.relatedTarget === null) setDragging(false);
    };
    const drop = (e: DragEvent): void => {
      setDragging(false);
      if (!dragHasFiles(e.dataTransfer)) return;
      e.preventDefault();
      const file = pictureFrom(e.dataTransfer);
      if (file) loadPicture(file);
      else setPictureError("That isn't a picture. Use a PNG, JPEG, GIF or WebP file.");
    };
    const paste = (e: ClipboardEvent): void => {
      if (isTyping(e.target)) return;
      const file = pictureFrom(e.clipboardData);
      if (!file) return;
      e.preventDefault();
      loadPicture(file);
    };
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    window.addEventListener('dragend', leave);
    document.addEventListener('paste', paste);
    return (): void => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
      window.removeEventListener('dragend', leave);
      document.removeEventListener('paste', paste);
    };
  }, [loadPicture]);

  // Export only what the user is looking at *and* asked for: the result of the
  // current inputs (same request object), with nothing newer in flight and no
  // failure since. Anything else would ship a stale kit.
  const current =
    solver.result !== null && solver.result.options === options && !solver.busy && solver.error === null
      ? solver.result.assembly
      : null;

  const downloadBlocked = ((): string | undefined => {
    if (!picture) return 'Choose a picture first.';
    if (downloading) return 'The kit is being prepared.';
    if (solver.error !== null && !solver.busy) return "The blocks couldn't be worked out.";
    if (!current) return 'Wait until the blocks are worked out.';
    if (current.pieces.length === 0) return 'There are no blocks to print.';
    return undefined;
  })();

  const download = async (): Promise<void> => {
    if (!current || !picture) return;
    setDownloading(true);
    setDownloadError(null);
    try {
      // Lazy: the exporters are heavy and only needed on this click.
      const kit: KitModule = await import('./export/index');
      const base = `${baseName(picture.name)}-shadow-kit`;
      const archive = zip(kit.buildKit(current).map((f) => ({ name: `${base}/${f.name}`, data: f.content })));
      downloadBlob(new Blob([archive], { type: 'application/zip' }), `${base}.zip`);
    } catch (e) {
      setDownloadError(message(e));
    } finally {
      setDownloading(false);
    }
  };

  const summary = useMemo(
    () => (lastAssembly ? summarise(lastAssembly, boardLongMm, solver.result?.elapsedMs ?? null) : null),
    [lastAssembly, boardLongMm, solver.result?.elapsedMs],
  );

  // --- the status heading --------------------------------------------------
  const pending = options !== null && (solver.busy || solver.result?.options !== options) && solver.error === null;
  const slow = useLate(pending, QUIET_SOLVE_MS);
  const seconds = useSeconds(pending);
  const failed = solver.error !== null && !solver.busy;
  let tone: StatusTone;
  let title: string;
  let line: string | undefined;
  if (failed) {
    tone = 'error';
    title = "The blocks couldn't be worked out";
    line = solver.error;
  } else if (!summary || (slow && pending)) {
    tone = 'info';
    title = summary ? 'Updating the blocks…' : 'Working out the blocks…';
    line = summary
      ? 'The view shows the last result until the new one is ready.'
      : `The first one takes a few seconds${seconds > 0 ? ` · ${String(seconds)} s` : ''}`;
  } else {
    tone = summary.tone;
    title = summary.title;
    line = summary.line;
  }

  const notes = summary && !failed ? summary.notes.filter((n) => !hiddenNotes.has(n.title + n.text)) : [];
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
      announce={tone === 'info' ? '' : title}
      action={
        failed && options ? (
          <Button
            variant="secondary"
            icon="refresh"
            onClick={(): void => {
              request(options);
            }}
          >
            Try again
          </Button>
        ) : undefined
      }
      lampOn={lampOn}
      onLamp={setLampOn}
      notes={
        notes.length > 0 || downloadError !== null || picture.guessedInvert ? (
          <div className="notes">
            {downloadError !== null && (
              <Notice
                tone="error"
                title="The kit couldn't be made."
                primary={{ label: 'Try again', onClick: (): void => void download() }}
                onClose={(): void => {
                  setDownloadError(null);
                }}
              >
                {downloadError}
              </Notice>
            )}
            {picture.guessedInvert && (
              <Notice
                tone="info"
                title="Light on dark?"
                secondary={{
                  label: 'Keep it as it was',
                  onClick: (): void => {
                    setPicture({ ...picture, invert: false, guessedInvert: false });
                  },
                }}
                onClose={(): void => {
                  setPicture({ ...picture, guessedInvert: false });
                }}
              >
                This picture looks like a light shape on a dark ground, so it was inverted.
              </Notice>
            )}
            {notes.map((n) => (
              <Notice
                key={n.title + n.text}
                tone="warn"
                title={n.title}
                primary={
                  n.action
                    ? {
                        label: n.action.label,
                        onClick: (): void => {
                          patch({ boardLongMm: n.action?.boardLongMm ?? boardLongMm });
                        },
                      }
                    : undefined
                }
                onClose={(): void => {
                  setHiddenNotes(new Set([...hiddenNotes, n.title + n.text]));
                }}
              >
                {n.text}
              </Notice>
            ))}
          </div>
        ) : null
      }
      viewer={
        <Viewer3D
          scene={scene}
          assembly={lastAssembly}
          litBoard={solver.result?.litBoard ?? null}
          lampOn={lampOn}
          outlines={outlines}
          onBoardClick={settings.autoLamp ? null : placeLamp}
          scheme={theme.scheme}
          resetCount={resetCount}
        />
      }
      pill={!lastAssembly && pending ? 'Working out the blocks…' : null}
      caption={
        settings.autoLamp
          ? 'Drag to turn, scroll to zoom.'
          : 'Click the board to place the lamp. Drag to turn, scroll to zoom.'
      }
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
            onChange={patch}
            picture={pictureView}
            silhouette={silhouetteView}
            pictureError={picture ? pictureError : null}
            silhouetteError={silhouetteError}
            onPicture={loadPicture}
            onSilhouette={loadSilhouette}
            onClearSilhouette={(): void => {
              setSilhouette(null);
            }}
            onExample={loadExample}
            onShuffle={(): void => {
              patch({ seed: settings.seed + 1 });
            }}
            invertPicture={picture?.invert ?? false}
            invertSilhouette={silhouette?.invert ?? false}
            onInvertPicture={(invert): void => {
              if (picture) setPicture({ ...picture, invert, guessedInvert: false });
            }}
            onInvertSilhouette={(invert): void => {
              if (silhouette) setSilhouette({ ...silhouette, invert, guessedInvert: false });
            }}
            theme={theme.choice}
            onTheme={theme.setChoice}
            onReset={(): void => {
              forgetSettings();
              setSettings(DEFAULT_SETTINGS);
            }}
            details={summary ? <Readout summary={summary} stale={pending} /> : null}
          />
        </aside>
        <main className="ws-stage">{stage}</main>
      </div>
      {dragging && (
        <div className="dropzone" aria-hidden="true">
          <span className="k-pill">Drop to use it as the picture</span>
        </div>
      )}
    </div>
  );
}
