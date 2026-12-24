/**
 * The header: the mark and the wordmark (not a heading: the page's h1 is the stage's), the
 * picture's name, Undo and Redo, and the one Download (the insert generator's header). A blocked
 * button stays focusable and says why. A first visit has no picture yet, so it has no Download
 * either, and Undo and Redo only when there is something to go back to (its first picture undone).
 */

import { type JSX } from 'react';
import { historyTitle, isMac } from './historyKeys';
import { Button, IconButton } from './kit/Button';
import { Logo } from './kit/icons';

export interface HeaderProps {
  readonly pictureName: string | null;
  readonly downloadBlocked: string | undefined;
  readonly downloading: boolean;
  /** False on a first visit. */
  readonly showDownload: boolean;
  readonly onDownload: () => void;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
}

export function Header({
  pictureName,
  downloadBlocked,
  downloading,
  showDownload,
  onDownload,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
}: HeaderProps): JSX.Element {
  const mac = isMac(navigator.userAgent);
  return (
    <header className="hd" data-picture={pictureName !== null ? 'true' : undefined}>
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
      {(showDownload || canUndo || canRedo) && (
        <span className="hd-history">
          <IconButton
            icon="undo"
            label="Undo"
            title={historyTitle('undo', mac)}
            shortcuts="Control+Z Meta+Z"
            blockedReason={canUndo ? undefined : 'Nothing to undo'}
            onClick={onUndo}
          />
          <IconButton
            icon="redo"
            label="Redo"
            title={historyTitle('redo', mac)}
            shortcuts="Control+Y Control+Shift+Z Meta+Shift+Z"
            blockedReason={canRedo ? undefined : 'Nothing to redo'}
            onClick={onRedo}
          />
        </span>
      )}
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
