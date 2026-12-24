/**
 * The rail. Deliberately minimal: the picture, the optional silhouette, two sliders and Shuffle.
 * Everything physical (board, lamp, glass) and the look of the page are under "More options" (the
 * insert generator's progressive disclosure: no mode switch), because the defaults match the
 * photographed blocks and most people should never need to touch them. More options says how many
 * of its settings differ from their defaults, gives each one "Back to <default>", and "Reset all"
 * can be undone.
 *
 * A first visit, with no picture yet, has nothing to adjust: the rail says what the three steps are
 * and the stage holds the one place to start (the insert generator's first visit).
 */

import { type JSX, type ReactNode, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { type BoardExtents } from '../core/types';
import { BackTo, ChangedDot, CheckRow, NumberField, Slider } from './Fields';
import {
  RANGES,
  checkNumber,
  clampTo,
  clusterWords,
  gnomonProblem,
  lampReach,
  piecesWords,
} from './fieldRules';
import { ImageDrop, type PictureView } from './ImageDrop';
import { Button } from './kit/Button';
import { Disclosure } from './kit/Disclosure';
import { Segmented } from './kit/Segmented';
import { lampProblems } from './lampRules';
import { type ThemeChoice } from './persist';
import {
  DEFAULT_SETTINGS,
  GNOMON_RADIUS_MM,
  type Settings,
  changedCount,
  lampHeightFromGnomon,
} from './settings';

const TILE_STYLE_WORDS: Record<Settings['tileStyle'], string> = {
  shards: 'Shards',
  masonry: 'Masonry',
};

export interface ControlsProps {
  readonly settings: Settings;
  /** The board, as wide and high as the picture makes it: where a lamp can stand. */
  readonly board: BoardExtents;
  readonly onChange: (patch: Partial<Settings>) => void;
  readonly picture: PictureView | null;
  readonly silhouette: PictureView | null;
  readonly pictureError: string | null;
  readonly silhouetteError: string | null;
  readonly onPicture: (file: File) => void;
  readonly onSilhouette: (file: File) => void;
  /** A file dropped on a field that is not a picture. */
  readonly onPictureReject: (message: string) => void;
  readonly onSilhouetteReject: (message: string) => void;
  readonly onClearSilhouette: () => void;
  readonly onExample: (withSilhouette: boolean) => void;
  readonly onShuffle: () => void;
  readonly invertPicture: boolean;
  readonly invertSilhouette: boolean;
  readonly onInvertPicture: (invert: boolean) => void;
  readonly onInvertSilhouette: (invert: boolean) => void;
  readonly theme: ThemeChoice;
  readonly onTheme: (choice: ThemeChoice) => void;
  /** Put More options' settings back to their defaults. */
  readonly onReset: () => void;
  /** Put the settings back as they were (Undo after Reset all). */
  readonly onRestore: (settings: Settings) => void;
  /** The result's details, under the controls. */
  readonly details: ReactNode;
}

function FirstVisitRail(props: ControlsProps): JSX.Element {
  return (
    <div className="rail-body">
      <section className="rail-section" aria-labelledby="rail-steps">
        <h2 id="rail-steps" className="rail-head">
          How it works
        </h2>
        <ol className="steps">
          <li className="step">
            <span className="step__badge" aria-hidden="true">
              1
            </span>
            <span className="step__text">
              <span className="step__name">Choose a picture</span>
              <span className="step__line">
                The shadow you want: a dark shape on a light ground.
              </span>
            </span>
          </li>
          <li className="step">
            <span className="step__badge" aria-hidden="true">
              2
            </span>
            <span className="step__text">
              <span className="step__name">Set the blocks</span>
              <span className="step__line">
                How many there are, and how far they spread round the lamp.
              </span>
            </span>
          </li>
          <li className="step">
            <span className="step__badge" aria-hidden="true">
              3
            </span>
            <span className="step__text">
              <span className="step__name">Download the kit</span>
              <span className="step__line">
                The blocks to print, a template to place them by, and a guide.
              </span>
            </span>
          </li>
        </ol>
      </section>
      <section className="rail-section" aria-labelledby="rail-appearance">
        <h2 id="rail-appearance" className="rail-subhead">
          Appearance
        </h2>
        <AppearanceChoice {...props} />
      </section>
      <p className="rail-foot">Your settings are kept in this browser. Pictures are not.</p>
    </div>
  );
}

export function Controls(props: ControlsProps): JSX.Element {
  const { settings, picture, silhouette } = props;
  const [undo, setUndo] = useState<Settings | null>(null);
  const mosaic = silhouette !== null;
  if (picture === null) return <FirstVisitRail {...props} />;
  // Any other change ends the chance to undo Reset all.
  const onChange = (p: Partial<Settings>): void => {
    setUndo(null);
    props.onChange(p);
  };
  const withUndo: ControlsProps = {
    ...props,
    onChange,
    onReset: (): void => {
      setUndo(settings);
      props.onReset();
    },
  };
  return (
    <div className="rail-body">
      <section className="rail-section" aria-labelledby="rail-picture">
        <h2 id="rail-picture" className="rail-head">
          Picture
        </h2>
        <ImageDrop
          label="Picture"
          kind="picture"
          hint="The shadow you want: a dark shape on a light ground. Drop it here or paste it."
          picture={picture}
          onFile={props.onPicture}
          onReject={props.onPictureReject}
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
          kind="silhouette"
          hint="A second picture for the blocks themselves to form, seen with the lamp off."
          picture={silhouette}
          onFile={props.onSilhouette}
          onReject={props.onSilhouetteReject}
          onClear={props.onClearSilhouette}
          error={props.silhouetteError}
        />
      </section>

      <section className="rail-section" aria-labelledby="rail-blocks">
        <h2 id="rail-blocks" className="rail-head">
          Blocks
        </h2>
        <Slider
          label="How many blocks"
          value={settings.pieces}
          {...RANGES.pieces}
          step={0.05}
          ends={['few', 'many']}
          valueText={piecesWords}
          onCommit={(pieces): void => {
            onChange({ pieces });
          }}
        />
        <Slider
          label="Cluster size"
          value={clampTo(settings.clusterSize, RANGES.clusterSize)}
          {...RANGES.clusterSize}
          step={0.01}
          ends={['compact', 'spread']}
          valueText={clusterWords}
          blockedReason={
            mosaic
              ? 'With a silhouette, the blocks take its size. Remove it to set the size here.'
              : undefined
          }
          onCommit={(clusterSize): void => {
            onChange({ clusterSize });
          }}
        />
        <Button variant="secondary" icon="shuffle" onClick={props.onShuffle}>
          Shuffle the blocks
        </Button>
      </section>

      <div className="rail-disclosures">
        {props.details}
        <Disclosure
          title="More options"
          summary="Board, lamp, picture, appearance"
          changed={changedCount(settings)}
        >
          <MoreOptions
            {...withUndo}
            mosaic={mosaic}
            undo={undo}
            onUndone={(): void => {
              setUndo(null);
            }}
          />
        </Disclosure>
      </div>

      <p className="rail-foot">Your settings are kept in this browser. Pictures are not.</p>
    </div>
  );
}

function Group({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}): JSX.Element {
  return (
    <fieldset className="opt-group">
      <legend className="rail-subhead">{title}</legend>
      {children}
    </fieldset>
  );
}

function AppearanceChoice(props: ControlsProps): JSX.Element {
  return (
    <>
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
    </>
  );
}

/** A segmented setting with the kit's label, its changed dot and its way back. */
function ChoiceSetting<T extends string>(props: {
  readonly label: string;
  readonly value: T;
  readonly fallback: T;
  readonly options: readonly { readonly value: T; readonly label: string }[];
  readonly blockedReason?: string | undefined;
  readonly onChange: (value: T) => void;
}): JSX.Element {
  const changed = props.value !== props.fallback;
  const back = props.options.find((o) => o.value === props.fallback)?.label ?? props.fallback;
  return (
    <div className="k-field">
      <span className="k-field__label" aria-hidden="true">
        {props.label}
        {changed && <ChangedDot />}
      </span>
      <Segmented
        label={changed ? `${props.label} (changed)` : props.label}
        stretch
        value={props.value}
        options={props.options}
        blockedReason={props.blockedReason}
        onChange={props.onChange}
      />
      {changed && props.blockedReason === undefined && (
        <BackTo
          words={back}
          name={props.label}
          onBack={(): void => {
            props.onChange(props.fallback);
          }}
        />
      )}
    </div>
  );
}

function MoreOptions(
  props: ControlsProps & {
    readonly mosaic: boolean;
    readonly undo: Settings | null;
    readonly onUndone: () => void;
  },
): JSX.Element {
  const { settings, onChange, mosaic, undo } = props;
  const [tip, setTip] = useState('');
  const undoRef = useRef<HTMLButtonElement | null>(null);
  const resetRef = useRef<HTMLButtonElement | null>(null);
  const lampRef = useRef<HTMLDivElement | null>(null);
  const reachX = lampReach(props.board.width);
  const reachY = lampReach(props.board.height);
  const changed = changedCount(settings);
  const problem = gnomonProblem(tip);
  const typedTip = checkNumber(tip);
  const calibrated = typedTip.ok ? lampHeightFromGnomon(typedTip.value) : null;

  // Reset all goes with the changes: the keyboard moves to its Undo, and back to Reset all after Undo.
  const hadUndo = useRef(false);
  useEffect(() => {
    if (undo !== null) undoRef.current?.focus();
    else if (hadUndo.current) resetRef.current?.focus();
    hadUndo.current = undo !== null;
  }, [undo]);

  const grey = (v: number): string => `${String(Math.round((100 * v) / 255))} % grey`;
  return (
    <>
      <Group title="Picture">
        <div className="k-field">
          <Slider
            label="Black threshold"
            changed={settings.threshold !== DEFAULT_SETTINGS.threshold}
            value={settings.threshold}
            {...RANGES.threshold}
            step={1}
            ends={['less is dark', 'more is dark']}
            format={grey}
            onCommit={(threshold): void => {
              onChange({ threshold });
            }}
          />
          {settings.threshold !== DEFAULT_SETTINGS.threshold && (
            <BackTo
              words={grey(DEFAULT_SETTINGS.threshold)}
              name="Black threshold"
              onBack={(): void => {
                onChange({ threshold: DEFAULT_SETTINGS.threshold });
              }}
            />
          )}
        </div>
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
            fallback={DEFAULT_SETTINGS.boardLongMm}
            {...RANGES.boardLongMm}
            onCommit={(boardLongMm): void => {
              onChange({ boardLongMm });
            }}
          />
          <NumberField
            label="Gap between blocks"
            unit="mm"
            value={settings.gapMm}
            fallback={DEFAULT_SETTINGS.gapMm}
            {...RANGES.gapMm}
            onCommit={(gapMm): void => {
              onChange({ gapMm });
            }}
          />
        </div>
        <ChoiceSetting
          label="Block shape"
          value={settings.tileStyle}
          fallback={DEFAULT_SETTINGS.tileStyle}
          options={[
            { value: 'shards', label: TILE_STYLE_WORDS.shards },
            { value: 'masonry', label: TILE_STYLE_WORDS.masonry },
          ]}
          blockedReason={
            mosaic ? undefined : 'Shapes the blocks of a silhouette. Add one to choose.'
          }
          onChange={(tileStyle): void => {
            onChange({ tileStyle });
          }}
        />
      </Group>

      <Group title="Lamp">
        <div className="opt-grid" ref={lampRef}>
          <NumberField
            label="Height of the light"
            unit="mm"
            value={settings.lampHeightMm}
            fallback={DEFAULT_SETTINGS.lampHeightMm}
            {...RANGES.lampHeightMm}
            onCommit={(lampHeightMm): void => {
              onChange({ lampHeightMm });
            }}
          />
          <NumberField
            label="Glass diameter"
            unit="mm"
            value={settings.glassDiameterMm}
            fallback={DEFAULT_SETTINGS.glassDiameterMm}
            {...RANGES.glassDiameterMm}
            onCommit={(glassDiameterMm): void => {
              onChange({ glassDiameterMm });
            }}
          />
          <NumberField
            label="Glow width"
            unit="mm"
            value={settings.emitterLateralMm}
            fallback={DEFAULT_SETTINGS.emitterLateralMm}
            {...RANGES.emitterLateralMm}
            onCommit={(emitterLateralMm): void => {
              onChange({ emitterLateralMm });
            }}
          />
          <NumberField
            label="Glow height"
            unit="mm"
            value={settings.emitterAxialMm}
            fallback={DEFAULT_SETTINGS.emitterAxialMm}
            {...RANGES.emitterAxialMm}
            onCommit={(emitterAxialMm): void => {
              onChange({ emitterAxialMm });
            }}
          />
        </div>
        {lampProblems(settings).map((p) => (
          // Not an alert: the status heading reads the same sentence out.
          <div key={p.code} className="opt-fix">
            <p className="k-field__error">{p.text}</p>
            <Button
              variant="secondary"
              onClick={(): void => {
                flushSync(() => {
                  onChange(p.fix.patch);
                });
                // The button goes with the problem: the keyboard moves to the lamp's first field.
                lampRef.current?.querySelector('input')?.focus();
              }}
            >
              {p.fix.label}
            </Button>
          </div>
        ))}
        <p className="opt-hint">
          The glow is the part inside the bulb that lights up. A smaller glow gives a sharper
          shadow.
        </p>
        <ChoiceSetting
          label="Where the lamp goes"
          value={settings.autoLamp ? 'auto' : 'manual'}
          fallback={DEFAULT_SETTINGS.autoLamp ? 'auto' : 'manual'}
          options={[
            { value: 'auto', label: 'Best spot' },
            { value: 'manual', label: 'Where I put it' },
          ]}
          onChange={(v): void => {
            onChange({ autoLamp: v === 'auto' });
          }}
        />
        {!settings.autoLamp && (
          <>
            <p className="opt-hint">
              Click the board in the view to place the lamp, or type where (0, 0 is the centre).
            </p>
            <div className="opt-grid">
              <NumberField
                label="Across"
                unit="mm"
                value={clampTo(settings.lampX, reachX)}
                {...reachX}
                onCommit={(lampX): void => {
                  onChange({ lampX });
                }}
              />
              <NumberField
                label="Up"
                unit="mm"
                value={clampTo(settings.lampY, reachY)}
                {...reachY}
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
          Print gnomon.stl from the kit, stand it {String(GNOMON_RADIUS_MM)} mm from the lamp, light
          the lamp and measure from the lamp to the tip of the post's shadow.
        </p>
        <div className="opt-row">
          <div className="k-field">
            <label className="k-field__label" htmlFor="gnomon-tip">
              Shadow tip at<span className="visually-hidden"> (mm)</span>
            </label>
            <span className="k-field__box field-box">
              <input
                id="gnomon-tip"
                className="k-field__input"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={tip}
                aria-describedby={tip.trim() !== '' && problem !== null ? 'gnomon-why' : undefined}
                onChange={(e): void => {
                  setTip(e.target.value);
                }}
              />
              <span className="k-field__unit" aria-hidden="true">
                mm
              </span>
            </span>
          </div>
          <Button
            variant="secondary"
            blockedReason={problem ?? undefined}
            onClick={(): void => {
              if (calibrated !== null) onChange({ lampHeightMm: Math.round(calibrated * 10) / 10 });
            }}
          >
            {problem === null && calibrated !== null
              ? `Set height to ${calibrated.toFixed(1)} mm`
              : 'Set height'}
          </Button>
        </div>
        {tip.trim() !== '' && problem !== null && (
          <p className="opt-hint" id="gnomon-why">
            {problem}
          </p>
        )}
      </Group>

      <Group title="Appearance">
        <AppearanceChoice {...props} />
      </Group>

      <div className="opt-reset">
        {undo !== null ? (
          <p className="opt-undo" role="status">
            <span>The options are back to their defaults.</span>
            <button
              ref={undoRef}
              type="button"
              className="link"
              onClick={(): void => {
                props.onRestore(undo);
                props.onUndone();
              }}
            >
              Undo
            </button>
          </p>
        ) : (
          changed > 0 && (
            <button
              ref={resetRef}
              type="button"
              className="k-btn k-btn--secondary"
              onClick={props.onReset}
            >
              Reset all
            </button>
          )
        )}
      </div>
    </>
  );
}
