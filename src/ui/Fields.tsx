/**
 * Inputs that commit on release, in the kit's field anatomy (label above, a box with the value and
 * its unit, the field's error under it).
 *
 * Every committed value starts a solve, so a slider must not commit on each pixel of a drag, and a
 * number box commits on Enter or on leaving it. A number the rules refuse is never committed and
 * never silently changed: what was typed stays, the box turns red and says the allowed range. Each
 * field keeps a draft tied to the value it was typed over, so a new value from outside replaces it
 * without an effect syncing props into state.
 */

import { type JSX, type ReactNode, useId, useState } from 'react';
import { flushSync } from 'react-dom';
import { type NumberCheck, checkLength, checkNumber, checkShare, formatNumber } from './fieldRules';
import { lengthWords } from './words';

export interface SliderProps {
  /** So that something elsewhere can lead here. */
  readonly id?: string;
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  /** Words at the two ends, e.g. few ↔ many. */
  readonly ends?: readonly [string, string];
  /** The value in words, shown at the right of the label and read by a screen reader. */
  readonly format?: (value: number) => string;
  /** The value in words for a screen reader only, when nothing is shown beside the label. */
  readonly valueText?: (value: number) => string;
  /** Present: the slider is blocked, stays in its place and says why under it. */
  readonly blockedReason?: string | undefined;
  /** The value differs from its default: the label has the changed dot. */
  readonly changed?: boolean;
  /** The value under the finger while it moves, null once it is let go: for a picture that follows. */
  readonly onPreview?: (value: number | null) => void;
  readonly onCommit: (value: number) => void;
}

