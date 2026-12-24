/**
 * The notes under the 3D view (the insert generator's StageNotes): the first three, then "Show all
 * (n)". A hidden note is not gone for good: "Show hidden notes (n)" brings them back. Hiding one
 * hands the keyboard to the note that takes its place, else to that button, so it never falls back
 * to the top of the page.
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
  readonly choices?: readonly NoticeChoice[];
  readonly onHide: () => void;
}

/** A choice whose note goes with it: the heading says what came of it. */
function thenStatus(choice: NoticeChoice): NoticeChoice {
  return choice.leads
    ? choice
    : {
        label: choice.label,
        onClick: (): void => {
          choice.onClick();
          focusStatus();
        },
      };
}

export interface StageNotesProps {
  readonly notes: readonly StageNote[];
  /** How many that still hold have been hidden. */
  readonly hidden: number;
  readonly onShowHidden: () => void;
}

export function StageNotes({ notes, hidden, onShowHidden }: StageNotesProps): JSX.Element | null {
  const [all, setAll] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  if (notes.length === 0 && hidden === 0) return null;
  const more = notes.length > NOTES_SHOWN;
  const shown = all ? notes : notes.slice(0, NOTES_SHOWN);
  const focusNote = (i: number): void => {
    const list = listRef.current;
    const closers = list?.querySelectorAll<HTMLElement>('.k-notice__close button');
    const next =
      closers?.[Math.min(i, closers.length - 1)] ??
      list?.querySelector<HTMLElement>('.notes__more button');
    if (next) next.focus();
    else focusStatus();
  };
  return (
    <div className="notes" ref={listRef} role="group" aria-label="Notes">
      {shown.map((n, i) => (
        <Notice
          key={n.key}
          tone={n.tone}
          title={n.title}
          choices={(n.choices ?? []).map(thenStatus)}
          onClose={(): void => {
            // At once, so that the notes left are the ones to choose the next focus from.
            flushSync(n.onHide);
            focusNote(i);
          }}
        >
          {n.text}
        </Notice>
      ))}
      {(more || hidden > 0) && (
        <div className="notes__more">
          {more && (
            <Button
              variant="quiet"
              expanded={all}
              onClick={(): void => {
                setAll(!all);
              }}
            >
              {all ? 'Show fewer' : `Show all (${String(notes.length)})`}
            </Button>
          )}
          {hidden > 0 && (
            <Button
              variant="quiet"
              onClick={(): void => {
                flushSync(onShowHidden);
                focusNote(0);
              }}
            >
              {`Show hidden notes (${String(hidden)})`}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
