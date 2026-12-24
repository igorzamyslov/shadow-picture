/**
 * The notes under the 3D view (the insert generator's StageNotes): the first three, then "Show all
 * (n)". Hiding one hands the keyboard to the note that takes its place, and the last one hands it
 * to the status heading, so it never falls back to the top of the page.
 */

import { type JSX, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Button } from './kit/Button';
import { Notice, type NoticeChoice } from './kit/Notice';
import { focusStatus } from './kit/statusFocus';

/** How many notes show before "Show all". */
export const NOTES_SHOWN = 3;

export interface StageNote {
  readonly key: string;
  readonly tone: 'info' | 'warn';
  readonly title: string;
  readonly text: string;
  readonly primary?: NoticeChoice | undefined;
  readonly secondary?: NoticeChoice | undefined;
  readonly onHide: () => void;
}

/** A choice whose note goes with it: the heading says what came of it. */
function thenStatus(choice: NoticeChoice | undefined): NoticeChoice | undefined {
  if (choice?.leads) return choice;
  return (
    choice && {
      label: choice.label,
      onClick: (): void => {
        choice.onClick();
        focusStatus();
      },
    }
  );
}

export function StageNotes({
  notes,
}: {
  readonly notes: readonly StageNote[];
}): JSX.Element | null {
  const [all, setAll] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  if (notes.length === 0) return null;
  const more = notes.length > NOTES_SHOWN;
  const shown = all ? notes : notes.slice(0, NOTES_SHOWN);
  return (
    <div className="notes" ref={listRef} role="group" aria-label="Notes">
      {shown.map((n, i) => (
        <Notice
          key={n.key}
          tone={n.tone}
          title={n.title}
          primary={thenStatus(n.primary)}
          secondary={thenStatus(n.secondary)}
          onClose={(): void => {
            // At once, so that the notes left are the ones to choose the next focus from.
            flushSync(n.onHide);
            const left = listRef.current?.querySelectorAll<HTMLElement>('.k-notice__close button');
            const next = left?.[Math.min(i, left.length - 1)];
            if (next) next.focus();
            else focusStatus();
          }}
        >
          {n.text}
        </Notice>
      ))}
      {more && (
        <div className="notes__more">
          <Button
            variant="quiet"
            expanded={all}
            onClick={(): void => {
              setAll(!all);
            }}
          >
            {all ? 'Show fewer' : `Show all (${String(notes.length)})`}
          </Button>
        </div>
      )}
    </div>
  );
}
