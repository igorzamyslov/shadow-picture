/**
 * A modal dialog over the page (the insert generator's src/kit/Dialog.tsx): a native <dialog>
 * opened with showModal(), so the browser keeps the focus inside, makes the page behind inert and
 * handles Escape. The owner mounts it to open and unmounts it to close; the focus then goes back
 * to what had it, unless the owner has moved it since. On a phone it is the whole screen: the
 * heading and Close at the top, the primary button at the foot, and what is between them scrolls.
 */

import { type JSX, type ReactNode, useLayoutEffect, useRef } from 'react';

export interface DialogProps {
  /** The id of the heading inside that names the dialog. */
  readonly labelledBy: string;
  /** Escape: the owner decides, and unmounts the dialog. */
  readonly onClose: () => void;
  /** The heading, and Close. */
  readonly head: ReactNode;
  /** The one primary button. */
  readonly foot: ReactNode;
  readonly children: ReactNode;
}

export function Dialog({ labelledBy, onClose, head, foot, children }: DialogProps): JSX.Element {
  const ref = useRef<HTMLDialogElement | null>(null);
  // A layout effect: the children's own effects may move the focus, and need the dialog open.
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return undefined;
    const opener = document.activeElement;
    dialog.showModal();
    return (): void => {
      dialog.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="k-dialog"
      aria-labelledby={labelledBy}
      onCancel={(event): void => {
        // Not the browser's own close: the state decides, so the two never disagree.
        event.preventDefault();
        onClose();
      }}
    >
      <div className="k-dialog__head">{head}</div>
      <div className="k-dialog__body">{children}</div>
      <div className="k-dialog__foot">{foot}</div>
    </dialog>
  );
}
