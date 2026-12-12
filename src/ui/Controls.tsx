/**
 * The rail. Deliberately minimal: the picture, the optional silhouette, two
 * sliders and Shuffle. Everything physical (board, lamp, glass) and the look of
 * the page are under "More options" (the insert generator's progressive
 * disclosure: no Simple/Advanced mode), because the defaults match the
 * photographed pieces and most people should never need to touch them.
 */

import { type JSX, type ReactNode, useState } from 'react';
import { CheckRow, NumberField, Slider } from './Fields';
import { ImageDrop, type PictureView } from './ImageDrop';
import { Button } from './kit/Button';
import { Disclosure } from './kit/Disclosure';
import { Segmented } from './kit/Segmented';
import { type ThemeChoice } from './persist';
import { type Settings, lampHeightFromGnomon } from './settings';
import { BOARD_MAX_MM } from './summary';

/**
 * Cluster-size range offered: below ~0.45 rim pieces crowd the lamp glass and
 * above ~0.7 they grow tall and thin with soft, wide penumbrae.
 */
const CLUSTER_MIN = 0.45;
const CLUSTER_MAX = 0.7;

export interface ControlsProps {
  readonly settings: Settings;
  readonly onChange: (patch: Partial<Settings>) => void;
  readonly picture: PictureView | null;
  readonly silhouette: PictureView | null;
  readonly pictureError: string | null;
  readonly silhouetteError: string | null;
  readonly onPicture: (file: File) => void;
  readonly onSilhouette: (file: File) => void;
  readonly onClearSilhouette: () => void;
  readonly onExample: (withSilhouette: boolean) => void;
  readonly onShuffle: () => void;
  readonly invertPicture: boolean;
  readonly invertSilhouette: boolean;
  readonly onInvertPicture: (invert: boolean) => void;
  readonly onInvertSilhouette: (invert: boolean) => void;
  readonly theme: ThemeChoice;
  readonly onTheme: (choice: ThemeChoice) => void;
  readonly onReset: () => void;
  /** The result's details, under the controls. */
  readonly details: ReactNode;
}

export function Controls(props: ControlsProps): JSX.Element {
  const { settings, onChange, picture, silhouette } = props;
  const mosaic = silhouette !== null;
  return (
    <div className="rail-body">
      <section className="rail-section" aria-labelledby="rail-picture">
        <h2 id="rail-picture" className="rail-head">
          Picture
        </h2>
        <ImageDrop
          label="Picture"
          hint="The shadow you want: a dark shape on a light ground. Drop it here or paste it."
          picture={picture}
          onFile={props.onPicture}
          error={props.pictureError}
        />
        <p className="rail-examples">
          Or try an example:{' '}
          <button
            type="button"
            className="link"
            onClick={(): void => {
              props.onExample(false);
            }}
          >
            Head
          </button>
          {' · '}
          <button
            type="button"
            className="link"
            onClick={(): void => {
              props.onExample(true);
            }}
          >
            Head and heart
          </button>
        </p>
      </section>

      <section className="rail-section" aria-labelledby="rail-silhouette">
        <h2 id="rail-silhouette" className="rail-head">
          Silhouette <span className="rail-head__aside">optional</span>
        </h2>
        <ImageDrop
          label="Silhouette"
          hint="A second picture for the blocks themselves to form, seen with the lamp off."
          picture={silhouette}
          onFile={props.onSilhouette}
          onClear={props.onClearSilhouette}
          error={props.silhouetteError}
        />
      </section>

      <section className="rail-section" aria-labelledby="rail-blocks">
        <h2 id="rail-blocks" className="rail-head">
          Blocks
        </h2>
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
        <Button variant="secondary" icon="shuffle" onClick={props.onShuffle}>
          Shuffle the blocks
        </Button>
      </section>

      <div className="rail-disclosures">
        {props.details}
        <Disclosure title="More options" summary="Board, lamp, picture, appearance">
          <MoreOptions {...props} mosaic={mosaic} />
        </Disclosure>
      </div>

      <p className="rail-foot">Your settings are kept in this browser. Pictures are not.</p>
    </div>
  );
}

function Group({ title, children }: { readonly title: string; readonly children: ReactNode }): JSX.Element {
  return (
    <fieldset className="opt-group">
      <legend className="rail-subhead">{title}</legend>
      {children}
    </fieldset>
  );
}

