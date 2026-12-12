/**
 * Inputs that commit on release, in the kit's field anatomy (label above, a box with the value and
 * its unit).
 *
 * Every committed value starts a solve, so a slider must not commit on each
 * pixel of a drag. Each field keeps a draft while the user is mid-gesture and
 * shows the committed prop otherwise — no effect syncing props into state.
 */

import { type JSX, useId, useState } from 'react';

export interface SliderProps {
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  /** Words at the two ends, e.g. few ↔ many. */
  readonly ends?: readonly [string, string];
  /** The value in words, shown at the right of the label and read by a screen reader. */
  readonly format?: (value: number) => string;
  readonly onCommit: (value: number) => void;
}

export function Slider({ label, value, min, max, step, ends, format, onCommit }: SliderProps): JSX.Element {
  const [draft, setDraft] = useState<number | null>(null);
  const id = useId();
  const shown = draft ?? value;
  const commit = (): void => {
    if (draft !== null && draft !== value) onCommit(draft);
    setDraft(null);
  };
  const words = format?.(shown);
  return (
    <div className="k-field">
      <span className="k-slider__head">
        <label className="k-slider__label" htmlFor={id}>
          {label}
        </label>
        {words !== undefined && (
          <span className="k-slider__value" aria-hidden="true">
            {words}
          </span>
        )}
      </span>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={shown}
        aria-valuetext={words ?? (ends ? `${String(shown)} (${ends[0]} to ${ends[1]})` : undefined)}
        onChange={(e): void => {
          setDraft(Number(e.target.value));
        }}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
      />
      {ends && (
        <span className="k-slider__ends" aria-hidden="true">
          <span>{ends[0]}</span>
          <span>{ends[1]}</span>
        </span>
      )}
    </div>
  );
}

export interface NumberFieldProps {
  readonly label: string;
  readonly value: number;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly unit?: string;
  readonly onCommit: (value: number) => void;
}

/** A number box that commits on Enter or blur, and ignores junk. */
export function NumberField({ label, value, min, max, step, unit, onCommit }: NumberFieldProps): JSX.Element {
  const [draft, setDraft] = useState<string | null>(null);
  const id = useId();
  const commit = (): void => {
    if (draft !== null) {
      const v = Number(draft);
      if (draft.trim() !== '' && Number.isFinite(v)) {
        const lo = min ?? Number.NEGATIVE_INFINITY;
        const hi = max ?? Number.POSITIVE_INFINITY;
        const clamped = Math.min(hi, Math.max(lo, v));
        if (clamped !== value) onCommit(clamped);
      }
    }
    setDraft(null);
  };
  return (
    <div className="k-field">
      <label className="k-field__label" htmlFor={id}>
        {label}
      </label>
      <span className="k-field__box field-box">
        <input
          id={id}
          className="k-field__input"
          type="number"
          inputMode="decimal"
          value={draft ?? String(Math.round(value * 100) / 100)}
          {...(min !== undefined ? { min } : {})}
          {...(max !== undefined ? { max } : {})}
          step={step ?? 1}
          onChange={(e): void => {
            setDraft(e.target.value);
          }}
          onBlur={commit}
          onKeyDown={(e): void => {
            if (e.key === 'Enter') commit();
          }}
        />
        {unit && <span className="k-field__unit">{unit}</span>}
      </span>
    </div>
  );
}

/** A check row: the words on the left, the box on the right. */
export function CheckRow({
  label,
  hint,
  checked,
  onChange,
}: {
  readonly label: string;
  readonly hint?: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}): JSX.Element {
  return (
    <label className="k-check">
      <span className="k-check__text">
        <span className="k-check__label">{label}</span>
        {hint !== undefined && <span className="k-check__hint">{hint}</span>}
      </span>
      <input
        type="checkbox"
        className="k-check__box"
        checked={checked}
        onChange={(e): void => {
          onChange(e.target.checked);
        }}
      />
    </label>
  );
}
