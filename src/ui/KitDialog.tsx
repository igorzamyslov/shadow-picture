/**
 * The Download dialog: what the kit will hold and for which printer, what to print first, what in it
 * cannot be printed, and the one button that saves it. No print time: that depends on the printer.
 */

import { type JSX, useEffect, useId, useRef } from 'react';
import { type BlockTooBig, type KitProblem, type KitSummary } from '../export/index';
import { Button, IconButton } from './kit/Button';
import { Dialog } from './kit/Dialog';
import { Notice } from './kit/Notice';
import { noPlacingText, noPlacingTitle, placingRows } from './placingWords';
import { type BigPrint } from './summary';
import { type NoteAction } from './reasonNotes';
import { PAPER_NAMES, count, lengthWords, weight } from './words';

/** Why the kit could not be counted or made, for the person. */
export interface KitError {
  readonly text: string;
  /** A part of the page is missing: only loading it again is sure to bring it. */
  readonly reload: boolean;
}

export interface KitDialogProps {
  /** Null while it is being counted. */
  readonly summary: KitSummary | null;
  /** Said when it takes a lot of plastic. */
  readonly big: BigPrint | null;
  /** The change that makes it smaller. */
  readonly onSmaller: (fix: NoteAction) => void;
  /** Nobody has said how high the light is: the blocks are for a height it may not have. */
  readonly guessedHeight: boolean;
  /** To the printer's field, for another one. */
  readonly onPrinter: () => void;
  readonly saving: boolean;
  readonly error: KitError | null;
  readonly onDownload: () => void;
  readonly onClose: () => void;
}

/** How many problems are listed before the rest are only counted. */
const PROBLEMS_SHOWN = 3;

const size = (s: BlockTooBig['sizeMm']): string =>
  `${String(s.width)} × ${String(s.depth)} × ${String(s.height)} mm`;

function problemWords(problem: KitProblem): string {
  return `Block ${String(problem.block)} is too big for the printer: it is ${size(problem.sizeMm)}, and there is room for ${size(problem.bedMm)}.`;
}

export function KitDialog({
  summary,
  big,
  onSmaller,
  guessedHeight,
  onPrinter,
  saving,
  error,
  onDownload,
  onClose,
}: KitDialogProps): JSX.Element {
  const titleId = useId();
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => {
    titleRef.current?.focus();
  }, []);
  const placing = summary?.placing;
  const rows: readonly (readonly [string, string])[] = summary
    ? [
        ['Blocks', String(summary.blocks)],
        ['Print plates', String(summary.plates)],
        ...placingRows(summary),
        ['Filament', `about ${weight(summary.filamentGrams)}`],
        [
          summary.placing.way === 'paper'
            ? 'Template to place them by'
            : 'Paper template, in case you need it',
          `${count(summary.templatePages, 'page')}, ${PAPER_NAMES[summary.paper]}`,
        ],
      ]
    : [];
  const fix = big?.fix;
  const problems = summary?.problems ?? [];
  const more = problems.length - PROBLEMS_SHOWN;
  const blocked = saving
    ? 'The kit is being prepared.'
    : summary === null
      ? error === null
        ? 'The kit is being counted.'
        : undefined
      : undefined;
  return (
    <Dialog
      labelledBy={titleId}
      onClose={onClose}
      head={
        <>
          <h1 id={titleId} ref={titleRef} className="kit-dialog__title" tabIndex={-1}>
            Your kit
          </h1>
          <IconButton icon="close" label="Close" onClick={onClose} />
        </>
      }
      foot={
        <Button variant="primary" icon="download" wide blockedReason={blocked} onClick={onDownload}>
          {saving ? 'Preparing…' : error !== null ? 'Try again' : 'Download the kit'}
        </Button>
      }
    >
      {summary && (
        <dl className="kit-dialog__rows">
          {rows.map(([label, value]) => (
            <div key={label} className="kit-dialog__row">
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
          <div className="kit-dialog__row">
            <dt>Printer</dt>
            <dd>
              {size(summary.bedMm)}{' '}
              <button type="button" className="link" onClick={onPrinter}>
                Change<span className="visually-hidden"> the printer</span>
              </button>
            </dd>
          </div>
        </dl>
      )}
      {summary && guessedHeight && (
        <Notice
          tone="info"
          title={
            summary.gauge ? 'Print the gauge first, not the blocks.' : 'Measure your light first.'
          }
        >
          {`The blocks are made for a light ${lengthWords(summary.lightMm)} from the surface. ${
            summary.gauge
              ? 'The gauge in the kit tells how high yours is.'
              : 'The guide says how to measure yours.'
          } If it differs, type it under "Measure your lamp" and download again.`}
        </Notice>
      )}
      {placing?.no && placing.asked !== 'paper' && (
        <Notice tone="info" title={noPlacingTitle(placing.asked)}>
          {noPlacingText(placing.no)}
        </Notice>
      )}
      {summary && big && (
        <Notice
          tone="warn"
          title={`This is a big print. ${big.cost}`}
          choices={
            fix
              ? [
                  {
                    label: fix.label,
                    onClick: (): void => {
                      onSmaller(fix);
                    },
                  },
                ]
              : []
          }
        >
          {big.text}
        </Notice>
      )}
      {problems.length > 0 && (
        <Notice
          tone="warn"
          title={`${count(problems.length, 'block does', 'blocks do')} not fit the printer.`}
        >
          <ul className="kit-dialog__problems">
            {problems.slice(0, PROBLEMS_SHOWN).map((p) => (
              <li key={p.block}>{problemWords(p)}</li>
            ))}
            {more > 0 && <li>{`And ${String(more)} more.`}</li>}
          </ul>
        </Notice>
      )}
      {error !== null && (
        <Notice
          tone="error"
          title="The kit couldn't be made."
          choices={
            error.reload
              ? [
                  {
                    label: 'Reload the page',
                    onClick: (): void => {
                      globalThis.location.reload();
                    },
                  },
                ]
              : []
          }
        >
          {error.text}
        </Notice>
      )}
    </Dialog>
  );
}