function MoreOptions(props: ControlsProps & { readonly mosaic: boolean }): JSX.Element {
  const { settings, onChange, mosaic } = props;
  const [tip, setTip] = useState('');
  const calibrated = lampHeightFromGnomon(Number(tip));
  const usable = calibrated !== null && calibrated <= 200;
  return (
    <>
      <Group title="Picture">
        <Slider
          label="Black threshold"
          value={settings.threshold}
          min={10}
          max={245}
          step={1}
          ends={['less is dark', 'more is dark']}
          format={(v): string => `${String(Math.round((100 * v) / 255))} % grey`}
          onCommit={(threshold): void => {
            onChange({ threshold });
          }}
        />
        <CheckRow
          label="Invert the picture"
          hint="For a light shape on a dark ground."
          checked={props.invertPicture}
          onChange={props.onInvertPicture}
        />
        {mosaic && (
          <CheckRow
            label="Invert the silhouette"
            checked={props.invertSilhouette}
            onChange={props.onInvertSilhouette}
          />
        )}
      </Group>

      <Group title="Board">
        <div className="opt-grid">
          <NumberField
            label="Long side"
            unit="mm"
            value={settings.boardLongMm}
            min={150}
            max={BOARD_MAX_MM}
            step={10}
            onCommit={(boardLongMm): void => {
              onChange({ boardLongMm });
            }}
          />
          <NumberField
            label="Gap between blocks"
            unit="mm"
            value={settings.gapMm}
            min={0.5}
            max={5}
            step={0.1}
            onCommit={(gapMm): void => {
              onChange({ gapMm });
            }}
          />
        </div>
        {mosaic && (
          <div className="k-field">
            <span className="k-field__label" aria-hidden="true">
              Tile style
            </span>
            <Segmented
              label="Tile style"
              stretch
              value={settings.tileStyle}
              options={[
                { value: 'shards', label: 'Shards' },
                { value: 'masonry', label: 'Masonry' },
              ]}
              onChange={(tileStyle): void => {
                onChange({ tileStyle });
              }}
            />
          </div>
        )}
      </Group>

      <Group title="Lamp">
        <div className="opt-grid">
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
        </div>
        <div className="k-field">
          <span className="k-field__label" aria-hidden="true">
            Where the lamp goes
          </span>
          <Segmented
            label="Where the lamp goes"
            stretch
            value={settings.autoLamp ? 'auto' : 'manual'}
            options={[
              { value: 'auto', label: 'Best spot' },
              { value: 'manual', label: 'Where I put it' },
            ]}
            onChange={(v): void => {
              onChange({ autoLamp: v === 'auto' });
            }}
          />
        </div>
        {!settings.autoLamp && (
          <>
            <p className="opt-hint">Click the board in the view to place the lamp, or type where (0, 0 is the centre).</p>
            <div className="opt-grid">
              <NumberField
                label="Across"
                unit="mm"
                value={settings.lampX}
                step={1}
                onCommit={(lampX): void => {
                  onChange({ lampX });
                }}
              />
              <NumberField
                label="Up"
                unit="mm"
                value={settings.lampY}
                step={1}
                onCommit={(lampY): void => {
                  onChange({ lampY });
                }}
              />
            </div>
          </>
        )}
      </Group>

      <Group title="Measure the lamp height">
        <p className="opt-hint">
          Print gnomon.stl from the kit, stand it 40 mm from the lamp, light the lamp and measure from the lamp to the
          tip of the post's shadow.
        </p>
        <div className="opt-row">
          <div className="k-field">
            <label className="k-field__label" htmlFor="gnomon-tip">
              Shadow tip at
            </label>
            <span className="k-field__box field-box">
              <input
                id="gnomon-tip"
                className="k-field__input"
                type="number"
                inputMode="decimal"
                value={tip}
                min={41}
                step={0.5}
                onChange={(e): void => {
                  setTip(e.target.value);
                }}
              />
              <span className="k-field__unit">mm</span>
            </span>
          </div>
          <Button
            variant="secondary"
            blockedReason={usable ? undefined : 'Enter a distance over 40 mm first.'}
            onClick={(): void => {
              if (calibrated !== null) onChange({ lampHeightMm: Math.round(calibrated * 10) / 10 });
            }}
          >
            {usable ? `Set height to ${calibrated.toFixed(1)} mm` : 'Set height'}
          </Button>
        </div>
      </Group>

      <Group title="Appearance">
        <Segmented
          label="Appearance"
          stretch
          value={props.theme}
          options={[
            { value: 'system', label: 'System' },
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' },
          ]}
          onChange={props.onTheme}
        />
        <p className="opt-hint">System follows your device.</p>
      </Group>

      <div className="opt-reset">
        <Button variant="secondary" icon="refresh" onClick={props.onReset}>
          Reset all settings
        </Button>
      </div>
    </>
  );
}
