/**
 * Where the lamp goes in the silhouette while its place is fixed: the silhouette with the lamp
 * marked on it, a click to move it, and the same in two fields for the keyboard. It stands beside
 * the lamp's place in the picture, which is clicked in the view.
 */

import { type JSX, type MouseEvent } from 'react';
import { NumberField } from './Fields';
import { RANGES } from './fieldRules';
import { type Design } from './settings';
import { type SilhouetteSpot, silhouetteLampAt } from './silhouettePlace';

export interface SilhouetteSpotFieldProps {
  /** The silhouette in black and white. */
  readonly maskUrl: string;
  /** As typed or clicked. */
  readonly x: number;
  readonly y: number;
  readonly spot: SilhouetteSpot | null;
  readonly onChange: (patch: Partial<Design>) => void;
}

export function SilhouetteSpotField({
  maskUrl,
  x,
  y,
  spot,
  onChange,
}: SilhouetteSpotFieldProps): JSX.Element {
  const place = (event: MouseEvent<HTMLImageElement>): void => {
    const box = event.currentTarget.getBoundingClientRect();
    onChange(
      silhouetteLampAt({
        x: 100 * ((event.clientX - box.left) / box.width - 0.5),
        y: 100 * (0.5 - (event.clientY - box.top) / box.height),
      }),
    );
  };
  const at = spot?.at ?? { x, y };
  return (
    <div className="spot-field" role="group" aria-label="The lamp in the silhouette">
      <div className="spot">
        <img src={maskUrl} alt="The silhouette, with the lamp marked on it" onClick={place} />
        <span
          className="spot__lamp"
          aria-hidden="true"
          style={{ left: `${String(50 + at.x)}%`, top: `${String(50 - at.y)}%` }}
        />
      </div>
      <p className="opt-hint">
        Click the silhouette to move the lamp, or type where (0, 0 is the middle).{' '}
        <span role="status">
          {spot?.moved === true
            ? 'The bulb cannot hide where you put it, so the lamp stands at the nearest place where it can.'
            : ''}
        </span>
      </p>
      <div className="opt-grid">
        <NumberField
          label="Across the silhouette"
          unit="%"
          value={x}
          {...RANGES.silhouetteLampX}
          onCommit={(silhouetteLampX): void => {
            onChange({ silhouetteLampX });
          }}
        />
        <NumberField
          label="Up the silhouette"
          unit="%"
          value={y}
          {...RANGES.silhouetteLampY}
          onCommit={(silhouetteLampY): void => {
            onChange({ silhouetteLampY });
          }}
        />
      </div>
    </div>
  );
}
