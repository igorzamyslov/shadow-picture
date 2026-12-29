/**
 * How a picture is read, under More options: how much of it counts as dark and which way round. The
 * app finds both, and a photo whose tones are close or a light shape on a dark ground can need a
 * hand. What the blocks will cast is shown beside the slider and follows it.
 */

import { type JSX, useState } from 'react';
import { BackTo, CheckRow, Slider } from './Fields';
import { THRESHOLD, thresholdId } from './fieldRules';
import { type PictureView } from './ImageDrop';
import { type Look } from './prepare';
import { percent } from './words';

export interface PictureLookProps {
  readonly kind: 'picture' | 'silhouette';
  readonly picture: PictureView;
  readonly onLook: (look: Look) => void;
  readonly onInvert: (invert: boolean) => void;
}

export function PictureLook({ kind, picture, onLook, onInvert }: PictureLookProps): JSX.Element {
  /** The threshold under the finger, while the slider moves. */
  const [preview, setPreview] = useState<number | null>(null);
  const { look } = picture;
  const own = look.threshold !== 'auto';
  return (
    <>
      <figure className="pic__thumb">
        <img
          src={preview === null ? picture.maskUrl : picture.maskUrlAt(preview)}
          alt={`The ${kind} in black and white, at this setting`}
        />
      </figure>
      <div className="k-field">
        <Slider
          id={thresholdId(kind)}
          label="What counts as dark"
          value={picture.threshold}
          {...THRESHOLD}
          step={1}
          ends={['less', 'more']}
          changed={own}
          format={(v): string =>
            !own && preview === null ? 'Automatic' : percent(v / THRESHOLD.max)
          }
          onPreview={setPreview}
          onCommit={(threshold): void => {
            onLook({ ...look, threshold });
          }}
        />
        {own && (
          <BackTo
            words="automatic"
            name={`what counts as dark in the ${kind}`}
            onBack={(): void => {
              onLook({ ...look, threshold: 'auto' });
            }}
          />
        )}
      </div>
      <CheckRow label={`Invert the ${kind}`} checked={look.invert} onChange={onInvert} />
    </>
  );
}
