import { type JSX, useCallback, useEffect, useState } from 'react';
import { type SceneConfig, type Vec3 } from '../lib/geometry';

export interface OverlayToggles {
  readonly target: boolean;
  readonly simulated: boolean;
  readonly boundary: boolean;
}

export interface SceneControlsProps {
  readonly scene: SceneConfig;
  readonly onChange: (scene: SceneConfig) => void;
  readonly threshold: number;
  readonly onThresholdChange: (value: number) => void;
  readonly autoLightHeight: boolean;
  readonly onAutoLightHeightChange: (value: boolean) => void;
  readonly autoLightXY: boolean;
  readonly onAutoLightXYChange: (value: boolean) => void;
  /** Resolved light position — manual values, or auto-derived values where the corresponding auto toggle is on. */
  readonly effectiveLight: Vec3;
  readonly wallSize: number;
  readonly onWallSizeChange: (value: number) => void;
  /** Voxel edge length in mm. */
  readonly voxelSizeMm: number;
  readonly onVoxelSizeChange: (value: number) => void;
  /** Maximum material height (mm) — caps how tall pillars can grow. */
  readonly materialHeightMm: number;
  readonly onMaterialHeightChange: (value: number) => void;
  readonly maxError: number;
  readonly onMaxErrorChange: (value: number) => void;
  /** Cone support full apex angle in degrees. 0 = no cones. */
  readonly coneAngleDeg: number;
  readonly onConeAngleChange: (value: number) => void;
  readonly overlays: OverlayToggles;
  readonly onOverlaysChange: (next: OverlayToggles) => void;
}

export function SceneControls({
  scene,
  onChange,
  threshold,
  onThresholdChange,
  autoLightHeight,
  onAutoLightHeightChange,
  autoLightXY,
  onAutoLightXYChange,
  effectiveLight,
  wallSize,
  onWallSizeChange,
  voxelSizeMm,
  onVoxelSizeChange,
  materialHeightMm,
  onMaterialHeightChange,
  maxError,
  onMaxErrorChange,
  coneAngleDeg,
  onConeAngleChange,
  overlays,
  onOverlaysChange,
}: SceneControlsProps): JSX.Element {
  function updateLight(axis: 'x' | 'y', value: number): void {
    onChange({ ...scene, light: { ...scene.light, [axis]: value } });
  }
  function updateLightZ(value: number): void {
    onChange({ ...scene, light: { ...scene.light, z: value } });
  }

  return (
    <div className="controls">
      <h3>Threshold</h3>
      <Slider
        label="black ≤"
        value={threshold}
        min={1}
        max={254}
        step={1}
        onCommit={onThresholdChange}
      />

      <h3>Wall size</h3>
      <Slider
        label="max"
        value={wallSize}
        min={80}
        max={500}
        step={10}
        suffix=" mm"
        onCommit={onWallSizeChange}
      />

      <h3>Voxel size</h3>
      <Slider
        label="edge"
        value={voxelSizeMm}
        min={0.2}
        max={50}
        step={0.1}
        suffix=" mm"
        onCommit={onVoxelSizeChange}
      />

      <h3>Material height</h3>
      <Slider
        label="max"
        value={materialHeightMm}
        min={2}
        max={200}
        step={1}
        suffix=" mm"
        onCommit={onMaterialHeightChange}
      />

      <h3>Light source</h3>
      <label className="auto-toggle">
        <input
          type="checkbox"
          checked={autoLightXY}
          onChange={(event): void => {
            onAutoLightXYChange(event.target.checked);
          }}
        />
        <span>Auto X / Y</span>
        {autoLightXY && (
          <span className="auto-toggle__value">
            ({Math.round(effectiveLight.x)}, {Math.round(effectiveLight.y)}) mm
          </span>
        )}
      </label>
      {!autoLightXY && (
        <>
          <Slider
            label="X"
            value={scene.light.x}
            min={-Math.round(scene.wall.width / 2)}
            max={Math.round(scene.wall.width / 2)}
            step={1}
            suffix=" mm"
            onCommit={(v): void => {
              updateLight('x', v);
            }}
          />
          <Slider
            label="Y"
            value={scene.light.y}
            min={-Math.round(scene.wall.height / 2)}
            max={Math.round(scene.wall.height / 2)}
            step={1}
            suffix=" mm"
            onCommit={(v): void => {
              updateLight('y', v);
            }}
          />
        </>
      )}
      <label className="auto-toggle">
        <input
          type="checkbox"
          checked={autoLightHeight}
          onChange={(event): void => {
            onAutoLightHeightChange(event.target.checked);
          }}
        />
        <span>Auto height</span>
        {autoLightHeight && (
          <span className="auto-toggle__value">{Math.round(effectiveLight.z)} mm</span>
        )}
      </label>
      {!autoLightHeight && (
        <Slider
          label="height"
          value={scene.light.z}
          min={1}
          max={Math.max(scene.objectZMax + 50, 400)}
          step={1}
          suffix=" mm"
          onCommit={updateLightZ}
        />
      )}

      <h3>Carving</h3>
      <Slider
        label="max error"
        value={Math.round(maxError * 100)}
        min={0}
        max={50}
        step={1}
        suffix="%"
        onCommit={(v): void => {
          onMaxErrorChange(v / 100);
        }}
      />

      <h3>Pillar cones</h3>
      <Slider
        label="apex angle"
        value={coneAngleDeg}
        min={0}
        max={60}
        step={1}
        suffix={coneAngleDeg === 0 ? '° (off)' : '°'}
        onCommit={onConeAngleChange}
      />

      <h3>Show on wall</h3>
      <div className="overlay-toggles">
        <label className="overlay-toggles__item overlay-toggles__item--target">
          <input
            type="checkbox"
            checked={overlays.target}
            onChange={(event): void => {
              onOverlaysChange({ ...overlays, target: event.target.checked });
            }}
          />
          <span className="overlay-swatch overlay-swatch--target" />
          Target shadow
        </label>
        <label className="overlay-toggles__item overlay-toggles__item--sim">
          <input
            type="checkbox"
            checked={overlays.simulated}
            onChange={(event): void => {
              onOverlaysChange({ ...overlays, simulated: event.target.checked });
            }}
          />
          <span className="overlay-swatch overlay-swatch--sim" />
          Simulated shadow
        </label>
        <label className="overlay-toggles__item overlay-toggles__item--boundary">
          <input
            type="checkbox"
            checked={overlays.boundary}
            onChange={(event): void => {
              onOverlaysChange({ ...overlays, boundary: event.target.checked });
            }}
          />
          <span className="overlay-swatch overlay-swatch--boundary" />
          Boundary
        </label>
      </div>
    </div>
  );
}