export function Slider({
  id: givenId,
  label,
  value,
  min,
  max,
  step,
  ends,
  format,
  valueText,
  blockedReason,
  changed = false,
  onPreview,
  onCommit,
}: SliderProps): JSX.Element {
  const [draft, setDraft] = useState<number | null>(null);
  const madeId = useId();
  const id = givenId ?? madeId;
  const blocked = blockedReason !== undefined;
  const shown = blocked ? value : (draft ?? value);
  const commit = (): void => {
    if (draft === null) return;
    if (!blocked && draft !== value) onCommit(draft);
    setDraft(null);
    onPreview?.(null);
  };
  const words = format?.(shown);
  return (
    <div className="k-field" data-blocked={blocked ? 'true' : undefined}>
      <span className="k-slider__head">
        <label className="k-slider__label" htmlFor={id}>
          {label}
          {changed && <ChangedDot />}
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
        aria-valuetext={words ?? valueText?.(shown)}
        aria-disabled={blocked ? 'true' : undefined}
        aria-describedby={blocked ? `${id}-why` : undefined}
        onChange={(e): void => {
          if (blocked) return;
          setDraft(Number(e.target.value));
          onPreview?.(Number(e.target.value));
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
      {blocked && (
        <p className="opt-hint" id={`${id}-why`}>
          {blockedReason}
        </p>
      )}
    </div>
  );
}

export interface NumberFieldProps {
  readonly label: string;
  readonly value: number;
  readonly min?: number;
  readonly max?: number;
  /** "mm" also takes what is typed in cm or m. */
  readonly unit?: string;
  /** A length that may be metres: it is shown with its own unit ("400 mm", "1.5 m"), not beside a fixed one. */
  readonly long?: boolean;
  /** So that something elsewhere can lead here. */
  readonly id?: string;
  /** The default: while the value differs, the field has a dot and "Back to <default>". */
  readonly fallback?: number;
  /** For a percentage of something this long: a length is taken as well. */
  readonly wholeMm?: number;
  /** The box may be empty, which is 0: what the app does then, in a word ("Automatic"). */
  readonly none?: string;
  /** For a default that moves: whether the value is the person's own, and the way back to following it. */
  readonly own?: { readonly changed: boolean; readonly onBack: () => void };
  readonly onCommit: (value: number) => void;
}

interface Draft {
  readonly text: string;
  /** The value the text was typed over; a different value from outside replaces the draft. */
  readonly base: number;
  readonly error: string | null;
}

/** A number box that commits on Enter or blur, only a value its rules allow. */
export function NumberField({
  label,
  value,
  min,
  max,
  unit,
  long = false,
  id: givenId,
  fallback,
  none,
  wholeMm,
  own,
  onCommit,
}: NumberFieldProps): JSX.Element {
  const [stored, setDraft] = useState<Draft | null>(null);
  const madeId = useId();
  const id = givenId ?? madeId;
  const isLength = long || unit === 'mm';
  const check = (text: string): NumberCheck =>
    none !== undefined && text.trim() === ''
      ? { ok: true, value: 0 }
      : isLength
        ? checkLength(text, min, max)
        : wholeMm !== undefined && min !== undefined && max !== undefined
          ? checkShare(text, wholeMm, min, max)
          : checkNumber(text, min, max, unit);
  const words = (v: number): string =>
    none !== undefined && v === 0 ? '' : long ? lengthWords(v) : formatNumber(v);
  const draft = stored?.base === value ? stored : null;
  const error = draft?.error ?? null;
  const commit = (): void => {
    if (draft === null) return;
    const result = check(draft.text);
    if (!result.ok) {
      setDraft({ ...draft, error: result.message });
      return;
    }
    setDraft(null);
    // Typing the value a moving default has just now makes it the person's own.
    if (result.value !== value || own?.changed === false) onCommit(result.value);
  };
  const changed = own?.changed ?? (fallback !== undefined && value !== fallback);
  return (
    <div className="k-field">
      <label className="k-field__label" htmlFor={id}>
        {label}
        {unit !== undefined && <span className="visually-hidden">{` (${unit})`}</span>}
        {changed && <ChangedDot />}
      </label>
      <span className="k-field__box field-box" data-invalid={error !== null ? '' : undefined}>
        <input
          id={id}
          className="k-field__input"
          type="text"
          inputMode="decimal"
          enterKeyHint="done"
          autoComplete="off"
          placeholder={none}
          value={draft?.text ?? words(value)}
          // Nothing typed here is waiting: Undo is the page's (historyKeys.ts).
          data-committed={draft === null ? '' : undefined}
          aria-invalid={error !== null ? true : undefined}
          aria-describedby={error !== null ? `${id}-error` : undefined}
          onChange={(e): void => {
            const text = e.target.value;
            // An error stays until the text is mended, then goes at once.
            const still = error !== null ? check(text) : null;
            setDraft({
              text,
              base: value,
              error: still !== null && !still.ok ? still.message : null,
            });
          }}
          onBlur={commit}
          onKeyDown={(e): void => {
            if (e.key === 'Enter') commit();
          }}
        />
        {unit !== undefined && (
          <span className="k-field__unit" aria-hidden="true">
            {unit}
          </span>
        )}
      </span>
      {error !== null && (
        <p className="k-field__error" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
      {fallback !== undefined && changed && error === null && (
        <BackTo
          words={
            none !== undefined && fallback === 0
              ? none.toLowerCase()
              : isLength
                ? lengthWords(fallback)
                : `${formatNumber(fallback)}${unit ? ` ${unit}` : ''}`
          }
          name={label}
          onBack={(): void => {
            setDraft(null);
            if (own) own.onBack();
            else onCommit(fallback);
          }}
        />
      )}
    </div>
  );
}

/** The changed-from-default mark (the reference's Settings dot), with its words for a screen reader. */
export function ChangedDot(): JSX.Element {
  return (
    <>
      <span className="k-dot" aria-hidden="true" />
      <span className="visually-hidden"> (changed)</span>
    </>
  );
}

/**
 * "Back to <default>": the way back for one changed setting. The button goes with the difference,
 * so the keyboard moves to the field it was for: the box, the slider, or the choice now pressed.
 */
export function BackTo({
  words,
  name,
  onBack,
}: {
  readonly words: string;
  readonly name: string;
  readonly onBack: () => void;
}): JSX.Element {
  return (
    <button
      type="button"
      className="link k-back"
      aria-label={`Back to ${words} for ${name}`}
      onClick={(event): void => {
        const field = event.currentTarget.closest('.k-field');
        flushSync(onBack);
        field?.querySelector<HTMLElement>('input, [aria-pressed="true"]')?.focus();
      }}
    >
      {`Back to ${words}`}
    </button>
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
  readonly hint?: ReactNode;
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
