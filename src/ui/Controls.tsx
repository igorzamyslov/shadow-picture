/**
 * The rail. Five things only the person knows: the picture, how big it is to be, what the lamp is
 * mounted with, the printer, and whether the blocks should form a second picture. Everything else is
 * worked out. "Measure your lamp" and "More options" stay folded, and a setting is under More
 * options only where there is a case in which the app's own answer is wrong; each says that case.
 * More options says how many of its settings differ from their defaults and gives each one "Back to
 * <default>". On a phone the rail is a sheet that peeks over the foot of the screen.
 *
 * A first visit, with no picture yet, has nothing to set: the rail says what the three steps are
 * and the stage holds the one place to start (the insert generator's first visit).
 */

import { type JSX, type ReactNode, useRef } from 'react';
import { flushSync } from 'react-dom';
import { type Scene } from '../core/types';
import { BackTo, ChangedDot, NumberField, Slider } from './Fields';
import { RANGES, clampTo, lampReach, piecesWords } from './fieldRules';
import { ImageDrop, type PictureView } from './ImageDrop';
import { Button } from './kit/Button';
import { Disclosure } from './kit/Disclosure';
import { Segmented } from './kit/Segmented';
import { lampProblems } from './lampRules';
import { BIG_BULB_MM } from './limits';
import { MeasureLamp } from './MeasureLamp';
import { PictureLook } from './PictureLook';
import { type Look } from './prepare';
import { PrinterChoice } from './PrinterChoice';
import {
  DEFAULT_SETTINGS,
  type Design,
  type Printer,
  type Settings,
  changedCount,
} from './settings';
import { type SilhouetteSpot } from './silhouettePlace';
import { SilhouetteSpotField } from './SilhouetteSpot';
import { sizeWords } from './summary';
import { type FileKind } from './useFilePickers';

const PLACINGS = [
  { value: 'base', label: 'On a base' },
  { value: 'stencil', label: 'Stencil' },
  { value: 'paper', label: 'Paper' },
] as const;
const LAMP_PLACES = [
  { value: 'auto', label: 'Best spot' },
  { value: 'fixed', label: 'Fixed place' },
] as const;
const PLACING_HINTS: Record<Settings['placing'], string> = {
  base: 'The blocks are printed in their places on a thin base, whose colour shows near the lamp. If it is larger than your bed it comes in sections that fit together.',
  stencil:
    'You glue each block through its hole in a printed stencil and lift the stencil off. Nothing is left between the blocks.',
  paper:
    'You mark the places from a paper template or with a string, where neither a base nor a stencil can be printed.',
};

export interface ControlsProps {
  readonly settings: Settings;
  /** The board, as wide and high as the picture makes it, and the lamp on it. */
  readonly scene: Scene;
  readonly onChange: (patch: Partial<Design>) => void;
  /** The printer is this browser's, not the picture's: Undo and a kit leave it alone. */
  readonly onPrinter: (patch: Partial<Printer>) => void;
  readonly picture: PictureView | null;
  readonly silhouette: PictureView | null;
  /** How large the silhouette came out; null while that is not known. */
  readonly silhouetteMm: { readonly width: number; readonly height: number } | null;
  /** The lamp's place in the silhouette, while it is fixed. */
  readonly spot: SilhouetteSpot | null;
  readonly onPicture: (file: File) => void;
  readonly onSilhouette: (file: File) => void;
  /** A file dropped on a field that is not a picture. */
  readonly onPictureReject: (message: string) => void;
  readonly onSilhouetteReject: (message: string) => void;
  readonly onClearSilhouette: () => void;
  readonly onLookPicture: (look: Look) => void;
  readonly onLookSilhouette: (look: Look) => void;
  readonly onInvertPicture: (invert: boolean) => void;
  readonly onInvertSilhouette: (invert: boolean) => void;
  /** Ask for a file of this kind. */
  readonly onChoose: (kind: FileKind) => void;
  readonly moreOpen: boolean;
  readonly onMoreOpen: (open: boolean) => void;
  /** Save the lamp gauge by itself. */
  readonly onGauge: () => void;
  readonly gaugeSaving: boolean;
  readonly gaugeError: string | null;
}

const STEPS = [
  ['Choose a picture', 'The shadow you want: a dark shape on a light ground.'],
  ['Give its size and your lamp', 'And your printer. The app works out the blocks.'],
  ['Download the kit', 'The blocks to print, what puts them in their places, and a guide.'],
] as const;

