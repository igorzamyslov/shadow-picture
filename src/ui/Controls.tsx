/**
 * The control panel.
 *
 * Deliberately short. The previous version grew a slider for every internal
 * parameter — voxel size, precision, cone angle, max error — and the user could
 * not tell which of them mattered. These are the ones that change the physics
 * or the look; everything else the solver decides.
 *
 * Sliders commit on release. Every one of them triggers a re-solve, and
 * re-solving on each pixel of drag is wasted work.
 */

import { type JSX, useEffect, useState } from 'react';

export interface Settings {
  readonly wallSizeMm: number;
  readonly bulbDiameterMm: number;
  readonly bulbHeightMm: number;
  readonly autoBulbHeight: boolean;
  readonly tileCount: number;
  readonly gapMm: number;
  readonly blurBudgetMm: number;
  readonly thicknessMm: number;
  readonly threshold: number;
  readonly seed: number;
  readonly showPegs: boolean;
  readonly accuratePreview: boolean;
}

export interface ControlsProps {
  readonly settings: Settings;
  readonly onChange: (next: Settings) => void;
  /** Auto-picked bulb height, shown when the user has not overridden it. */
  readonly effectiveBulbHeightMm: number;
}

export function Controls({ settings, onChange, effectiveBulbHeightMm }: ControlsProps): JSX.Element {
  const set = <K extends keyof Settings>(key: K, value: Settings[K]): void => {
    onChange({ ...settings, [key]: value });
  };

  return (
    <div className="controls">
      <Slider
        label="Black threshold"
        value={settings.threshold}
        min={1}
        max={254}
        step={1}
        onCommit={(v): void => { set('threshold', v); }}
      />

      <h3>The wall</h3>
      <Slider
        label="Wall size"
        unit="mm"
        value={settings.wallSizeMm}
        min={120}
        max={900}
        step={10}
        onCommit={(v): void => { set('wallSizeMm', v); }}
      />

      <h3>The bulb</h3>
      <p className="controls__note">
        The single biggest constraint. Shadow blur is <code>2·R·(m−1)</code>, so a bigger
        bulb forces tiles lower and closer to full size.
      </p>
      <Slider
        label="Diameter"
        unit="mm"
        value={settings.bulbDiameterMm}
        min={3}
        max={80}
        step={1}
        onCommit={(v): void => { set('bulbDiameterMm', v); }}
      />
      <label className="controls__check">
        <input
          type="checkbox"
          checked={settings.autoBulbHeight}
          onChange={(e): void => {
            const next = { ...settings, autoBulbHeight: e.target.checked };
            // Going manual starts from whatever auto just chose, so the slider
            // does not jump the moment it is unlocked.
            onChange(
              e.target.checked ? next : { ...next, bulbHeightMm: Math.round(effectiveBulbHeightMm) },
            );
          }}
        />
        <span>Auto height</span>
        <span className="controls__value">{Math.round(effectiveBulbHeightMm)} mm</span>
      </label>
      {!settings.autoBulbHeight && (
        <Slider
          label="Height above board"
          unit="mm"
          value={settings.bulbHeightMm}
          min={Math.ceil(settings.bulbDiameterMm / 2) + 15}
          max={400}
          step={1}
          onCommit={(v): void => { set('bulbHeightMm', v); }}
        />
      )}

      <h3>The pieces</h3>
      <Slider
        label="Tile count"
        value={settings.tileCount}
        min={8}
        max={160}
        step={1}
        onCommit={(v): void => { set('tileCount', v); }}
      />
      <Slider
        label="Gap between tiles"
        unit="mm"
        value={settings.gapMm}
        min={0}
        max={10}
        step={0.5}
        onCommit={(v): void => { set('gapMm', v); }}
      />
      <Slider
        label="Tile thickness"
        unit="mm"
        value={settings.thicknessMm}
        min={2}
        max={12}
        step={0.5}
        onCommit={(v): void => { set('thicknessMm', v); }}
      />
      <Slider
        label="Blur budget"
        unit="mm"
        value={settings.blurBudgetMm}
        min={2}
        max={120}
        step={1}
        onCommit={(v): void => { set('blurBudgetMm', v); }}
      />
      <Slider
        label="Layout seed"
        value={settings.seed}
        min={1}
        max={999}
        step={1}
        onCommit={(v): void => { set('seed', v); }}
      />

      <h3>View</h3>
      <label className="controls__check">
        <input
          type="checkbox"
          checked={settings.showPegs}
          onChange={(e): void => { set('showPegs', e.target.checked); }}
        />
        <span>Show pegs</span>
      </label>
      <label className="controls__check">
        <input
          type="checkbox"
          checked={settings.accuratePreview}
          onChange={(e): void => { set('accuratePreview', e.target.checked); }}
        />
        <span>Accurate shadow (slower)</span>
      </label>
    </div>
  );
}

interface SliderProps {
  readonly label: string;
  readonly unit?: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly onCommit: (value: number) => void;
}

/**
 * A slider plus a number box.
 *
 * The slider tracks locally while dragging and only commits on release; the
 * number box accepts values outside the slider's range, since the range is a
 * comfortable default rather than a hard limit.
 */
function Slider({ label, unit, value, min, max, step, onCommit }: SliderProps): JSX.Element {
  const [dragging, setDragging] = useState<number | null>(null);
  const [text, setText] = useState(String(value));

  useEffect(() => {
    setText(String(value));
  }, [value]);

  const shown = dragging ?? value;
  return (
    <div className="slider">
      <div className="slider__head">
        <span>{label}</span>
        <span className="slider__entry">
          <input
            type="number"
            value={text}
            step={step}
            onChange={(e): void => { setText(e.target.value); }}
            onBlur={(): void => {
              const parsed = Number(text);
              if (Number.isFinite(parsed)) onCommit(parsed);
              else setText(String(value));
            }}
            onKeyDown={(e): void => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
          />
          {unit && <span className="slider__unit">{unit}</span>}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={Math.min(max, Math.max(min, shown))}
        onChange={(e): void => { setDragging(Number(e.target.value)); }}
        onPointerUp={(): void => {
          if (dragging !== null) onCommit(dragging);
          setDragging(null);
        }}
        onKeyUp={(): void => {
          if (dragging !== null) onCommit(dragging);
          setDragging(null);
        }}
      />
    </div>
  );
}
