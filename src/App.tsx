import { type JSX, useCallback, useEffect, useMemo, useState } from 'react';
import { ImageDrop } from './components/ImageDrop';
import { SceneControls, type OverlayToggles } from './components/SceneControls';
import { Viewer3D } from './components/Viewer3D';
import { type BinaryMask, type RasterImage, aspectRatio, binarize } from './lib/image';
import {
  autoLightZ,
  defaultScene,
  DEFAULT_VOXEL_SIZE_MM,
  type SceneConfig,
  validateScene,
  voxelOrigin,
  voxelSize,
} from './lib/geometry';
import { generateLoftCarving, simulateShadow } from './lib/voxels';
import { voxelGridToMesh, triangleCount } from './lib/mesh';
import { meshToStlBinary } from './lib/stl';
import { downloadBlob, loadImageFromFile, maskToDataUrl, rasterise } from './lib/imageLoader';

const SHADOW_PREVIEW_RES = 96;
const DEFAULT_WALL_SIZE = 200;
const DEFAULT_MATERIAL_HEIGHT = 40;
const DEFAULT_MAX_ERROR = 0.1;

export function App(): JSX.Element {
  const [shadowRaster, setShadowRaster] = useState<RasterImage | null>(null);
  const [boundaryRaster, setBoundaryRaster] = useState<RasterImage | null>(null);
  const [threshold, setThreshold] = useState(128);
  const [voxelSizeMm, setVoxelSizeMm] = useState(DEFAULT_VOXEL_SIZE_MM);
  const [materialHeightMm, setMaterialHeightMm] = useState(DEFAULT_MATERIAL_HEIGHT);
  const [scene, setScene] = useState<SceneConfig>(() =>
    defaultScene(1, DEFAULT_WALL_SIZE, DEFAULT_VOXEL_SIZE_MM, DEFAULT_MATERIAL_HEIGHT),
  );
  const [autoLightHeight, setAutoLightHeight] = useState(true);
  const [autoLightXY, setAutoLightXY] = useState(true);
  const [wallSize, setWallSize] = useState(DEFAULT_WALL_SIZE);
  const [maxError, setMaxError] = useState(DEFAULT_MAX_ERROR);
  const [coneAngleDeg, setConeAngleDeg] = useState(0);
  const [overlays, setOverlays] = useState<OverlayToggles>({
    target: true,
    simulated: true,
    boundary: false,
  });

  // Auto-enable the boundary overlay the moment a boundary image is uploaded.
  useEffect(() => {
    if (boundaryRaster) {
      setOverlays((current) => (current.boundary ? current : { ...current, boundary: true }));
    }
  }, [boundaryRaster]);
  const [error, setError] = useState<string | null>(null);

  const shadowMask = useMemo<BinaryMask | null>(
    () => (shadowRaster ? binarize(shadowRaster, threshold) : null),
    [shadowRaster, threshold],
  );
  const boundaryMask = useMemo<BinaryMask | null>(
    () => (boundaryRaster ? binarize(boundaryRaster, threshold) : null),
    [boundaryRaster, threshold],
  );

  const autoXY = useMemo<{ x: number; y: number }>(() => {
    if (!shadowMask) return { x: 0, y: 0 };
    return shadowCentroid(shadowMask, scene.wall);
  }, [shadowMask, scene.wall]);

  const effectiveScene = useMemo<SceneConfig>(() => {
    const light = { ...scene.light };
    if (autoLightXY) {
      light.x = autoXY.x;
      light.y = autoXY.y;
    }
    if (autoLightHeight) {
      light.z = autoLightZ(scene);
    }
    return { ...scene, light };
  }, [scene, autoLightHeight, autoLightXY, autoXY]);

  const handleAutoLightHeightChange = useCallback((value: boolean): void => {
    if (!value) {
      setScene((current) => ({
        ...current,
        light: { ...current.light, z: autoLightZ(current) },
      }));
    }
    setAutoLightHeight(value);
  }, []);

  const handleAutoLightXYChange = useCallback(
    (value: boolean): void => {
      if (!value) {
        // Auto → manual: seed the manual sliders with the auto-centroid values
        // so the user starts from the same position the algorithm just used.
        setScene((current) => ({
          ...current,
          light: { ...current.light, x: autoXY.x, y: autoXY.y },
        }));
      }
      setAutoLightXY(value);
    },
    [autoXY],
  );

  // Resize the wall whenever the shadow image's aspect or any of the scene
  // shape sliders change.
  useEffect(() => {
    if (!shadowRaster) {
      setScene(defaultScene(1, wallSize, voxelSizeMm, materialHeightMm));
      return;
    }
    const aspect = aspectRatio(shadowRaster);
    setScene((current) => {
      const fresh = defaultScene(aspect, wallSize, voxelSizeMm, materialHeightMm);
      // Preserve user-picked light xy/z, but snap if outside the new wall bounds.
      const halfW = fresh.wall.width / 2;
      const halfH = fresh.wall.height / 2;
      return {
        ...fresh,
        light: {
          x: clamp(current.light.x, -halfW, halfW),
          y: clamp(current.light.y, -halfH, halfH),
          z: current.light.z > fresh.objectZMax ? current.light.z : fresh.light.z,
        },
      };
    });
  }, [shadowRaster, wallSize, voxelSizeMm, materialHeightMm]);

  const generation = useMemo(() => {
    if (!shadowMask) return null;
    try {
      validateScene(effectiveScene);
    } catch {
      return null;
    }
    return generateLoftCarving({
      scene: effectiveScene,
      shadow: shadowMask,
      ...(boundaryMask ? { boundary: boundaryMask } : {}),
      maxError,
      coneAngleDeg,
    });
  }, [effectiveScene, shadowMask, boundaryMask, maxError, coneAngleDeg]);

  const mesh = useMemo(() => {
    if (!generation) return null;
    return voxelGridToMesh(generation.grid, voxelOrigin(effectiveScene), voxelSize(effectiveScene));
  }, [generation, effectiveScene]);

  const simulated = useMemo<BinaryMask | null>(() => {
    if (!generation) return null;
    return simulateShadow(generation.grid, effectiveScene, SHADOW_PREVIEW_RES, SHADOW_PREVIEW_RES);
  }, [generation, effectiveScene]);

  const handleShadowFile = useCallback(async (file: File): Promise<void> => {
    try {
      const img = await loadImageFromFile(file);
      setShadowRaster(rasterise(img));
      setError(null);
    } catch (err) {
      setError(formatError(err));
    }
  }, []);

  const handleBoundaryFile = useCallback(async (file: File): Promise<void> => {
    try {
      const img = await loadImageFromFile(file);
      setBoundaryRaster(rasterise(img));
      setError(null);
    } catch (err) {
      setError(formatError(err));
    }
  }, []);

  const handleExport = useCallback((): void => {
    if (!mesh) return;
    const buffer = meshToStlBinary(mesh, sceneHeader(effectiveScene, autoLightHeight));
    downloadBlob(new Blob([buffer], { type: 'model/stl' }), 'shadow-picture.stl');
  }, [mesh, effectiveScene, autoLightHeight]);

  const shadowPreviewUrl = useMemo(
    () => (shadowMask ? maskToDataUrl(shadowMask) : null),
    [shadowMask],
  );
  const boundaryPreviewUrl = useMemo(
    () => (boundaryMask ? maskToDataUrl(boundaryMask) : null),
    [boundaryMask],
  );

  return (
    <div className="app">
      <header className="app__header">
        <h1>Shadow Picture</h1>
        <p>
          Drop a black-and-white target shadow. Optionally add a boundary that limits where the
          material can sit. The tool generates a forest of wall-anchored pillars whose shadows
          form the picture, then exports as STL.
        </p>
      </header>
      <div className="app__grid">
        <aside className="panel">
          <ImageDrop
            label="Shadow image (required)"
            hint="Drop a black-and-white image. Black = shadow."
            previewUrl={shadowPreviewUrl}
            onFile={(file): void => {
              void handleShadowFile(file);
            }}
            onClear={(): void => {
              setShadowRaster(null);
            }}
          />
          <ImageDrop
            label="Boundary image (optional)"
            hint="Drop an optional silhouette. Black = material allowed."
            previewUrl={boundaryPreviewUrl}
            onFile={(file): void => {
              void handleBoundaryFile(file);
            }}
            onClear={(): void => {
              setBoundaryRaster(null);
            }}
          />
          <SceneControls
            scene={scene}
            onChange={setScene}
            threshold={threshold}
            onThresholdChange={setThreshold}
            autoLightHeight={autoLightHeight}
            onAutoLightHeightChange={handleAutoLightHeightChange}
            autoLightXY={autoLightXY}
            onAutoLightXYChange={handleAutoLightXYChange}
            effectiveLight={effectiveScene.light}
            wallSize={wallSize}
            onWallSizeChange={setWallSize}
            voxelSizeMm={voxelSizeMm}
            onVoxelSizeChange={setVoxelSizeMm}
            materialHeightMm={materialHeightMm}
            onMaterialHeightChange={setMaterialHeightMm}
            maxError={maxError}
            onMaxErrorChange={setMaxError}
            coneAngleDeg={coneAngleDeg}
            onConeAngleChange={setConeAngleDeg}
            overlays={overlays}
            onOverlaysChange={setOverlays}
          />
          <div className="actions">
            <button
              type="button"
              disabled={!mesh || triangleCount(mesh) === 0}
              onClick={handleExport}
            >
              Export STL
            </button>
          </div>
          {generation && (
            <div className="stats">
              <p>
                Light: <strong>({Math.round(effectiveScene.light.x)},{' '}
                {Math.round(effectiveScene.light.y)}, {Math.round(effectiveScene.light.z)}) mm
                </strong>
                {autoLightHeight ? ' (auto height)' : ''}
              </p>
              <p>
                Wall: {Math.round(effectiveScene.wall.width)} ×{' '}
                {Math.round(effectiveScene.wall.height)} mm
              </p>
              <p>Material height: {Math.round(effectiveScene.objectZMax)} mm</p>
              <p>
                Voxel:{' '}
                <strong>
                  {formatVoxelSize(voxelSize(effectiveScene))}
                </strong>{' '}
                <span className="stats__hint">
                  ({effectiveScene.resolution.nx}×{effectiveScene.resolution.ny}×
                  {effectiveScene.resolution.nz} grid)
                </span>
                {voxelCapActive(voxelSizeMm, effectiveScene) && (
                  <span className="stats__warn">
                    {' '}— requested {voxelSizeMm} mm; grid cap forces a
                    coarser xy voxel. Reduce wall size or accept a coarser
                    voxel.
                  </span>
                )}
              </p>
              <p>Solid voxels: {generation.stats.solidCount}</p>
              <p>
                Shadow error: <strong>{percent(generation.stats.shadowError)}</strong>{' '}
                <span className="stats__hint">(lower = closer to target)</span>
              </p>
              <p>
                Coverage: {percent(generation.stats.shadowCoverage)}{' '}
                <span className="stats__hint">(target pixels matched)</span>
              </p>
              <p>
                Precision: {percent(generation.stats.shadowPrecision)}{' '}
                <span className="stats__hint">(no leakage into white)</span>
              </p>
              {boundaryMask && (
                <p>Boundary fill: {percent(generation.stats.boundaryCoverage)}</p>
              )}
              <p>Triangles: {mesh ? triangleCount(mesh) : 0}</p>
            </div>
          )}
          {error && <p className="error">{error}</p>}
        </aside>
        <main className="viewer">
          {shadowMask ? (
            <Viewer3D
              mesh={mesh}
              scene={effectiveScene}
              overlays={overlays}
              target={shadowMask}
              simulated={simulated}
              boundary={boundaryMask}
            />
          ) : (
            <div className="viewer__placeholder">
              <p>Drop a shadow image on the left to begin.</p>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

function percent(fraction: number): string {
  return `${(fraction * 100).toFixed(1)}%`;
}

function formatVoxelSize(size: { x: number; y: number; z: number }): string {
  const fmt = (mm: number): string => (mm < 1 ? mm.toFixed(2) : mm.toFixed(1));
  return `${fmt(size.x)} × ${fmt(size.y)} × ${fmt(size.z)} mm`;
}

/**
 * The grid axis cap silently coarsens voxels when wall × precision would
 * exceed `MAX_GRID_AXIS`. Returns true when the user-requested voxel size
 * is meaningfully smaller (>10%) than the effective xy size — i.e. when the
 * cap is biting and the user should be told.
 */
function voxelCapActive(requestedMm: number, scene: SceneConfig): boolean {
  const effectiveX = scene.wall.width / scene.resolution.nx;
  const effectiveY = scene.wall.height / scene.resolution.ny;
  const effective = Math.max(effectiveX, effectiveY);
  return effective > requestedMm * 1.1;
}

function clamp(value: number, lo: number, hi: number): number {
  if (value < lo) return lo;
  if (value > hi) return hi;
  return value;
}

function shadowCentroid(
  mask: BinaryMask,
  wall: { width: number; height: number },
): { x: number; y: number } {
  let sumX = 0;
  let sumY = 0;
  let count = 0;
  for (let j = 0; j < mask.height; j++) {
    for (let i = 0; i < mask.width; i++) {
      if (mask.data[j * mask.width + i] !== 1) continue;
      const u = (i + 0.5) / mask.width;
      const v = (j + 0.5) / mask.height;
      sumX += (u - 0.5) * wall.width;
      sumY += (0.5 - v) * wall.height;
      count++;
    }
  }
  if (count === 0) return { x: 0, y: 0 };
  return { x: sumX / count, y: sumY / count };
}

function formatError(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

function sceneHeader(scene: SceneConfig, autoHeight: boolean): string {
  const r = (n: number): string => String(Math.round(n));
  const lzTag = autoHeight ? '(auto)' : '';
  return (
    `shadow-picture pillars Lz=${r(scene.light.z)}mm${lzTag} ` +
    `Lxy=(${r(scene.light.x)},${r(scene.light.y)}) ` +
    `W=${r(scene.wall.width)}x${r(scene.wall.height)} ` +
    `zmax=${r(scene.objectZMax)}`
  );
}
