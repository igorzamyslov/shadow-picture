/**
 * The stage, the insert generator's order: the status heading (the page's one h1) with the view
 * switch at its right end, an error that stops the next step, the frame with the 3D or the flat view,
 * the caption row under it with that view's controls at its right end, then the notes. A loading message
 * takes its own pill over the frame. On a short screen the frame gives way first, then the stage
 * scrolls, so no control is ever cut off.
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

/** The 3D view unlit or lit, or the shadow straight on. */
export type StageView = 'off' | 'on' | 'flat';

export interface StageProps {
  readonly tone: StatusTone;
  readonly title: string;
  readonly line?: ReactNode;
  /** What the status asks for (Retry), beside the view switch. */
  readonly action?: ReactNode;
  readonly view: StageView;
  readonly onView: (view: StageView) => void;
  /** Why there is no 3D view here, when there is none. */
  readonly no3d: string | undefined;
  /** An error in the way of the next step, over the frame. */
  readonly banner?: ReactNode;
  /** Under the caption. */
  readonly notes: ReactNode;
  readonly viewer: ReactNode;
  /** A one-line message over the frame (working, no result yet). */
  readonly pill: string | null;
  readonly caption: string;
  /** The view's own controls, or the flat view's legend, at the caption's right end. */
  readonly controls: ReactNode;
  /** Read out politely when it changes: the status in words. */
  readonly announce: string;
  /** Read out at once when it appears: a failure and what to do about it. */
  readonly alert: string;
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
                label="View"
                tone="track"
                value={props.view}
                options={[
                  { value: 'off', label: 'Lamp off', blockedReason: props.no3d },
                  { value: 'on', label: 'Lamp on', blockedReason: props.no3d },
                  { value: 'flat', label: 'Flat' },
                ]}
                onChange={props.onView}
              />
            </>
          }
        />
        <p className="visually-hidden" aria-live="polite">
          {props.announce}
        </p>
        <p className="visually-hidden" role="alert">
          {props.alert}
        </p>
      </div>
      {props.banner}
      <div className="frame">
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
        <span className="caption__controls">{props.controls}</span>
      </div>
      {props.notes}
    </div>
  );
}

/** The 3D view's controls: which outlines it draws, and the way back to where the camera started. */
export function ViewControls({
  outlines,
  onResetView,
}: {
  readonly outlines: readonly OutlineChip[];
  readonly onResetView: () => void;
}): JSX.Element {
  return (
    <>
      {outlines.map((o) => (
        <button
          key={o.label}
          type="button"
          className="k-chip"
          aria-pressed={o.pressed}
          onClick={o.onToggle}
        >
          <span
            className="k-chip__swatch"
            style={{ ['--swatch' as string]: `var(${o.swatch})` }}
            aria-hidden="true"
          />
          {o.label}
        </button>
      ))}
      <Button variant="quiet" icon="refresh" onClick={onResetView}>
        Reset view
      </Button>
    </>
  );
}
