/**
 * "Measure your lamp": save a small gauge to print, type what it shows, use what that says. The
 * fields have the names the printed sheet gives them, and nothing here has to be known, or
 * measured with a ruler or from the middle of the lamp.
 */

import { type JSX, useId, useState } from 'react';
import { GAUGE_REACH_MM, gaugeTooBig } from '../core/gauge';
import { NumberField } from './Fields';
import { RANGES } from './fieldRules';
import { Button } from './kit/Button';
import {
  NOTHING_READ,
  READING_NAMES,
  READING_ORDER,
  type TypedReadings,
  atHeight,
  checkReadings,
  lampPlace,
  measureWords,
  measuredDesign,
} from './measureRules';
import { type Design, type Settings, suggestedHeight, usableBed } from './settings';

export interface MeasureLampProps {
  readonly settings: Settings;
  readonly onUse: (patch: Partial<Design>) => void;
  readonly onDownload: () => void;
  readonly downloading: boolean;
  readonly error: string | null;
}

const BY_HAND =
  'measure from the surface to the middle of the glowing part, with the lamp off, and type it here.';

function ReadingField(props: {
  readonly label: string;
  readonly value: string;
  readonly describedBy: string;
  readonly onChange: (text: string) => void;
}): JSX.Element {
  const id = useId();
  return (
    <div className="k-field">
      <label className="k-field__label" htmlFor={id}>
        {props.label}
      </label>
      <span className="k-field__box field-box">
        <input
          id={id}
          className="k-field__input"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={props.value}
          aria-describedby={props.describedBy}
          onChange={(e): void => {
            props.onChange(e.target.value);
          }}
        />
      </span>
    </div>
  );
}

export function MeasureLamp(props: MeasureLampProps): JSX.Element {
  const { settings } = props;
  const [typed, setTyped] = useState<TypedReadings>(NOTHING_READ);
  const saysId = useId();
  const checked = checkReadings(typed);
  const patch = checked.kind === 'read' ? measuredDesign(checked.measure) : null;
  const inUse =
    patch !== null && !settings.autoHeight && settings.lampHeightMm === patch.lampHeightMm;
  const field = (key: keyof TypedReadings): JSX.Element => (
    <ReadingField
      key={key}
      label={READING_NAMES[key]}
      value={typed[key]}
      describedBy={saysId}
      onChange={(text): void => {
        setTyped({ ...typed, [key]: text });
      }}
    />
  );
  return (
    <>
      <p className="opt-hint">
        {`Print the gauge, stand it anywhere beside the lit lamp, and read three numbers off it. It tells how high the light is, with no ruler. One gauge fits every lamp up to ${String(GAUGE_REACH_MM / 10)} cm.`}
      </p>
      {gaugeTooBig(usableBed(settings)) === null ? (
        <Button
          icon="download"
          blockedReason={props.downloading ? 'The gauge is being made.' : undefined}
          onClick={props.onDownload}
        >
          Download the gauge
        </Button>
      ) : (
        <p className="opt-hint">{`The gauge does not fit your printer: ${BY_HAND}`}</p>
      )}
      {props.error !== null && (
        <p className="k-field__error" role="alert">
          {props.error}
        </p>
      )}
      <div className="opt-grid opt-grid--three">{READING_ORDER.map(field)}</div>
      <p
        id={saysId}
        className={checked.kind === 'wrong' ? 'k-field__error' : 'opt-says'}
        role="status"
      >
        {checked.kind === 'wrong' && checked.text}
        {checked.kind === 'read' && measureWords(checked.measure)}
      </p>
      {checked.kind === 'read' && <p className="opt-hint">{lampPlace(checked.measure)}</p>}
      <Button
        blockedReason={
          inUse
            ? 'These are in use. Undo takes them back.'
            : checked.kind === 'read'
              ? undefined
              : checked.text
        }
        onClick={(): void => {
          if (patch !== null) props.onUse(patch);
        }}
      >
        Use these
      </Button>
      {inUse && <p className="opt-hint">In use. Undo takes them back.</p>}
      <NumberField
        label="Height of the light"
        long
        value={settings.lampHeightMm}
        fallback={suggestedHeight(settings)}
        own={{
          changed: !settings.autoHeight,
          onBack: (): void => {
            props.onUse({ autoHeight: true });
          },
        }}
        {...RANGES.lampHeightMm}
        onCommit={(lampHeightMm): void => {
          props.onUse(atHeight(lampHeightMm));
        }}
      />
      <p className="opt-hint">
        {settings.autoHeight
          ? `It goes with the picture size. For a light you cannot move, or one over ${String(GAUGE_REACH_MM / 10)} cm up, ${BY_HAND}`
          : 'This is your own height, and the lamp keeps its place in the picture. "Where the lamp goes" under More options changes that.'}
      </p>
    </>
  );
}
