/**
 * Wiring: picture → board-sized mask → worker solve → 3D view and readout.
 *
 * The board takes its aspect from the picture. Masks are built on the main
 * thread at the solver's own pitch so the worker does no resampling of its
 * own, and solves are debounced so a burst of edits costs one solve.
 */

import { type JSX, useCallback, useEffect, useMemo, useState } from 'react';
import { type Mask, type RasterImage, binarize, gridAtResolution } from './core/raster';
import { defaultScene } from './core/scene';
import { placeSilhouette } from './core/mosaic';
import { DEFAULT_SOLVER_MM_PER_PX, type SolveOptions } from './core/solve';
import { type Assembly, type Scene, type Vec2 } from './core/types';
import { downloadBlob, loadImageFromFile, maskToDataUrl, rasterise } from './io/imageLoader';
import { Controls, type PictureInfo } from './ui/Controls';
import { Readout } from './ui/Readout';
import { Viewer3D } from './ui/Viewer3D';
import { boardMask, fitMask, headExample, heartExample, maskOutline } from './ui/pictures';
import { DEFAULT_SETTINGS, type Settings } from './ui/settings';
import { useSolver } from './ui/useSolver';
import { type ViewerOutlines } from './ui/viewerEngine';

const SOLVE_DEBOUNCE_MS = 250;
/** Outline overlays are drawn from a ~1 mm mask: finer than the line, far fewer segments. */
const OUTLINE_MM_PER_PX = 1;

/** The slice of `src/export` this file relies on, stated so the contract is explicit. */
interface KitModule {
  readonly buildKit: (
    assembly: Assembly,
  ) => readonly { readonly name: string; readonly content: string | ArrayBuffer; readonly mime: string }[];
}

interface Picture {
  readonly name: string;
  readonly image: RasterImage;
}

async function readPicture(file: File): Promise<Picture> {
  const img = await loadImageFromFile(file);
  return { name: file.name, image: rasterise(img) };
}

function info(picture: Picture | null, mask: Mask | null): PictureInfo | null {
  return picture && mask ? { name: picture.name, url: maskToDataUrl(mask) } : null;
}

export function App(): JSX.Element {
  const [picture, setPicture] = useState<Picture | null>(() => ({ name: 'head (example)', image: headExample() }));
  const [silhouette, setSilhouette] = useState<Picture | null>(null);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [lampOn, setLampOn] = useState(true);
  const [showTarget, setShowTarget] = useState(false);
  const [showSilhouette, setShowSilhouette] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const solver = useSolver();
  const { request } = solver;
  const lastAssembly = solver.result?.assembly ?? null;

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
  const pictureMask = useMemo(() => (picture ? binarize(picture.image, threshold) : null), [picture, threshold]);
  const silhouetteMask = useMemo(
    () => (silhouette ? binarize(silhouette.image, threshold) : null),
    [silhouette, threshold],
  );
  // Thumbnails show the mask the solver sees, so the threshold is visible.
  const pictureInfo = useMemo(() => info(picture, pictureMask), [picture, pictureMask]);
  const silhouetteInfo = useMemo(() => info(silhouette, silhouetteMask), [silhouette, silhouetteMask]);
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

  const load = (file: File, set: (p: Picture) => void): void => {
    setNotice(null);
    readPicture(file).then(set, (e: unknown) => {
      setNotice(e instanceof Error ? e.message : 'Could not read that picture.');
    });
  };

  // Export only what the user is looking at *and* asked for: the result of the
  // current inputs (same request object), with nothing newer in flight and no
  // failure since. Anything else would ship a stale kit.
  const current =
    solver.result !== null && solver.result.options === options && !solver.busy && solver.error === null
      ? solver.result.assembly
      : null;

  const download = async (): Promise<void> => {
    if (!current) return;
    setDownloading(true);
    setNotice(null);
    try {
      // Lazy: the exporters are heavy and only needed on this click.
      const kit: KitModule = await import('./export/index');
      const files = kit.buildKit(current);
      for (const [i, f] of files.entries()) {
        // Browsers drop rapid-fire downloads; a short stagger keeps them all.
        if (i > 0) await new Promise((resolve) => setTimeout(resolve, 200));
        downloadBlob(new Blob([f.content], { type: f.mime }), f.name);
      }
    } catch (e) {
      setNotice(`Could not build the kit: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setDownloading(false);
    }
  };

  const message = notice ?? solver.error;

  return (
    <div className="app">
      <aside className="panel">
        <header className="panel__header">
          <h1>Shadow Picture</h1>
          <p>Blocks round a lamp that cast your picture as a shadow.</p>
        </header>
        <Controls
          settings={settings}
          onChange={patch}
          picture={pictureInfo}
          silhouette={silhouetteInfo}
          onPicture={(f): void => {
            load(f, setPicture);
          }}
          onSilhouette={(f): void => {
            load(f, setSilhouette);
          }}
          onClearSilhouette={(): void => {
            setSilhouette(null);
          }}
          onExample={(withHeart): void => {
            setNotice(null);
            setPicture({ name: 'head (example)', image: headExample() });
            setSilhouette(withHeart ? { name: 'heart (example)', image: heartExample() } : null);
          }}
          onShuffle={(): void => {
            patch({ seed: settings.seed + 1 });
          }}
          onDownload={(): void => {
            void download();
          }}
          canDownload={current !== null && current.pieces.length > 0}
          downloading={downloading}
        />
        <Readout assembly={lastAssembly} busy={solver.busy} elapsedMs={solver.result?.elapsedMs ?? null} />
      </aside>
      <main className="stage">
        <div className="stage__bar">
          <div className="toggle" role="group" aria-label="Lamp">
            <button
              type="button"
              className={lampOn ? '' : 'is-on'}
              aria-pressed={!lampOn}
              onClick={(): void => {
                setLampOn(false);
              }}
            >
              Lamp off
            </button>
            <button
              type="button"
              className={lampOn ? 'is-on' : ''}
              aria-pressed={lampOn}
              onClick={(): void => {
                setLampOn(true);
              }}
            >
              Lamp on
            </button>
          </div>
          <label className="check">
            <input
              type="checkbox"
              checked={showTarget}
              onChange={(e): void => {
                setShowTarget(e.target.checked);
              }}
            />
            Picture outline
          </label>
          {silhouette && (
            <label className="check">
              <input
                type="checkbox"
                checked={showSilhouette}
                onChange={(e): void => {
                  setShowSilhouette(e.target.checked);
                }}
              />
              Silhouette outline
            </label>
          )}
          <span className="stage__status">
            {!settings.autoLamp ? 'Click the board to place the lamp · ' : ''}
            {solver.busy ? 'Solving…' : ''}
          </span>
        </div>
        <div className="stage__view">
          <Viewer3D
            scene={scene}
            assembly={lastAssembly}
            litBoard={solver.result?.litBoard ?? null}
            lampOn={lampOn}
            outlines={outlines}
            onBoardClick={settings.autoLamp ? null : placeLamp}
          />
          {message && (
            <div className="stage__error" role="alert">
              {message}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
