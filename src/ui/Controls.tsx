/**
 * The rail. Deliberately minimal: the picture, the optional silhouette, its size, two
 * sliders and Shuffle. Everything physical (printer, lamp, glass) and the look of the page are under "More options" (the
 * insert generator's progressive disclosure: no mode switch), because the defaults match the
 * photographed blocks and most people should never need to touch them. More options says how many
 * of its settings differ from their defaults, gives each one "Back to <default>", and "Reset all"
 * can be undone. On a phone the rail is a sheet that peeks over the foot of the screen, so the
 * silhouette, which most people leave out, comes last there.
 *
 * A first visit, with no picture yet, has nothing to adjust: the rail says what the three steps are
 * and the stage holds the one place to start (the insert generator's first visit).
 */

import { type JSX, type ReactNode, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { GAUGE_RADIUS_MM } from '../core/gauge';
import { defaultGapFor, gapRange } from '../core/sizes';
import { type Scene } from '../core/types';
import { ExampleThumb } from './ExampleThumb';
import { EXAMPLES, type Example } from './examples';
import { BackTo, ChangedDot, NumberField, Slider } from './Fields';
import {
  PRINTER_FIELD_IDS,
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
import { KitButton } from './KitButton';
import { type FileKind } from './useFilePickers';
import { type ThemeChoice } from './persist';
import { QUICK_SIZES_MM } from './limits';
import { type Look } from './prepare';
import {
  BED_MARGIN_MM,
  DEFAULT_SETTINGS,
  type Design,
  GNOMON_BEST_MM,
  PRINTER_PRESETS,
  type Printer,
  type Settings,
  changedCount,
  lampHeightFromGnomon,
  suggestedHeight,
} from './settings';
import { sizeWords } from './summary';
import { lengthWords, sizeName } from './words';

const TILE_STYLE_WORDS: Record<Settings['tileStyle'], string> = {
  shards: 'Shards',
  masonry: 'Masonry',
};

const MOUNTINGS: readonly { readonly value: Settings['mounting']; readonly label: string }[] = [
  { value: 'board', label: 'A board with a hole for the lamp' },
  { value: 'surface', label: 'A wall or ceiling with a lamp fitting' },
];

export interface ControlsProps {
  readonly settings: Settings;
  /** The board, as wide and high as the picture makes it, and the lamp on it. */
  readonly scene: Scene;
  readonly onChange: (patch: Partial<Design>) => void;
  /** The printer is this browser's, not the picture's: Undo and a kit leave it alone. */
  readonly onPrinter: (patch: Partial<Printer>) => void;
  readonly picture: PictureView | null;
  readonly silhouette: PictureView | null;
  readonly onPicture: (file: File) => void;
  readonly onSilhouette: (file: File) => void;
  /** A file dropped on a field that is not a picture. */
  readonly onPictureReject: (message: string) => void;
  readonly onSilhouetteReject: (message: string) => void;
  readonly onClearSilhouette: () => void;
  readonly onExample: (example: Example) => void;
  readonly onShuffle: () => void;
  readonly onLookPicture: (look: Look) => void;
  readonly onLookSilhouette: (look: Look) => void;
  readonly onInvertPicture: (invert: boolean) => void;
  readonly onInvertSilhouette: (invert: boolean) => void;
  /** Ask for a file of this kind. */
  readonly onChoose: (kind: FileKind) => void;
  readonly phone: boolean;
  readonly theme: ThemeChoice;
  readonly onTheme: (choice: ThemeChoice) => void;
  /** Put More options' settings back to their defaults. */
  readonly onReset: () => void;
  /** Reset all was the last change: it can be undone in its place. */
  readonly justReset: boolean;
  readonly onUndoReset: () => void;
  readonly moreOpen: boolean;
  readonly onMoreOpen: (open: boolean) => void;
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
  const { settings, picture, silhouette, onChange } = props;
  const mosaic = silhouette !== null;
  if (picture === null) return <FirstVisitRail {...props} />;
  const pictureSection = (
    <section className="rail-section" aria-labelledby="rail-picture">
      <h2 id="rail-picture" className="rail-head">
        Picture
      </h2>
      <ImageDrop
        label="Picture"
        kind="picture"
        hint="The shadow you want: a dark shape on a light ground. Drop it here or paste it."
        picture={picture}
        onChoose={(): void => {
          props.onChoose('picture');
        }}
        onFile={props.onPicture}
        onLook={props.onLookPicture}
        onInvert={props.onInvertPicture}
        onReject={props.onPictureReject}
      />
      <div className="rail-picker" role="group" aria-labelledby="rail-picker">
        <p id="rail-picker" className="rail-examples">
          Or try an example
        </p>
        <div className="rail-picker__row">
          {EXAMPLES.map((example) => (
            <button
              key={example.name}
              type="button"
              className="example-pick"
              aria-label={example.name}
              title={example.name}
              onClick={(): void => {
                props.onExample(example);
              }}
            >
              <ExampleThumb example={example} />
            </button>
          ))}
        </div>
      </div>
      <p className="rail-examples">
        Or go on with one you made:{' '}
        <KitButton
          link
          onChoose={(): void => {
            props.onChoose('kit');
          }}
        />
      </p>
    </section>
  );
  const silhouetteSection = (
    <section className="rail-section" aria-labelledby="rail-silhouette">
      <h2 id="rail-silhouette" className="rail-head">
        Silhouette <span className="rail-head__aside">optional</span>
      </h2>
      <ImageDrop
        label="Silhouette"
        kind="silhouette"
        hint="A second picture for the blocks themselves to form, seen with the lamp off."
        picture={silhouette}
        onChoose={(): void => {
          props.onChoose('silhouette');
        }}
        onFile={props.onSilhouette}
        onLook={props.onLookSilhouette}
        onInvert={props.onInvertSilhouette}
        onReject={props.onSilhouetteReject}
        onClear={props.onClearSilhouette}
      />
    </section>
  );
  const size = <SizeSection {...props} />;
  const blocks = (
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
        value={settings.clusterPosition}
        {...RANGES.clusterPosition}
        step={0.04}
        ends={['compact', 'spread']}
        valueText={clusterWords}
        blockedReason={
          mosaic
            ? 'With a silhouette, the blocks take its size. Remove it to set the size here.'
            : undefined
        }
        onCommit={(clusterPosition): void => {
          onChange({ clusterPosition });
        }}
      />
      <Button variant="secondary" icon="shuffle" onClick={props.onShuffle}>
        Shuffle the blocks
      </Button>
    </section>
  );
  return (
    <div className="rail-body">
      {props.phone ? (
        <>
          {pictureSection}
          {size}
          {blocks}
          {silhouetteSection}
        </>
      ) : (
        <>
          {pictureSection}
          {size}
          {silhouetteSection}
          {blocks}
        </>
      )}

      <div className="rail-disclosures">
        {props.details}
        <Disclosure
          title="More options"
          summary="Printer, lamp, appearance"
          open={props.moreOpen}
          onOpen={props.onMoreOpen}
          changed={changedCount(settings)}
        >
          <MoreOptions {...props} mosaic={mosaic} />
        </Disclosure>
      </div>

      <p className="rail-foot">Your settings are kept in this browser. Pictures are not.</p>
    </div>
  );
}

/** How big the shadow picture is: on a board, a wall or a ceiling. */
function SizeSection({ settings, scene, onChange }: ControlsProps): JSX.Element {
  const { boardLongMm, mounting, fittingMm } = settings;
  const { width, height } = scene.board;
  return (
    <section className="rail-section" aria-labelledby="rail-size">
      <h2 id="rail-size" className="rail-head">
        Picture size
      </h2>
      <NumberField
        label="Longer side"
        long
        value={boardLongMm}
        {...RANGES.boardLongMm}
        onCommit={(v): void => {
          onChange({ boardLongMm: v });
        }}
      />
      <div className="k-chips k-chips--row" role="group" aria-label="Common sizes">
        {QUICK_SIZES_MM.map((v) => (
          <button
            key={v}
            type="button"
            className="k-chip"
            aria-pressed={v === boardLongMm}
            onClick={(): void => {
              onChange({ boardLongMm: v });
            }}
          >
            {sizeName(v)}
          </button>
        ))}
      </div>
      <p className="opt-hint">
        {`The shadow is ${sizeWords(width, height)}. Any size up to ${lengthWords(RANGES.boardLongMm.max)}, in mm, cm, m, feet or inches.`}
      </p>
      <div className="k-field">
        <span className="k-field__label" aria-hidden="true">
          Where it goes
        </span>
        <div className="k-chips k-chips--stack" role="group" aria-label="Where it goes">
          {MOUNTINGS.map((m) => (
            <button
              key={m.value}
              type="button"
              className="k-chip"
              aria-pressed={m.value === mounting}
              onClick={(): void => {
                onChange({ mounting: m.value });
              }}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>
      {mounting === 'surface' && (
        <>
          <NumberField
            label="Fitting width"
            unit="mm"
            value={fittingMm}
            fallback={DEFAULT_SETTINGS.fittingMm}
            {...RANGES.fittingMm}
            onCommit={(v): void => {
              onChange({ fittingMm: v });
            }}
          />
          <p className="opt-hint">
            The ceiling rose, or the base of the lamp holder, measured across. The blocks stay clear
            of it.
          </p>
        </>
      )}
    </section>
  );
}

function PrinterGroup({ settings, onPrinter }: ControlsProps): JSX.Element {
  const { bedWidthMm, bedDepthMm, bedHeightMm } = settings;
  return (
    <Group title="Printer">
      <div className="k-field">
        <span className="k-field__label" aria-hidden="true">
          Common beds (mm)
        </span>
        <div className="k-chips k-chips--row" role="group" aria-label="Common print beds">
          {PRINTER_PRESETS.map(({ side, height }) => (
            <button
              key={side}
              type="button"
              className="k-chip"
              aria-label={`${String(side)} mm bed, ${String(height)} mm high`}
              aria-pressed={bedWidthMm === side && bedDepthMm === side && bedHeightMm === height}
              onClick={(): void => {
                onPrinter({ bedWidthMm: side, bedDepthMm: side, bedHeightMm: height });
              }}
            >
              {side}
            </button>
          ))}
        </div>
      </div>
      <div className="opt-grid">
        <NumberField
          label="Bed width"
          unit="mm"
          id={PRINTER_FIELD_IDS.bed}
          value={bedWidthMm}
          {...RANGES.bedWidthMm}
          onCommit={(v): void => {
            onPrinter({ bedWidthMm: v });
          }}
        />
        <NumberField
          label="Bed depth"
          unit="mm"
          value={bedDepthMm}
          {...RANGES.bedDepthMm}
          onCommit={(v): void => {
            onPrinter({ bedDepthMm: v });
          }}
        />
        <NumberField
          label="Print height"
          unit="mm"
          id={PRINTER_FIELD_IDS.height}
          value={bedHeightMm}
          {...RANGES.bedHeightMm}
          onCommit={(v): void => {
            onPrinter({ bedHeightMm: v });
          }}
        />
      </div>
      <p className="opt-hint">
        {`No block is made bigger than this. ${String(BED_MARGIN_MM)} mm along each edge of the bed is kept free.`}
      </p>
      <ChoiceSetting
        label="Paper for the template"
        value={settings.paper}
        options={[
          { value: 'a4', label: 'A4' },
          { value: 'letter', label: 'Letter' },
        ]}
        onChange={(paper): void => {
          onPrinter({ paper });
        }}
      />
    </Group>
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

/** A segmented setting with the kit's label and, where it has a default, its changed dot and way back. */
function ChoiceSetting<T extends string>(props: {
  readonly label: string;
  readonly value: T;
  readonly fallback?: T;
  readonly options: readonly { readonly value: T; readonly label: string }[];
  readonly blockedReason?: string | undefined;
  readonly onChange: (value: T) => void;
}): JSX.Element {
  const { fallback } = props;
  const changed = fallback !== undefined && props.value !== fallback;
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
          words={props.options.find((o) => o.value === fallback)?.label ?? fallback}
          name={props.label}
          onBack={(): void => {
            props.onChange(fallback);
          }}
        />
      )}
    </div>
  );
}

function MoreOptions(props: ControlsProps & { readonly mosaic: boolean }): JSX.Element {
  const { settings, scene, onChange, mosaic, justReset } = props;
  const [tip, setTip] = useState('');
  const undoRef = useRef<HTMLButtonElement | null>(null);
  const resetRef = useRef<HTMLButtonElement | null>(null);
  const lampRef = useRef<HTMLDivElement | null>(null);
  const reachX = lampReach(scene.board.width);
  const reachY = lampReach(scene.board.height);
  const changed = changedCount(settings);
  const bestHeight = suggestedHeight(settings);
  const bestGap = defaultGapFor(settings.boardLongMm);
  const gaps = gapRange(settings.boardLongMm);
  const problem = gnomonProblem(tip);
  const typedTip = checkNumber(tip);
  const calibrated = typedTip.ok ? lampHeightFromGnomon(typedTip.value) : null;

  // Reset all goes with the changes: the keyboard moves to its Undo, and back to Reset all after Undo.
  // Only when the focus went with them: Undo in the header, or its keys, leave it where it is.
  const wasReset = useRef(justReset);
  useEffect(() => {
    if (wasReset.current === justReset) return;
    wasReset.current = justReset;
    if (document.activeElement !== document.body) return;
    (justReset ? undoRef : resetRef).current?.focus();
  }, [justReset]);

  return (
    <>
      <PrinterGroup {...props} />

      <Group title="Block details">
        <div className="opt-grid">
          <NumberField
            label="Gap between blocks"
            unit="mm"
            value={settings.gapMm}
            fallback={bestGap}
            own={{
              changed: !settings.autoGap,
              onBack: (): void => {
                onChange({ autoGap: true });
              },
            }}
            {...gaps}
            onCommit={(gapMm): void => {
              onChange({ gapMm });
            }}
          />
        </div>
        <p className="opt-hint">
          {settings.autoGap
            ? 'The gap goes with the picture size until you type your own.'
            : `This is your own gap. For this size, about ${lengthWords(bestGap)} suits it${
                settings.gapMm > gaps.max ? `, and ${lengthWords(gaps.max)} is the most` : ''
              }.`}
        </p>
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
            long
            value={settings.lampHeightMm}
            fallback={bestHeight}
            own={{
              changed: !settings.autoHeight,
              onBack: (): void => {
                onChange({ autoHeight: true });
              },
            }}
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
          {settings.autoHeight
            ? 'The height goes with the picture size until you type your own. Measure it from the surface to the middle of the glow.'
            : `This is your own height. For this size, about ${lengthWords(bestHeight)} suits it.`}
        </p>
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
              Click the picture in the view to place the lamp, or type where (0, 0 is the centre).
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
          Print gnomon.stl from the kit, stand it {String(GAUGE_RADIUS_MM)} mm from the lamp, light
          the lamp and measure from the lamp to the tip of the post's shadow.
        </p>
        <p className="opt-hint">
          {`The post is for a light up to about ${String(GNOMON_BEST_MM)} mm from the surface. ${
            settings.lampHeightMm > GNOMON_BEST_MM
              ? `Yours is at ${lengthWords(settings.lampHeightMm)}, so measure with a ruler instead`
              : 'If yours is higher, measure with a ruler instead'
          }: from the surface to the middle of the glow. Type that in "Height of the light".`}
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
        {justReset ? (
          <p className="opt-undo" role="status">
            <span>The options are back to their defaults.</span>
            <button ref={undoRef} type="button" className="link" onClick={props.onUndoReset}>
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
