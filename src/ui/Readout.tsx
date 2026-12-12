/**
 * The details behind the headline: a list of figures with their units, then the solver's own notes
 * (lamp position, penumbra) for anyone who wants them. The headline and the notes that need
 * attention are the stage's (`Stage.tsx`); this sits in the rail under "Details".
 */

import { type JSX } from 'react';
import { Disclosure } from './kit/Disclosure';
import { type Summary } from './summary';

export function Readout({ summary, stale }: { readonly summary: Summary; readonly stale: boolean }): JSX.Element {
  return (
    <Disclosure title="Details" summary="Accuracy, sizes and filament">
      <dl className={`readout${stale ? ' readout--stale' : ''}`}>
        {summary.details.map((row) => (
          <div key={row.label} className="readout__row">
            <dt>{row.label}</dt>
            <dd>{row.value}</dd>
          </div>
        ))}
      </dl>
      {summary.solverNotes.length > 0 && (
        <div className="readout__notes">
          <h3 className="rail-subhead">From the solver</h3>
          <ul>
            {summary.solverNotes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </div>
      )}
    </Disclosure>
  );
}
