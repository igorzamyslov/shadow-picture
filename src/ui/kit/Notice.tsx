/**
 * A banner: a bold lead, its words and up to two pills (the insert generator's Notice). The pills
 * are secondary: the page's one primary button is Download. A note can be hidden with its ×; an
 * error has none, because it says why the next step is stuck. An error is an alert: it is read out
 * the moment it appears.
 */

import { type JSX, type ReactNode } from 'react';
import { Button, IconButton } from './Button';

export interface NoticeChoice {
  readonly label: string;
  readonly onClick: () => void;
  /** It takes the person somewhere and puts the keyboard there itself; the note stays. */
  readonly leads?: boolean;
}

export interface NoticeProps {
  readonly tone: 'info' | 'warn' | 'error';
  /** Said in bold first. */
  readonly title: string;
  readonly children?: ReactNode;
  readonly choices?: readonly NoticeChoice[];
  readonly onClose?: (() => void) | undefined;
}

export function Notice({ tone, title, children, choices = [], onClose }: NoticeProps): JSX.Element {
  return (
    <div
      className="k-notice"
      role={tone === 'error' ? 'alert' : undefined}
      data-tone={tone}
      data-closable={onClose ? 'true' : undefined}
    >
      <div className="k-notice__text">
        <strong>{title}</strong> {children}
      </div>
      {choices.length > 0 && (
        <span className="k-notice__actions">
          {choices.map((c) => (
            <Button key={c.label} variant="secondary" onClick={c.onClick}>
              {c.label}
            </Button>
          ))}
        </span>
      )}
      {onClose && (
        <span className="k-notice__close">
          <IconButton icon="close" label="Hide this note" onClick={onClose} />
        </span>
      )}
    </div>
  );
}
