/**
 * The header: the mark and the wordmark (not a heading: the page's h1 is the stage's), the
 * picture's name, and the one Download (the insert generator's header). Download stays focusable
 * while blocked and says why. A first visit has no picture yet, so it has no Download either (the
 * insert generator's first visit).
 */

import { type JSX } from 'react';
import { Button } from './kit/Button';
import { Logo } from './kit/icons';

export interface HeaderProps {
  readonly pictureName: string | null;
  readonly downloadBlocked: string | undefined;
  readonly downloading: boolean;
  /** False on a first visit. */
  readonly showDownload: boolean;
  readonly onDownload: () => void;
}

export function Header({
  pictureName,
  downloadBlocked,
  downloading,
  showDownload,
  onDownload,
}: HeaderProps): JSX.Element {
  return (
    <header className="hd">
      <Logo />
      <span className="hd-wordmark">Shadow Picture</span>
      {pictureName !== null && (
        <>
          <span className="hd-divider" aria-hidden="true" />
          <span className="hd-name ellipsis" title={pictureName}>
            {pictureName}
          </span>
        </>
      )}
      <span className="hd-grow" />
      {showDownload && (
        <Button
          variant="primary"
          icon="download"
          blockedReason={downloadBlocked}
          onClick={onDownload}
        >
          {downloading ? 'Preparing…' : 'Download'}
        </Button>
      )}
    </header>
  );
}
