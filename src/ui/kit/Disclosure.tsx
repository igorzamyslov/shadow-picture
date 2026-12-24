/** A row that opens a panel under it ("More options"); the panel exists only while open. */

import { type JSX, type ReactNode, useId, useState } from 'react';
import { Icon } from './icons';

export interface DisclosureProps {
  readonly title: string;
  /** 13 px muted, under the title: what is inside, in a few words. */
  readonly summary?: string;
  /** "<n> changed" in place of the summary, with the changed dot, while settings inside differ from their defaults. */
  readonly changed?: number;
  /** With `onOpen`: held open or closed from outside, so that something elsewhere can open it. */
  readonly open?: boolean;
  readonly onOpen?: (open: boolean) => void;
  readonly children: ReactNode;
}

export function Disclosure({
  title,
  summary,
  changed = 0,
  open: held,
  onOpen,
  children,
}: DisclosureProps): JSX.Element {
  const [own, setOwn] = useState(false);
  const open = held ?? own;
  const panelId = useId();
  return (
    <div className="k-disclosure">
      <button
        type="button"
        className="k-disclosure__button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={(): void => {
          setOwn(!open);
          onOpen?.(!open);
        }}
      >
        <span className="k-disclosure__text">
          <span className="k-disclosure__title">{title}</span>
          {changed > 0 ? (
            <span className="k-disclosure__summary" data-changed="true">
              <span className="k-dot" aria-hidden="true" />
              {`${String(changed)} changed`}
            </span>
          ) : (
            summary !== undefined && <span className="k-disclosure__summary">{summary}</span>
          )}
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
