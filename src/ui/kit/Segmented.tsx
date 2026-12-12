/** One of a few choices in a pill track; the pressed one is a raised thumb (the insert generator's Segmented). */

import { type JSX } from 'react';

export interface SegmentedOption<T extends string> {
  readonly value: T;
  readonly label: string;
}

export interface SegmentedProps<T extends string> {
  /** The group's name, read before the options. */
  readonly label: string;
  readonly options: readonly SegmentedOption<T>[];
  readonly value: T;
  readonly onChange: (value: T) => void;
  /** `quiet` on `--fill-quiet` (the rail), `track` on `--track` (the stage). */
  readonly tone?: 'quiet' | 'track';
  readonly stretch?: boolean;
}

export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  tone = 'quiet',
  stretch = false,
}: SegmentedProps<T>): JSX.Element {
  return (
    <div className={`k-seg${stretch ? ' k-seg--stretch' : ''}`} role="group" aria-label={label} data-tone={tone}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          className="k-seg__item"
          aria-pressed={o.value === value}
          onClick={(): void => {
            onChange(o.value);
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
