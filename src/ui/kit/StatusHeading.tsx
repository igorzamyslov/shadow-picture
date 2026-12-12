/**
 * The stage's status: a tone's round icon, the page's one h1 and a muted line; controls to the right
 * (the insert generator's StatusHeading). The title is one line, cut with an ellipsis, the whole of
 * it in a `title` (on a phone it wraps, so the number in it is never cut).
 */

import { type JSX, type ReactNode } from 'react';
import { Icon, type IconName } from './icons';

export type StatusTone = 'neutral' | 'info' | 'fit' | 'warn' | 'error';

/** The h1's id: an action whose control goes away hands the focus here. */
export const STATUS_TITLE_ID = 'status-title';

const TONE_ICON: Record<StatusTone, IconName> = {
  neutral: 'image',
  info: 'arc',
  fit: 'check',
  warn: 'warn',
  error: 'alert',
};

export interface StatusHeadingProps {
  readonly tone: StatusTone;
  readonly title: string;
  readonly line?: ReactNode;
  /** The controls at the row's right end. */
  readonly extra?: ReactNode;
}

export function StatusHeading({ tone, title, line, extra }: StatusHeadingProps): JSX.Element {
  return (
    <div className="k-status" data-tone={tone}>
      <div className="k-status__lead">
        <span className="k-status__icon">
          <Icon name={TONE_ICON[tone]} size={20} />
        </span>
        <div className="k-status__text">
          <h1 id={STATUS_TITLE_ID} className="k-status__title ellipsis" title={title} tabIndex={-1}>
            {title}
          </h1>
          {line !== undefined && <span className="k-status__line">{line}</span>}
        </div>
      </div>
      {extra !== undefined && <div className="k-status__extra">{extra}</div>}
    </div>
  );
}