function FirstVisitRail(): JSX.Element {
  return (
    <div className="rail-body">
      <section className="rail-section" aria-labelledby="rail-steps">
        <h2 id="rail-steps" className="rail-head">
          How it works
        </h2>
        <ol className="steps">
          {STEPS.map(([name, line], i) => (
            <li key={name} className="step">
              <span className="step__badge" aria-hidden="true">
                {i + 1}
              </span>
              <span className="step__text">
                <span className="step__name">{name}</span>
                <span className="step__line">{line}</span>
              </span>
            </li>
          ))}
        </ol>
      </section>
      <p className="rail-foot">Your settings are kept in this browser. Pictures are not.</p>
    </div>
  );
}

export function Controls(props: ControlsProps): JSX.Element {
  const { settings, scene, picture, silhouette, onChange } = props;
  if (picture === null) return <FirstVisitRail />;
  const { width, height } = scene.board;
  const thresholds = [picture, silhouette].filter((p) => p && p.look.threshold !== 'auto').length;
  return (
    <div className="rail-body">
      <ImageDrop
        label="Picture"
        kind="picture"
        picture={picture}
        onChoose={(): void => {
          props.onChoose('picture');
        }}
        onFile={props.onPicture}
        onReject={props.onPictureReject}
      />
      <div className="rail-section">
        <NumberField
          label="Longer side"
          long
          value={settings.boardLongMm}
          {...RANGES.boardLongMm}
          onCommit={(boardLongMm): void => {
            onChange({ boardLongMm });
          }}
        />
        <p className="opt-hint">
          {`The shadow is ${sizeWords(width, height)}. Type mm, cm, m, feet or inches, up to 10 m.`}
        </p>
      </div>
      <div className="rail-section">
        <NumberField
          label="Width of the lamp's fitting"
          unit="mm"
          value={settings.fittingMm}
          fallback={DEFAULT_SETTINGS.fittingMm}
          {...RANGES.fittingMm}
          onCommit={(fittingMm): void => {
            onChange({ fittingMm });
          }}
        />
        <p className="opt-hint">
          A plain bulb socket is about 30 mm. For a wider holder or a ceiling rose, measure across
          it: the blocks stay clear of it.
        </p>
        <p className="opt-hint">
          Use a clear bulb with a small glowing part and a mirrored top. A frosted one or one with
          long LED strips blurs the picture.
          {settings.glassDiameterMm <= BIG_BULB_MM &&
            ` For a bulb over ${String(BIG_BULB_MM)} mm wide, set its glass under More options, or the blocks can touch it.`}
        </p>
      </div>
      <div className="rail-section">
        <PrinterChoice printer={settings} onPrinter={props.onPrinter} />
      </div>
      <ImageDrop
        label="Silhouette"
        kind="silhouette"
        picture={silhouette}
        onChoose={(): void => {
          props.onChoose('silhouette');
        }}
        onFile={props.onSilhouette}
        onReject={props.onSilhouetteReject}
        onClear={props.onClearSilhouette}
      />

      <div className="rail-disclosures">
        <Disclosure
          title="Measure your lamp"
          summary="With a small printed gauge"
          changed={settings.autoHeight ? 0 : 1}
        >
          <MeasureLamp
            settings={settings}
            onUse={onChange}
            onDownload={props.onGauge}
            downloading={props.gaugeSaving}
            error={props.gaugeError}
          />
        </Disclosure>
        <Disclosure
          title="More options"
          summary="Dark and light, blocks, bulb"
          open={props.moreOpen}
          onOpen={props.onMoreOpen}
          changed={changedCount(settings) + thresholds}
        >
          <MoreOptions {...props} picture={picture} />
        </Disclosure>
      </div>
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

/** A segmented setting with the kit's label, its changed dot and its way back. */
function ChoiceSetting<T extends string>(props: {
  readonly label: string;
  readonly value: T;
  readonly fallback: T;
  readonly options: readonly { readonly value: T; readonly label: string }[];
  readonly onChange: (value: T) => void;
}): JSX.Element {
  const { label, value, fallback, options, onChange } = props;
  const changed = value !== fallback;
  return (
    <div className="k-field">
      <span className="k-field__label" aria-hidden="true">
        {label}
        {changed && <ChangedDot />}
      </span>
      <Segmented
        label={changed ? `${label} (changed)` : label}
        stretch
        value={value}
        options={options}
        onChange={onChange}
      />
      {changed && (
        <BackTo
          words={options.find((o) => o.value === fallback)?.label ?? fallback}
          name={label}
          onBack={(): void => {
            onChange(fallback);
          }}
        />
      )}
    </div>
  );
}

function MoreOptions(props: ControlsProps & { readonly picture: PictureView }): JSX.Element {
  const { settings, scene, picture, silhouette, onChange } = props;
  const lampRef = useRef<HTMLDivElement | null>(null);
  const reachX = lampReach(scene.board.width);
  const reachY = lampReach(scene.board.height);
  const formed = silhouette && !silhouette.blank ? silhouette : null;
  const { silhouetteMm } = props;
  const morePieces = settings.pieces !== DEFAULT_SETTINGS.pieces;
  return (
    <>
      {!picture.blank && (
        <Group title="Picture">
          <PictureLook
            kind="picture"
            picture={picture}
            onLook={props.onLookPicture}
            onInvert={props.onInvertPicture}
          />
          <p className="opt-hint">
            For a photo whose tones are close, or a light shape on a dark ground.
          </p>
        </Group>
      )}
      {formed && (
        <Group title="Silhouette">
          <PictureLook
            kind="silhouette"
            picture={formed}
            onLook={props.onLookSilhouette}
            onInvert={props.onInvertSilhouette}
          />
          <NumberField
            label="Largest silhouette size"
            long
            none="Automatic"
            value={settings.silhouetteMaxMm}
            fallback={DEFAULT_SETTINGS.silhouetteMaxMm}
            {...RANGES.silhouetteMaxMm}
            onCommit={(silhouetteMaxMm): void => {
              onChange({ silhouetteMaxMm });
            }}
          />
          <p className="opt-hint">
            {silhouetteMm
              ? `The silhouette is ${sizeWords(silhouetteMm.width, silhouetteMm.height)}. `
              : ''}
            Set the most its longer side may be when the blocks must fit a space.
          </p>
        </Group>
      )}

      <Group title="Blocks">
        <div className="k-field">
          <Slider
            label="How many blocks"
            value={settings.pieces}
            {...RANGES.pieces}
            step={0.05}
            ends={['few', 'many']}
            valueText={piecesWords}
            changed={morePieces}
            onCommit={(pieces): void => {
              onChange({ pieces });
            }}
          />
          {morePieces && (
            <BackTo
              words="the usual number"
              name="How many blocks"
              onBack={(): void => {
                onChange({ pieces: DEFAULT_SETTINGS.pieces });
              }}
            />
          )}
        </div>
        <p className="opt-hint">Fewer are less work to place. The shadow is nearly the same.</p>
        <ChoiceSetting
          label="How to place the blocks"
          value={settings.placing}
          fallback={DEFAULT_SETTINGS.placing}
          options={PLACINGS}
          onChange={(placing): void => {
            onChange({ placing });
          }}
        />
        <p className="opt-hint">{PLACING_HINTS[settings.placing]}</p>
      </Group>

      <Group title="Lamp">
        <div ref={lampRef}>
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
        </div>
        {lampProblems(scene).map((p) => (
          // Not an alert: the status heading reads the same sentence out.
          <div key={p.key} className="opt-fix">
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
          {`For a bulb over ${String(BIG_BULB_MM)} mm wide. A bulb's name has its glass: G45 is 45 mm wide, A60 is 60 mm.`}
        </p>
        <ChoiceSetting
          label={formed ? 'Where the lamp goes in the picture' : 'Where the lamp goes'}
          value={settings.autoLamp ? 'auto' : 'fixed'}
          fallback="auto"
          options={LAMP_PLACES}
          onChange={(v): void => {
            onChange({ autoLamp: v === 'auto' });
          }}
        />
        {settings.autoLamp ? (
          <p className="opt-hint">
            Fix it when the hole is cut already, or when a fitting is near a corner.
          </p>
        ) : (
          <>
            <p className="opt-hint">
              The lamp stays here whatever else you change. Click the picture in the view to move
              it, or type where (0, 0 is the centre).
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
        {formed && (
          <>
            <ChoiceSetting
              label="Where the lamp goes in the silhouette"
              value={settings.autoSilhouetteLamp ? 'auto' : 'fixed'}
              fallback="auto"
              options={LAMP_PLACES}
              onChange={(v): void => {
                onChange({ autoSilhouetteLamp: v === 'auto' });
              }}
            />
            {settings.autoSilhouetteLamp ? (
              <p className="opt-hint">
                Fix it when the lamp should be in one part of the shape the blocks form.
              </p>
            ) : (
              <SilhouetteSpotField
                maskUrl={formed.maskUrl}
                x={settings.silhouetteLampX}
                y={settings.silhouetteLampY}
                spot={props.spot}
                onChange={onChange}
              />
            )}
          </>
        )}
      </Group>
    </>
  );
}
