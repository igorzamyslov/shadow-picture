/**
 * "Measure your lamp": save a small gauge to print, type what it shows, use what that says. The
 * four fields have the names the printed sheet gives them, and nothing here has to be measured
 * with a ruler or from the middle of the lamp.
 */

import { type JSX, useId, useState } from 'react';
import { measuringParts } from '../core/centreRing';
import { type Scene } from '../core/types';
import { Button } from './kit/Button';
import {
  NOTHING_READ,
  type TypedReadings,
  checkReadings,
  measureWords,
  measuredDesign,
} from './measureRules';
import { type Design, type Settings } from './settings';
import { lengthWords } from './words';

export interface MeasureLampProps {
  readonly settings: Settings;
  readonly scene: Scene;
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
  readonly unit?: string;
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
        {props.unit !== undefined && (
          <span className="k-field__unit" aria-hidden="true">
            {props.unit}
          </span>
        )}
      </span>
    </div>
  );
}

export function MeasureLamp(props: MeasureLampProps): JSX.Element {
  const { settings, scene } = props;
  const [typed, setTyped] = useState<Omit<TypedReadings, 'size'>>(NOTHING_READ);
  /** The size in the person's hand; until they say or have it, the one this design would print. */
  const [size, setSize] = useState<string | null>(null);
  const saysId = useId();
  const { bedWidthMm: width, bedDepthMm: depth, bedHeightMm: height } = settings;
  const bed = { width, depth, height };
  const { gauge } = measuringParts(scene, settings.mounting, settings.fittingMm, bed);
  const planned = gauge.ok ? String(gauge.plan.size.number) : '';
  const readings = { ...typed, size: size ?? planned };
  const checked = checkReadings(readings);
  const patch = checked.kind === 'read' ? measuredDesign(checked.measure) : null;
  const inUse =
    patch !== null &&
    (Object.keys(patch) as (keyof Design)[]).every((k) => settings[k] === patch[k]);
  const read = (key: keyof typeof typed) => (text: string) => {
    setTyped({ ...typed, [key]: text });
  };

  if (!gauge.ok && size === null) {
    const light = lengthWords(scene.lamp.heightMm);
    const why = {
      'too-high': `For a light ${light} from the surface a tape measure is as exact as a gauge.`,
      'too-low': `A light ${light} from the surface is too close to it for the gauge.`,
      bed: 'The gauge for this light does not fit your printer.',
      'print-height': 'The gauge for this light does not fit your printer.',
    }[gauge.why];
    return <p className="opt-hint">{`${why} ${BY_HAND}`}</p>;
  }
  return (
    <>
      <p className="opt-hint">
        Print the gauge, stand it anywhere beside the lit lamp, and read four numbers off it. It
        tells how high the light is and how wide it glows, with no ruler.
      </p>
      {gauge.ok && (
        <>
          <Button
            icon="download"
            blockedReason={props.downloading ? 'The gauge is being made.' : undefined}
            onClick={(): void => {
              setSize(planned);
              props.onDownload();
            }}
          >
            Download the gauge
          </Button>
          <p className="opt-hint">
            {`Size ${planned}, for a light ${String(gauge.plan.size.fromMm)} to ${String(gauge.plan.size.toMm)} mm from the surface. If yours is clearly closer or farther, type a rough "Height of the light" under More options first.`}
          </p>
        </>
      )}
      {props.error !== null && (
        <p className="k-field__error" role="alert">
          {props.error}
        </p>
      )}
      <div className="opt-grid">
        <ReadingField
          label="Left spot"
          value={typed.left}
          describedBy={saysId}
          onChange={read('left')}
        />
        <ReadingField
          label="Right spot"
          value={typed.right}
          describedBy={saysId}
          onChange={read('right')}
        />
        <ReadingField
          label="Middle spot from"
          value={typed.from}
          describedBy={saysId}
          onChange={read('from')}
        />
        <ReadingField
          label="Middle spot to"
          value={typed.to}
          describedBy={saysId}
          onChange={read('to')}
        />
        <ReadingField
          label="Size on the gauge"
          value={readings.size}
          describedBy={saysId}
          onChange={setSize}
        />
      </div>
      <p
        id={saysId}
        className={checked.kind === 'wrong' ? 'k-field__error' : 'opt-says'}
        role="status"
      >
        {checked.kind === 'wrong' && checked.text}
        {checked.kind === 'read' &&
          measureWords(checked.size, checked.measure, settings.emitterLateralMm)}
      </p>
      <Button
        blockedReason={
          inUse
            ? 'These are in use. Undo takes them back.'
            : checked.kind === 'read'
              ? undefined
              : checked.text
        }
        onClick={(): void => {
          if (patch === null) return;
          setSize(readings.size);
          props.onUse(patch);
        }}
      >
        Use these
      </Button>
      {inUse && <p className="opt-hint">In use. Undo takes them back.</p>}
    </>
  );
}
