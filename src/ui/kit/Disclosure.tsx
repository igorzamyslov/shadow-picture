/** A row that opens a panel under it ("More options"); the panel exists only while open. */

import { type JSX, type ReactNode, useId, useState } from 'react';
import { Icon } from './icons';

export interface DisclosureProps {
  readonly title: string;
  /** 13 px muted, under the title: what is inside, in a few words. */
  readonly summary?: string;
  readonly defaultOpen?: boolean;
  readonly children: ReactNode;
}

export function Disclosure({ title, summary, defaultOpen = false, children }: DisclosureProps): JSX.Element {
  const [open, setOpen] = useState(defaultOpen);
  const panelId = useId();
  return (
    <div className="k-disclosure">
      <button
        type="button"
        className="k-disclosure__button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={(): void => {
          setOpen(!open);
        }}
      >
        <span className="k-disclosure__text">
          <span className="k-disclosure__title">{title}</span>
          {summary !== undefined && <span className="k-disclosure__summary">{summary}</span>}
        </span>
        <span className="k-disclosure__chevron" aria-hidden="true">
          <Icon name="chevron-down" size={16} />
        </span>
      </button>
      {open && (
        <div className="k-disclosure__panel" id={panelId}>
          {children}
        </div>
      )}
    </div>
  );
}
