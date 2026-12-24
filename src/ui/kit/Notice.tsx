/**
 * A banner: a bold lead, its words and up to two pills (the insert generator's Notice). A note can
 * be hidden with its ×; an error cannot unless it blocks nothing. An error is an alert: it is read
 * out the moment it appears.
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
  readonly primary?: NoticeChoice | undefined;
  readonly secondary?: NoticeChoice | undefined;
  readonly onClose?: (() => void) | undefined;
}

export function Notice({
  tone,
  title,
  children,
  primary,
  secondary,
  onClose,
}: NoticeProps): JSX.Element {
  return (
    <div
      className="k-notice"
      role={tone === 'error' ? 'alert' : undefined}
      data-tone={tone}
      data-closable={onClose ? 'true' : undefined}
    >
      <p className="k-notice__text">
        <strong>{title}</strong> {children}
      </p>
      {(primary ?? secondary) && (
        <span className="k-notice__actions">
          {primary && (
            <Button variant="primary" onClick={primary.onClick}>
              {primary.label}
            </Button>
          )}
          {secondary && (
            <Button variant="secondary" onClick={secondary.onClick}>
              {secondary.label}
            </Button>
          )}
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
