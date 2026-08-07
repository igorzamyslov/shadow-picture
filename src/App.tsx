import { type JSX, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Controls, type Settings } from './ui/Controls';
import { ImageDrop } from './ui/ImageDrop';
import { Readout } from './ui/Readout';
import { ShadowPreview } from './ui/ShadowPreview';
import { Viewer3D } from './ui/Viewer3D';
import { useSolver } from './ui/useSolver';
import {
  type Mask,
  type RasterImage,
  aspectRatio,
  binarize,
  createMask,
  gridForWall,
} from './core/raster';
import {
  DEFAULT_BULB_CLEARANCE_MM,
  DEFAULT_MIN_PIECE_HEIGHT_MM,
  defaultScene,
} from './core/scene';
import { DEFAULT_ABSTRACTION, DEFAULT_DETAIL, DEFAULT_GAP_MM } from './core/solve';
import { type SceneConfig } from './core/types';
import { downloadBlob, loadImageFromFile, maskToDataUrl, rasterise } from './io/imageLoader';

/** Solver grid resolution. Fine enough for 0.5–1.5 mm patches on a 400 mm wall. */
const SOLVE_LONG_SIDE = 260;
const PREVIEW_LONG_SIDE = 420;
/** How long the controls must be still before a solve is dispatched. */
const DEBOUNCE_MS = 120;

const INITIAL_SETTINGS: Settings = {
  threshold: 128,
  wallSizeMm: 400,
  bulbDiameterMm: 25,
  detail: DEFAULT_DETAIL,
  abstraction: DEFAULT_ABSTRACTION,
  gapMm: DEFAULT_GAP_MM,
  blurBudgetMm: 30,
  bulbHeightMm: 90,
  autoBulbHeight: true,
  seed: 12,
  accuratePreview: false,
};

