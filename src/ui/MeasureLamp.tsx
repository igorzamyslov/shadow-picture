/**
 * "Measure your lamp": save a small gauge to print, type what it shows, use what that says. The
 * fields have the names the printed sheet gives them, and nothing here has to be known, or
 * measured with a ruler or from the middle of the lamp.
 */

import { type JSX, useId, useState } from 'react';
import { GAUGE_REACH_MM, gaugeTooBig } from '../core/gauge';
import { Button } from './kit/Button';
import {
  NOTHING_READ,
  READING_NAMES,
  type TypedReadings,
  checkReadings,
  lampPlace,
  measureWords,
  measuredDesign,
} from './measureRules';
import { type Design, type Settings, usableBed } from './settings';

export interface MeasureLampProps {
  readonly settings: Settings;
  readonly onUse: (patch: Partial<Design>) => void;
  readonly onDownload: () => void;
  readonly downloading: boolean;
  readonly error: string | null;
}

const BY_HAND =
  'Measure from the surface to the middle of the glow, with the lamp off, and type that in "Height of the light" under More options.';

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

const FOR_THE_HEIGHT = ['left', 'middle', 'right'] as const;
const FOR_THE_GLOW = ['glowFrom', 'glowTo'] as const;

export function MeasureLamp(props: MeasureLampProps): JSX.Element {
  const { settings } = props;
  const [typed, setTyped] = useState<TypedReadings>(NOTHING_READ);
  const saysId = useId();
  const checked = checkReadings(typed);
  const patch = checked.kind === 'read' ? measuredDesign(checked.measure) : null;
  const inUse =
    patch !== null &&
    (Object.keys(patch) as (keyof Design)[]).every((k) => settings[k] === patch[k]);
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
        <p className="opt-hint">{`The gauge does not fit your printer. ${BY_HAND}`}</p>
      )}
      {props.error !== null && (
        <p className="k-field__error" role="alert">
          {props.error}
        </p>
      )}
      <div className="opt-grid opt-grid--three">{FOR_THE_HEIGHT.map(field)}</div>
      <p className="opt-hint">
        Two more tell how wide it glows. Leave them empty if you like: the height matters more.
      </p>
      <div className="opt-grid">{FOR_THE_GLOW.map(field)}</div>
      <p
        id={saysId}
        className={checked.kind === 'wrong' ? 'k-field__error' : 'opt-says'}
        role="status"
      >
        {checked.kind === 'wrong' && checked.text}
        {checked.kind === 'read' && measureWords(checked.measure, settings.emitterLateralMm)}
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
    </>
  );
}
