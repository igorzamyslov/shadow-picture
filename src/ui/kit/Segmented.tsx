/** One of a few choices in a pill track; the pressed one is a raised thumb (the insert generator's Segmented). */

import { type JSX, useId } from 'react';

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
  /** Present: the choice is blocked, stays in its place and says why under it. */
  readonly blockedReason?: string | undefined;
}

export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  tone = 'quiet',
  stretch = false,
  blockedReason,
}: SegmentedProps<T>): JSX.Element {
  const id = useId();
  const blocked = blockedReason !== undefined;
  const track = (
    <div
      className={`k-seg${stretch ? ' k-seg--stretch' : ''}`}
      role="group"
      aria-label={label}
      data-tone={tone}
      data-blocked={blocked ? 'true' : undefined}
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          className="k-seg__item"
          aria-pressed={o.value === value}
          aria-disabled={blocked ? 'true' : undefined}
          aria-describedby={blocked ? id : undefined}
          onClick={(): void => {
            if (!blocked) onChange(o.value);
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
  if (!blocked) return track;
  return (
    <>
      {track}
      <p className="opt-hint" id={id}>
        {blockedReason}
      </p>
    </>
  );
}
