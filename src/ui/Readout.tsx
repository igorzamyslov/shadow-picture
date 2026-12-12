/**
 * The details behind the headline: a list of figures with their units, every one said in plain
 * words by `summary.ts`. The headline and the notes that need attention are the stage's
 * (`Stage.tsx`); this sits in the rail under "Details". The solver's diagnostics are not shown.
 */

import { type JSX } from 'react';
import { Disclosure } from './kit/Disclosure';
import { type Summary } from './summary';

export function Readout({ summary, stale }: { readonly summary: Summary; readonly stale: boolean }): JSX.Element {
  return (
    <Disclosure title="Details" summary="How close it is, sizes and what it takes to print">
      <dl className={`readout${stale ? ' readout--stale' : ''}`}>
        {summary.details.map((row) => (
          <div key={row.label} className="readout__row">
            <dt>{row.label}</dt>
            <dd>{row.value}</dd>
          </div>
        ))}
      </dl>
    </Disclosure>
  );
}
