/**
 * Where the lamp goes in an image while its place is fixed: the picture or the silhouette in black
 * and white with the lamp marked on it. A click moves the lamp, the marker can be dragged, and two
 * fields do the same for the keyboard. The one way to say it, used for both.
 */

import { type JSX, type PointerEvent, useRef, useState } from 'react';
import { type Vec2 } from '../core/types';
import { NumberField } from './Fields';
import { SPOT } from './fieldRules';
import { type LampSpot } from './lampSpots';
import { coarsePointer } from './pointer';

export interface SpotFieldProps {
  readonly kind: 'picture' | 'silhouette';
  /** The image in black and white. */
  readonly maskUrl: string;
  /** Where the lamp stands, in percent from the middle, y up; `moved` when that is not where it was put. */
  readonly spot: LampSpot;
  /** The nearest place to this one where the bulb can hide. */
  readonly snap: (asked: Vec2) => LampSpot;
  /** The image's size where that is settled: then a field takes a length as well. */
  readonly sizeMm?: { readonly width: number; readonly height: number };
  /** `field` is the one typed in; none for a click or a drag. */
  readonly onMove: (at: Vec2, field?: 'x' | 'y') => void;
}

/** Two places nearer than this, in percent, are the same one after rounding. */
const SAME = 0.1;
const inside = (v: number): number => Math.max(SPOT.min, Math.min(SPOT.max, v));
const tenth = (v: number): number => Math.round(10 * v) / 10;

export function SpotField({
  kind,
  maskUrl,
  spot,
  snap,
  sizeMm,
  onMove,
}: SpotFieldProps): JSX.Element {
  const imageRef = useRef<HTMLImageElement | null>(null);
  /** Under the finger, while the marker is dragged. */
  const [drag, setDrag] = useState<Vec2 | null>(null);
  /** Where the last place asked for had to go instead. */
  const [instead, setInstead] = useState<Vec2 | null>(null);
  const [coarse] = useState(coarsePointer);
  const { at } = spot;
  const moved =
    spot.moved || (instead !== null && Math.hypot(instead.x - at.x, instead.y - at.y) < SAME);

  const place = (asked: Vec2, field?: 'x' | 'y'): void => {
    const to = snap(asked);
    setInstead(to.moved ? to.at : null);
    onMove(to.at, field);
  };
  const pointed = (event: { readonly clientX: number; readonly clientY: number }): Vec2 | null => {
    const box = imageRef.current?.getBoundingClientRect();
    if (!box || box.width === 0 || box.height === 0) return null;
    return {
      x: tenth(inside(100 * ((event.clientX - box.left) / box.width - 0.5))),
      y: tenth(inside(100 * (0.5 - (event.clientY - box.top) / box.height))),
    };
  };
  const follow = (event: PointerEvent<HTMLSpanElement>): void => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) setDrag(pointed(event));
  };
  const shown = drag ?? at;
  return (
    <div className="spot-field" role="group" aria-label={`The lamp in the ${kind}`}>
      <div className="spot">
        <img
          ref={imageRef}
          src={maskUrl}
          alt={`The ${kind} in black and white, with the lamp marked on it`}
          draggable={false}
          onClick={(event): void => {
            const asked = pointed(event);
            if (asked) place(asked);
          }}
        />
        <span
          className="spot__lamp"
          aria-hidden="true"
          style={{ left: `${String(50 + shown.x)}%`, top: `${String(50 - shown.y)}%` }}
          onPointerDown={(event): void => {
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={follow}
          onPointerUp={(event): void => {
            const asked = pointed(event);
            setDrag(null);
            if (asked) place(asked);
          }}
          onPointerCancel={(): void => {
            setDrag(null);
          }}
        />
      </div>
      <p className="opt-hint">
        {`${coarse ? 'Tap' : 'Click'} the ${kind} or drag the lamp to move it, or type where. 0, 0 is the middle, and 50 is the edge.`}
        {sizeMm &&
          ' For a hole that is cut already, type its distance from the middle, like 40 mm.'}{' '}
        <span role="status">
          {moved
            ? 'The bulb cannot hide where you put it, so the lamp stands at the nearest place where it can.'
            : ''}
        </span>
      </p>
      <div className="opt-grid">
        <NumberField
          label={`Across the ${kind}`}
          unit="%"
          value={at.x}
          {...SPOT}
          {...(sizeMm ? { wholeMm: sizeMm.width } : {})}
          onCommit={(x): void => {
            place({ x, y: at.y }, 'x');
          }}
        />
        <NumberField
          label={`Up the ${kind}`}
          unit="%"
          value={at.y}
          {...SPOT}
          {...(sizeMm ? { wholeMm: sizeMm.height } : {})}
          onCommit={(y): void => {
            place({ x: at.x, y }, 'y');
          }}
        />
      </div>
    </div>
  );
}
