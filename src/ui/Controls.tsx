/**
 * The side panel. Deliberately minimal: pictures, two sliders, shuffle and
 * download. Everything physical (board, lamp, glass) is behind Advanced,
 * because the defaults match the photographed pieces and most people should
 * never need to touch them.
 */

import { type JSX, useState } from 'react';
import { Slider, NumberField } from './Fields';
import { ImageDrop } from './ImageDrop';
import { type Settings, lampHeightFromGnomon } from './settings';

/**
 * Cluster-size range offered: below ~0.45 rim pieces crowd the lamp glass and
 * above ~0.7 they grow tall and thin with soft, wide penumbrae.
 */
const CLUSTER_MIN = 0.45;
const CLUSTER_MAX = 0.7;

export interface PictureInfo {
  readonly name: string;
  /** Thumbnail of the mask the solver actually sees (threshold applied). */
  readonly url: string;
}

export interface ControlsProps {
  readonly settings: Settings;
  readonly onChange: (patch: Partial<Settings>) => void;
  readonly picture: PictureInfo | null;
  readonly silhouette: PictureInfo | null;
  readonly onPicture: (file: File) => void;
  readonly onSilhouette: (file: File) => void;
  readonly onClearSilhouette: () => void;
  readonly onExample: (withSilhouette: boolean) => void;
  readonly onShuffle: () => void;
  readonly onDownload: () => void;
  readonly canDownload: boolean;
  readonly downloading: boolean;
}

export function Controls(props: ControlsProps): JSX.Element {
  const { settings, onChange, picture, silhouette } = props;
  const mosaic = silhouette !== null;
  return (
    <div className="controls">
      <ImageDrop
        label="Picture"
        hint="Drop the shadow picture here (dark shape on light), or click"
        previewUrl={picture?.url ?? null}
        onFile={props.onPicture}
      />
      <div className="examples">
        <span>Try:</span>
        <button
          type="button"
          className="link-btn"
          onClick={(): void => {
            props.onExample(false);
          }}
        >
          head
        </button>
        <button
          type="button"
          className="link-btn"
          onClick={(): void => {
            props.onExample(true);
          }}
        >
          head + heart
        </button>
      </div>
      <ImageDrop
        label="Silhouette (optional)"
        hint="Drop a second picture for the blocks themselves to form"
        previewUrl={silhouette?.url ?? null}
        onFile={props.onSilhouette}
        onClear={props.onClearSilhouette}
      />

      <Slider
        label="Pieces"
        value={settings.pieces}
        min={0}
        max={1}
        step={0.05}
        ends={['few', 'many']}
        onCommit={(pieces): void => {
          onChange({ pieces });
        }}
      />
      {!mosaic && (
        <Slider
          label="Cluster size"
          value={Math.min(CLUSTER_MAX, Math.max(CLUSTER_MIN, settings.clusterSize))}
          min={CLUSTER_MIN}
          max={CLUSTER_MAX}
          step={0.01}
          ends={['compact', 'spread']}
          onCommit={(clusterSize): void => {
            onChange({ clusterSize });
          }}
        />
      )}

      <div className="actions">
        <button type="button" className="btn" onClick={props.onShuffle}>
          Shuffle
        </button>
        <button
          type="button"
          className="btn btn--primary"
          disabled={!props.canDownload || props.downloading}
          onClick={props.onDownload}
        >
          {props.downloading ? 'Preparing…' : 'Download build kit'}
        </button>
      </div>

      <details className="advanced">
        <summary>Advanced</summary>
        <Advanced settings={settings} onChange={onChange} mosaic={mosaic} />
      </details>
    </div>
  );
}

