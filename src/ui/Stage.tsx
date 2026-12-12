/**
 * The stage, the insert generator's order: the status heading (the page's one h1) with the Lamp
 * switch at its right end, the notes that need attention, the 3D frame, then the caption row under
 * the frame with the outline chips and Reset view at its right end. A loading message takes its
 * own pill over the frame.
 */

import { type JSX, type ReactNode } from 'react';
import { Button } from './kit/Button';
import { Icon } from './kit/icons';
import { Segmented } from './kit/Segmented';
import { StatusHeading, type StatusTone } from './kit/StatusHeading';

export interface OutlineChip {
  readonly label: string;
  readonly pressed: boolean;
  /** A colour token, the line's colour in the view. */
  readonly swatch: string;
  readonly onToggle: () => void;
}

export interface StageProps {
  readonly tone: StatusTone;
  readonly title: string;
  readonly line?: ReactNode;
  /** What the status asks for (Retry), beside the Lamp switch. */
  readonly action?: ReactNode;
  readonly lampOn: boolean;
  readonly onLamp: (on: boolean) => void;
  readonly notes: ReactNode;
  readonly viewer: ReactNode;
  /** A one-line message over the frame (working, no result yet). */
  readonly pill: string | null;
  readonly caption: string;
  readonly outlines: readonly OutlineChip[];
  readonly onResetView: () => void;
  /** Read out politely when it changes: the status in words. */
  readonly announce: string;
}

export function Stage(props: StageProps): JSX.Element {
  return (
    <div className="stage-col">
      <div className="stage-top" data-region="status">
        <StatusHeading
          tone={props.tone}
          title={props.title}
          line={props.line}
          extra={
            <>
              {props.action}
              <Segmented
                label="Lamp"
                tone="track"
                value={props.lampOn ? 'on' : 'off'}
                options={[
                  { value: 'off', label: 'Lamp off' },
                  { value: 'on', label: 'Lamp on' },
                ]}
                onChange={(v): void => {
                  props.onLamp(v === 'on');
                }}
              />
            </>
          }
        />
        <p className="visually-hidden" aria-live="polite">
          {props.announce}
        </p>
      </div>
      {props.notes}
      <div className="frame" data-lamp={props.lampOn ? 'on' : 'off'}>
        {props.viewer}
        {props.pill !== null && (
          <div className="frame__pill">
            <span className="k-pill">
              <span className="spin" aria-hidden="true">
                <Icon name="arc" size={16} />
              </span>
              {props.pill}
            </span>
          </div>
        )}
      </div>
      <div className="caption">
        <span className="caption__hint">{props.caption}</span>
        <span className="caption__controls">
          {props.outlines.map((o) => (
            <button
              key={o.label}
              type="button"
              className="k-chip"
              aria-pressed={o.pressed}
              onClick={o.onToggle}
            >
              <span className="k-chip__swatch" style={{ ['--swatch' as string]: `var(${o.swatch})` }} aria-hidden="true" />
              {o.label}
            </button>
          ))}
          <Button variant="quiet" icon="refresh" onClick={props.onResetView}>
            Reset view
          </Button>
        </span>
      </div>
    </div>
  );
}