export function App(): JSX.Element {
  const [targetRaster, setTargetRaster] = useState<RasterImage | null>(null);
  const [silhouetteRaster, setSilhouetteRaster] = useState<RasterImage | null>(null);
  const [settings, setSettings] = useState<Settings>(INITIAL_SETTINGS);
  const [showTarget, setShowTarget] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const solver = useSolver();

  const scene = useMemo<SceneConfig>(() => {
    const aspect = targetRaster ? aspectRatio(targetRaster) : 1;
    const base = defaultScene(aspect, settings.wallSizeMm, settings.bulbDiameterMm);
    if (settings.autoBulbHeight) return base;
    // Manual height still has to leave room for the glass and a standoff below
    // it, or there is no band of tile heights at all.
    const floor =
      settings.bulbDiameterMm / 2 + DEFAULT_BULB_CLEARANCE_MM + DEFAULT_MIN_PIECE_HEIGHT_MM + 2;
    const z = Math.max(floor, settings.bulbHeightMm);
    return {
      ...base,
      bulb: { ...base.bulb, center: { ...base.bulb.center, z } },
      frameDepth: z - settings.bulbDiameterMm / 2 - DEFAULT_BULB_CLEARANCE_MM,
    };
  }, [targetRaster, settings.wallSizeMm, settings.bulbDiameterMm, settings.autoBulbHeight, settings.bulbHeightMm]);

  const grid = useMemo(() => gridForWall(scene.wall, SOLVE_LONG_SIDE), [scene.wall]);

  /** The target, binarised and resampled onto the solver grid. */
  const target = useMemo<Mask | null>(() => {
    if (!targetRaster) return null;
    const source = binarize(targetRaster, settings.threshold);
    const out = createMask(grid.width, grid.height);
    for (let y = 0; y < grid.height; y++) {
      for (let x = 0; x < grid.width; x++) {
        const sx = Math.min(source.width - 1, Math.floor(((x + 0.5) / grid.width) * source.width));
        const sy = Math.min(source.height - 1, Math.floor(((y + 0.5) / grid.height) * source.height));
        out.data[y * grid.width + x] = source.data[sy * source.width + sx] ?? 0;
      }
    }
    return out;
  }, [targetRaster, settings.threshold, grid]);

  const silhouette = useMemo<Mask | null>(
    () => (silhouetteRaster ? binarize(silhouetteRaster, settings.threshold) : null),
    [silhouetteRaster, settings.threshold],
  );

  // Debounced re-solve. Sliders commit on release, but threshold typing and
  // image loads can still arrive in bursts.
  const requestRef = useRef(solver.request);
  requestRef.current = solver.request;
  useEffect(() => {
    if (!target) return undefined;
    const handle = setTimeout(() => {
      requestRef.current({
        scene,
        target,
        silhouette,
        gridLongSide: SOLVE_LONG_SIDE,
        previewLongSide: PREVIEW_LONG_SIDE,
        detail: settings.detail,
        abstraction: settings.abstraction,
        gapMm: settings.gapMm,
        blurBudgetMm: settings.blurBudgetMm,
        seed: settings.seed,
        accuratePreview: settings.accuratePreview,
      });
    }, DEBOUNCE_MS);
    return (): void => { clearTimeout(handle); };
  }, [
    scene,
    target,
    silhouette,
    settings.detail,
    settings.abstraction,
    settings.gapMm,
    settings.blurBudgetMm,
    settings.seed,
    settings.accuratePreview,
  ]);

  const loadTarget = useCallback(async (file: File): Promise<void> => {
    try {
      setTargetRaster(rasterise(await loadImageFromFile(file)));
      setLoadError(null);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : String(error));
    }
  }, []);

  const loadSilhouette = useCallback(async (file: File): Promise<void> => {
    try {
      setSilhouetteRaster(rasterise(await loadImageFromFile(file)));
      setLoadError(null);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : String(error));
    }
  }, []);

  const targetPreviewUrl = useMemo(
    () => (targetRaster ? maskToDataUrl(binarize(targetRaster, settings.threshold)) : null),
    [targetRaster, settings.threshold],
  );
  const silhouettePreviewUrl = useMemo(
    () => (silhouette ? maskToDataUrl(silhouette) : null),
    [silhouette],
  );

  const assembly = solver.result?.assembly ?? null;

  const handleExport = useCallback((): void => {
    if (!assembly) return;
    void (async (): Promise<void> => {
      const { buildKit } = await import('./export/index');
      for (const file of buildKit(assembly, {})) {
        downloadBlob(new Blob([file.content], { type: file.mime }), file.name);
      }
    })().catch((error: unknown) => {
      setLoadError(error instanceof Error ? error.message : String(error));
    });
  }, [assembly]);

  return (
    <div className="app">
      <header className="app__header">
        <h1>Shadow Picture</h1>
        <p>
          3D-printed solids standing on a board, lit by one bulb, whose collective shadow forms
          your picture. The preview is the real soft shadow for the bulb size you set — not a
          point light.
        </p>
      </header>

      <div className="app__grid">
        <aside className="panel">
          <ImageDrop
            label="Target picture"
            hint="Drop an image. Dark areas become shadow."
            previewUrl={targetPreviewUrl}
            onFile={(file): void => { void loadTarget(file); }}
            onClear={(): void => { setTargetRaster(null); }}
          />
          <ImageDrop
            label="Face-on silhouette (optional)"
            hint="Drop a shape the unlit tile cluster should fill."
            previewUrl={silhouettePreviewUrl}
            onFile={(file): void => { void loadSilhouette(file); }}
            onClear={(): void => { setSilhouetteRaster(null); }}
          />
          <Controls
            settings={settings}
            onChange={setSettings}
            effectiveBulbHeightMm={scene.bulb.center.z}
            onShuffle={(): void => {
              setSettings((s) => ({ ...s, seed: (s.seed % 997) + 1 }));
            }}
          />
          <div className="actions">
            <button type="button" disabled={!assembly || assembly.pieces.length === 0} onClick={handleExport}>
              Download build kit
            </button>
          </div>
          {solver.error && <p className="error">{solver.error}</p>}
          {loadError && <p className="error">{loadError}</p>}
          {assembly && solver.result && (
            <Readout
              assembly={assembly}
              scene={scene}
              blurBudgetMm={settings.blurBudgetMm}
              droppedSectors={solver.result.droppedSectors}
              elapsedMs={solver.result.elapsedMs}
            />
          )}
        </aside>

        <main className="stage">
          {target ? (
            <>
              <section className="stage__pane">
                <div className="stage__title">
                  The object
                  {solver.busy && <span className="stage__busy">solving…</span>}
                </div>
                <Viewer3D
                  assembly={assembly}
                  scene={scene}
                  preview={solver.result?.preview ?? null}
                />
              </section>
              <section className="stage__pane">
                <div className="stage__title">
                  The wall, lit
                  <label className="stage__toggle">
                    <input
                      type="checkbox"
                      checked={showTarget}
                      onChange={(e): void => { setShowTarget(e.target.checked); }}
                    />
                    outline the target
                  </label>
                </div>
                <ShadowPreview
                  preview={solver.result?.preview ?? null}
                  target={target}
                  showTarget={showTarget}
                />
              </section>
            </>
          ) : (
            <div className="stage__placeholder">
              <p>Drop a picture on the left to begin.</p>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
