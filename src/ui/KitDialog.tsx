/**
 * The Download dialog (the insert generator's "Ready to print"): what the kit will hold, what in it
 * cannot be printed, and the one button that saves it. No print time: that depends on the printer.
 */

import { type JSX, useEffect, useId, useRef } from 'react';
import { type BlockTooBig, type KitProblem, type KitSummary } from '../export/index';
import { Button, IconButton } from './kit/Button';
import { Dialog } from './kit/Dialog';
import { Notice } from './kit/Notice';
import { type BigPrint } from './summary';
import { PAPER_NAMES, count, weight } from './words';

export interface KitDialogProps {
  /** Null while it is being counted. */
  readonly summary: KitSummary | null;
  /** Said when it takes a lot of plastic. */
  readonly big: BigPrint | null;
  readonly onSmallestCluster: () => void;
  readonly saving: boolean;
  /** Why it could not be made, in the error's own words. */
  readonly error: string | null;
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
  onSmallestCluster,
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
  const rows: readonly (readonly [string, string])[] = summary
    ? [
        ['Blocks', String(summary.blocks)],
        ['Print plates', `${String(summary.plates)}, for a printer of ${size(summary.bedMm)}`],
        ['Filament', `about ${weight(summary.filamentGrams)}`],
        [
          'Template to place them by',
          `${count(summary.templatePages, 'page')}, ${PAPER_NAMES[summary.paper]}`,
        ],
      ]
    : [];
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
    <Dialog labelledBy={titleId} onClose={onClose}>
      <div className="kit-dialog__head">
        <h1 id={titleId} ref={titleRef} className="kit-dialog__title" tabIndex={-1}>
          {problems.length > 0 || error !== null ? 'Your kit' : 'Ready to print'}
        </h1>
        <IconButton icon="close" label="Close" onClick={onClose} />
      </div>
      {summary && (
        <dl className="kit-dialog__rows">
          {rows.map(([label, value]) => (
            <div key={label} className="kit-dialog__row">
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {summary && big && (
        <Notice
          tone="info"
          title={big.title}
          secondary={
            big.smaller
              ? { label: 'Use the smallest cluster', onClick: onSmallestCluster }
              : undefined
          }
        >
          {big.text}
        </Notice>
      )}
      {problems.length > 0 && (
        <div className="k-notice" data-tone="warn">
          <div className="k-notice__text">
            <strong>
              {count(problems.length, 'block does', 'blocks do')} not fit the printer.
            </strong>
            <ul className="kit-dialog__problems">
              {problems.slice(0, PROBLEMS_SHOWN).map((p) => (
                <li key={p.block}>{problemWords(p)}</li>
              ))}
              {more > 0 && <li>{`And ${String(more)} more.`}</li>}
            </ul>
          </div>
        </div>
      )}
      {error !== null && (
        <div className="k-notice" data-tone="error" role="alert">
          <p className="k-notice__text">
            <strong>{"The kit couldn't be made."}</strong> {error}
          </p>
        </div>
      )}
      <Button variant="primary" icon="download" wide blockedReason={blocked} onClick={onDownload}>
        {saving ? 'Preparing…' : error !== null ? 'Try again' : 'Download the kit'}
      </Button>
    </Dialog>
  );
}
