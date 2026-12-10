/**
 * Inputs that commit on release.
 *
 * Every committed value starts a solve, so a slider must not commit on each
 * pixel of a drag. Each field keeps a draft while the user is mid-gesture and
 * shows the committed prop otherwise — no effect syncing props into state.
 */

import { type JSX, type ReactNode, useState } from 'react';

export interface SliderProps {
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  /** Words at the two ends, e.g. few ↔ many. */
  readonly ends?: readonly [string, string];
  readonly onCommit: (value: number) => void;
}

export function Slider({ label, value, min, max, step, ends, onCommit }: SliderProps): JSX.Element {
  const [draft, setDraft] = useState<number | null>(null);
  const commit = (): void => {
    if (draft !== null && draft !== value) onCommit(draft);
    setDraft(null);
  };
  return (
    <label className="field">
      <span className="field__label">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={draft ?? value}
        onChange={(e): void => {
          setDraft(Number(e.target.value));
        }}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
      />
      {ends && (
        <span className="field__ends">
          <span>{ends[0]}</span>
          <span>{ends[1]}</span>
        </span>
      )}
    </label>
  );
}

export interface NumberFieldProps {
  readonly label: ReactNode;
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
    <label className="field field--row">
      <span className="field__label">{label}</span>
      <span className="field__num">
        <input
          type="number"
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
        {unit && <span className="field__unit">{unit}</span>}
      </span>
    </label>
  );
}
