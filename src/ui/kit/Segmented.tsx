/** One of a few choices in a pill track; the pressed one is a raised thumb (the insert generator's Segmented). */

import { Fragment, type JSX, useId } from 'react';

export interface SegmentedOption<T extends string> {
  readonly value: T;
  readonly label: string;
  /** Present: this one choice is blocked and this says why. */
  readonly blockedReason?: string | undefined;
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
      {options.map((o) => {
        const own = blocked ? undefined : o.blockedReason;
        const off = blocked || own !== undefined;
        return (
          <Fragment key={o.value}>
            <button
              type="button"
              className="k-seg__item"
              aria-pressed={o.value === value}
              aria-disabled={off ? 'true' : undefined}
              aria-describedby={blocked ? id : own !== undefined ? `${id}-${o.value}` : undefined}
              title={own}
              onClick={(): void => {
                if (!off) onChange(o.value);
              }}
            >
              {o.label}
            </button>
            {own !== undefined && (
              <span id={`${id}-${o.value}`} className="visually-hidden">
                {own}
              </span>
            )}
          </Fragment>
        );
      })}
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