interface SliderProps {
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly suffix?: string;
  /** Called only when the value is committed (slider released, text blurred, or Enter pressed). */
  readonly onCommit: (value: number) => void;
}

/**
 * A slider with a separate live drag-state and a final commit value:
 *   - while the user drags, only the local display state updates (the value
 *     label tracks the cursor, but the parent's `onCommit` does NOT fire);
 *   - on release (pointer up, key up) we commit the final value once;
 *   - the value label is an editable text input — typing a number and pressing
 *     Enter / blurring commits the value and accepts values outside the
 *     slider's visual range.
 */
function Slider({
  label,
  value,
  min,
  max,
  step,
  suffix = '',
  onCommit,
}: SliderProps): JSX.Element {
  const [pendingSlider, setPendingSlider] = useState<number | null>(null);
  const [textValue, setTextValue] = useState<string>(formatValue(value));
  const [editing, setEditing] = useState(false);

  // Sync external value into the text label when we're not actively editing
  // or dragging.
  useEffect(() => {
    if (!editing && pendingSlider === null) {
      setTextValue(formatValue(value));
    }
  }, [value, editing, pendingSlider]);

  // While dragging, the text label mirrors the slider cursor.
  useEffect(() => {
    if (pendingSlider !== null) setTextValue(formatValue(pendingSlider));
  }, [pendingSlider]);

  const commitSlider = useCallback((): void => {
    if (pendingSlider === null) return;
    const v = pendingSlider;
    setPendingSlider(null);
    if (v !== value) onCommit(v);
  }, [pendingSlider, onCommit, value]);

  const commitText = useCallback((): void => {
    setEditing(false);
    const parsed = Number(textValue.trim());
    if (!Number.isFinite(parsed)) {
      setTextValue(formatValue(value));
      return;
    }
    if (parsed !== value) onCommit(parsed);
    else setTextValue(formatValue(value));
  }, [textValue, value, onCommit]);

  const slidersDisplay = pendingSlider ?? value;
  // Clamp the slider's visual position to its range so an out-of-range typed
  // value still shows the slider at the closest end.
  const visualSlider = Math.max(min, Math.min(max, slidersDisplay));

  return (
    <label className="slider">
      <span className="slider__label">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={visualSlider}
        onChange={(event): void => {
          setPendingSlider(Number(event.target.value));
        }}
        onPointerUp={commitSlider}
        onPointerCancel={commitSlider}
        onKeyUp={commitSlider}
      />
      <span className="slider__value-group">
        <input
          type="text"
          inputMode="numeric"
          className="slider__value-input"
          value={textValue}
          onChange={(event): void => {
            setTextValue(event.target.value);
          }}
          onFocus={(): void => {
            setEditing(true);
          }}
          onBlur={commitText}
          onKeyDown={(event): void => {
            if (event.key === 'Enter') (event.target as HTMLInputElement).blur();
            if (event.key === 'Escape') {
              setTextValue(formatValue(value));
              (event.target as HTMLInputElement).blur();
            }
          }}
        />
        {suffix && <span className="slider__suffix">{suffix}</span>}
      </span>
    </label>
  );
}

function formatValue(n: number): string {
  if (!Number.isFinite(n)) return '0';
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}
