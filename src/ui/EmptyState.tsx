/**
 * The first visit's stage (the insert generator's "Let's build an insert for your game"): its own
 * h1, one line of what to do, a large drop area, and the two examples as tiles.
 */

import { type JSX, useMemo, useRef } from 'react';
import { rasterToDataUrl } from '../io/imageLoader';
import { Button } from './kit/Button';
import { Icon } from './kit/icons';
import { KitButton } from './KitButton';
import { THUMB_PX } from './picture';
import { headExample, heartExample } from './pictures';

export interface EmptyStateProps {
  readonly onFile: (file: File) => void;
  readonly onExample: (withSilhouette: boolean) => void;
  /** A kit downloaded before, to go on with. */
  readonly onKit: (file: File) => void;
  /** A file that could not be read. */
  readonly error: string | null;
}

export function EmptyState({ onFile, onExample, onKit, error }: EmptyStateProps): JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null);
  const thumbs = useMemo(
    () => ({
      head: rasterToDataUrl(headExample(), THUMB_PX),
      heart: rasterToDataUrl(heartExample(), THUMB_PX),
    }),
    [],
  );
  return (
    <div className="empty">
      <h1 className="empty__title">Make a picture out of shadow</h1>
      <p className="empty__lead">
        Give it a dark shape on a light ground. You get blocks to print and glue round a lamp; lit,
        they cast your picture.
      </p>
      <div className="empty__drop">
        <Icon name="image" size={28} />
        <p className="empty__drop-text">Drop a picture anywhere, or paste one</p>
        <Button variant="primary" icon="upload" onClick={(): void => inputRef.current?.click()}>
          Choose a picture
        </Button>
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          hidden
          tabIndex={-1}
          aria-hidden="true"
          onChange={(event): void => {
            const file = event.target.files?.[0];
            if (file) onFile(file);
            event.target.value = '';
          }}
        />
        <KitButton onKit={onKit} />
      </div>
      {error && (
        <p className="k-field__error empty__error" role="alert">
          {error}
        </p>
      )}
      <h2 className="empty__examples-title">Or start from an example</h2>
      <div className="empty__examples">
        <button
          type="button"
          className="example"
          onClick={(): void => {
            onExample(false);
          }}
        >
          <span className="example__pics">
            <img src={thumbs.head} alt="" />
          </span>
          <span className="example__text">
            <span className="example__name">Head</span>
            <span className="example__line">A profile as scattered blocks</span>
          </span>
        </button>
        <button
          type="button"
          className="example"
          onClick={(): void => {
            onExample(true);
          }}
        >
          <span className="example__pics">
            <img src={thumbs.head} alt="" />
            <img src={thumbs.heart} alt="" />
          </span>
          <span className="example__text">
            <span className="example__name">Head and heart</span>
            <span className="example__line">The blocks form a heart; lit, they cast the head</span>
          </span>
        </button>
      </div>
    </div>
  );
}
