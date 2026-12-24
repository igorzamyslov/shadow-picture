/**
 * The phone's bottom sheet (the insert generator's src/kit/Sheet.tsx): folded it peeks over the foot
 * of the screen with the top of its content in reach; open it takes the lower part and scrolls
 * inside, with the stage still in sight above. It opens and closes with its handle, or Escape.
 */

import { type JSX, type ReactNode, useId, useRef } from 'react';
import { Icon } from './icons';

export interface SheetProps {
  /** Its name for assistive technology. */
  readonly label: string;
  /** The handle's words. */
  readonly title: string;
  readonly open: boolean;
  readonly onOpen: (open: boolean) => void;
  readonly children: ReactNode;
}

export function Sheet({ label, title, open, onOpen, children }: SheetProps): JSX.Element {
  const bodyId = useId();
  const handleRef = useRef<HTMLButtonElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const toggle = (next: boolean): void => {
    // Folded, the sheet shows the top of its content again.
    if (!next && bodyRef.current) bodyRef.current.scrollTop = 0;
    onOpen(next);
  };
  return (
    <aside
      className="k-sheet"
      aria-label={label}
      data-open={open ? 'true' : 'false'}
      onKeyDown={(event): void => {
        if (event.key !== 'Escape' || !open) return;
        toggle(false);
        handleRef.current?.focus();
      }}
    >
      <button
        ref={handleRef}
        type="button"
        className="k-sheet__handle"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={(): void => {
          toggle(!open);
        }}
      >
        <span className="k-sheet__grip" aria-hidden="true" />
        <span className="k-sheet__title">{title}</span>
        <span className="k-sheet__chevron" aria-hidden="true">
          <Icon name="chevron-down" size={16} />
        </span>
      </button>
      <div className="k-sheet__body" id={bodyId} ref={bodyRef}>
        {children}
      </div>
    </aside>
  );
}