function Advanced({
  settings,
  onChange,
  mosaic,
}: {
  readonly settings: Settings;
  readonly onChange: (patch: Partial<Settings>) => void;
  readonly mosaic: boolean;
}): JSX.Element {
  const [tip, setTip] = useState('');
  const calibrated = lampHeightFromGnomon(Number(tip));
  return (
    <div className="advanced__body">
      <NumberField
        label="Board, long side"
        unit="mm"
        value={settings.boardLongMm}
        min={150}
        max={1200}
        step={10}
        onCommit={(boardLongMm): void => {
          onChange({ boardLongMm });
        }}
      />
      <Slider
        label={`Black threshold (${String(settings.threshold)})`}
        value={settings.threshold}
        min={10}
        max={245}
        step={1}
        ends={['less dark', 'more dark']}
        onCommit={(threshold): void => {
          onChange({ threshold });
        }}
      />

      <h4>Lamp</h4>
      <NumberField
        label="Height of the light"
        unit="mm"
        value={settings.lampHeightMm}
        min={12}
        max={200}
        step={0.5}
        onCommit={(lampHeightMm): void => {
          onChange({ lampHeightMm });
        }}
      />
      <NumberField
        label="Filament width"
        unit="mm"
        value={settings.emitterLateralMm}
        min={0}
        max={40}
        step={0.5}
        onCommit={(emitterLateralMm): void => {
          onChange({ emitterLateralMm });
        }}
      />
      <NumberField
        label="Filament height"
        unit="mm"
        value={settings.emitterAxialMm}
        min={0}
        max={40}
        step={0.5}
        onCommit={(emitterAxialMm): void => {
          onChange({ emitterAxialMm });
        }}
      />
      <NumberField
        label="Glass diameter"
        unit="mm"
        value={settings.glassDiameterMm}
        min={10}
        max={150}
        step={1}
        onCommit={(glassDiameterMm): void => {
          onChange({ glassDiameterMm });
        }}
      />
      <label className="field field--row">
        <span className="field__label">Lamp position</span>
        <select
          value={settings.autoLamp ? 'auto' : 'manual'}
          onChange={(e): void => {
            onChange({ autoLamp: e.target.value === 'auto' });
          }}
        >
          <option value="auto">automatic</option>
          <option value="manual">manual</option>
        </select>
      </label>
      {!settings.autoLamp && (
        <>
          <p className="hint">Click the board in the view to place the lamp, or type it (board centre is 0, 0).</p>
          <NumberField
            label="Lamp x"
            unit="mm"
            value={settings.lampX}
            step={1}
            onCommit={(lampX): void => {
              onChange({ lampX });
            }}
          />
          <NumberField
            label="Lamp y"
            unit="mm"
            value={settings.lampY}
            step={1}
            onCommit={(lampY): void => {
              onChange({ lampY });
            }}
          />
        </>
      )}

      <h4>Calibrate with the gnomon</h4>
      <p className="hint">
        Print <code>gnomon.stl</code>, stand it 40 mm from the lamp axis, light the lamp and measure from the axis to
        the tip of its shadow.
      </p>
      <div className="gnomon">
        <label className="field field--row">
          <span className="field__label">Shadow tip at</span>
          <span className="field__num">
            <input
              type="number"
              value={tip}
              min={41}
              step={0.5}
              onChange={(e): void => {
                setTip(e.target.value);
              }}
            />
            <span className="field__unit">mm</span>
          </span>
        </label>
        <button
          type="button"
          className="btn"
          disabled={calibrated === null || calibrated > 200}
          onClick={(): void => {
            if (calibrated !== null) onChange({ lampHeightMm: Math.round(calibrated * 10) / 10 });
          }}
        >
          {calibrated !== null && calibrated <= 200 ? `Set height ${calibrated.toFixed(1)} mm` : 'Set height'}
        </button>
      </div>

      <h4>Pieces</h4>
      <NumberField
        label="Gap between pieces"
        unit="mm"
        value={settings.gapMm}
        min={0.5}
        max={5}
        step={0.1}
        onCommit={(gapMm): void => {
          onChange({ gapMm });
        }}
      />
      {mosaic && (
        <label className="field field--row">
          <span className="field__label">Tile style</span>
          <select
            value={settings.tileStyle}
            onChange={(e): void => {
              onChange({ tileStyle: e.target.value === 'masonry' ? 'masonry' : 'shards' });
            }}
          >
            <option value="shards">shards</option>
            <option value="masonry">masonry</option>
          </select>
        </label>
      )}
    </div>
  );
}
