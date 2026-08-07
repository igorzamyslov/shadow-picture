/**
 * The control panel.
 *
 * Five things by default. An earlier version grew a slider for every internal
 * parameter — voxel size, precision, cone angle, max error, tile thickness —
 * and the user could not tell which of them mattered. These are the ones that
 * change the physics or the look; the rest are behind Advanced, where they can
 * be found but do not have to be reasoned about.
 *
 * Sliders commit on release. Every one triggers a re-solve, and re-solving on
 * each pixel of a drag is wasted work.
 */

import { type JSX, useEffect, useState } from 'react';

export interface Settings {
  readonly threshold: number;
  readonly wallSizeMm: number;
  readonly bulbDiameterMm: number;
  readonly detail: number;
  readonly abstraction: number;
  // Advanced.
  readonly gapMm: number;
  readonly blurBudgetMm: number;
  readonly bulbHeightMm: number;
  readonly autoBulbHeight: boolean;
  readonly seed: number;
  readonly accuratePreview: boolean;
}

export interface ControlsProps {
  readonly settings: Settings;
  readonly onChange: (next: Settings) => void;
  readonly effectiveBulbHeightMm: number;
  readonly onShuffle: () => void;
}

export function Controls({
  settings,
  onChange,
  effectiveBulbHeightMm,
  onShuffle,
}: ControlsProps): JSX.Element {
  const [advanced, setAdvanced] = useState(false);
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
      <Slider
        label="Wall size"
        unit="mm"
        value={settings.wallSizeMm}
        min={120}
        max={900}
        step={10}
        onCommit={(v): void => { set('wallSizeMm', v); }}
      />
      <Slider
        label="Bulb diameter"
        unit="mm"
        value={settings.bulbDiameterMm}
        min={3}
        max={80}
        step={1}
        onCommit={(v): void => { set('bulbDiameterMm', v); }}
      />
      <p className="controls__note">
        The bulb is the binding constraint: blur is <code>2·R·(m−1)</code>, so a bigger one
        forces shorter pieces with wider bases.
      </p>

      <Slider
        label="Pieces"
        low="few"
        high="many"
        value={settings.detail}
        min={0}
        max={1}
        step={0.05}
        onCommit={(v): void => { set('detail', v); }}
      />
      <Slider
        label="Look"
        low="faithful"
        high="abstract"
        value={settings.abstraction}
        min={0}
        max={1}
        step={0.05}
        onCommit={(v): void => { set('abstraction', v); }}
      />
      <p className="controls__note">
        Faithful lays the picture out almost flat on the board — sharp, cheap, and it gives
        itself away. Abstract lifts it into tall pieces near the bulb that tell you nothing.
      </p>

      <div className="controls__row">
        <button type="button" className="secondary" onClick={onShuffle}>
          Shuffle layout
        </button>
      </div>

      <button
        type="button"
        className="controls__disclosure"
        aria-expanded={advanced}
        onClick={(): void => { setAdvanced(!advanced); }}
      >
        {advanced ? '▾' : '▸'} Advanced
      </button>
      {advanced && (
        <div className="controls__advanced">
          <Slider
            label="Gap between pieces"
            unit="mm"
            value={settings.gapMm}
            min={0}
            max={8}
            step={0.5}
            onCommit={(v): void => { set('gapMm', v); }}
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
          <label className="controls__check">
            <input
              type="checkbox"
              checked={settings.autoBulbHeight}
              onChange={(e): void => {
                const next = { ...settings, autoBulbHeight: e.target.checked };
                // Going manual starts from whatever auto just chose, so the
                // slider does not jump the moment it is unlocked.
                onChange(
                  e.target.checked
                    ? next
                    : { ...next, bulbHeightMm: Math.round(effectiveBulbHeightMm) },
                );
              }}
            />
            <span>Auto bulb height</span>
            <span className="controls__value">{Math.round(effectiveBulbHeightMm)} mm</span>
          </label>
          {!settings.autoBulbHeight && (
            <Slider
              label="Bulb height"
              unit="mm"
              value={settings.bulbHeightMm}
              min={Math.ceil(settings.bulbDiameterMm / 2) + 15}
              max={400}
              step={1}
              onCommit={(v): void => { set('bulbHeightMm', v); }}
            />
          )}
          <label className="controls__check">
            <input
              type="checkbox"
              checked={settings.accuratePreview}
              onChange={(e): void => { set('accuratePreview', e.target.checked); }}
            />
            <span>Accurate shadow (slower)</span>
          </label>
        </div>
      )}
    </div>
  );
}

interface SliderProps {
  readonly label: string;
  readonly unit?: string;
  /** End labels for a 0–1 dial, shown instead of a number box. */
  readonly low?: string;
  readonly high?: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly onCommit: (value: number) => void;
}

/**
 * A slider that tracks locally while dragging and commits on release. The
 * number box accepts values outside the slider's range, since the range is a
 * comfortable default rather than a hard limit.
 */
function Slider({ label, unit, low, high, value, min, max, step, onCommit }: SliderProps): JSX.Element {
  const [dragging, setDragging] = useState<number | null>(null);
  const [text, setText] = useState(String(value));

  useEffect(() => {
    setText(String(value));
  }, [value]);

  const shown = dragging ?? value;
  const isDial = low !== undefined && high !== undefined;
  return (
    <div className="slider">
      <div className="slider__head">
        <span>{label}</span>
        {isDial ? (
          <span className="slider__ends">
            {low} – {high}
          </span>
        ) : (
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
            {unit !== undefined && <span className="slider__unit">{unit}</span>}
          </span>
        )}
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
