/**
 * The first visit's stage (the insert generator's "Let's build an insert for your game"): its own
 * h1, one line of what to do, a large drop area, and the examples as a row of tiles.
 */

import { type JSX, useEffect, useRef } from 'react';
import { ExampleThumb } from './ExampleThumb';
import { EXAMPLES, type Example } from './examples';
import { Button } from './kit/Button';
import { Icon } from './kit/icons';
import { KitButton } from './KitButton';

export interface EmptyStateProps {
  /** Ask for a picture. */
  readonly onChoose: () => void;
  readonly onExample: (example: Example) => void;
  /** Ask for a kit downloaded before, to go on with. */
  readonly onKit: () => void;
  /** A file that could not be read. */
  readonly error: string | null;
}

export function EmptyState({ onChoose, onExample, onKit, error }: EmptyStateProps): JSX.Element {
  const errorRef = useRef<HTMLParagraphElement | null>(null);
  // Under a long page on a phone, a sentence nobody sees is no answer.
  useEffect(() => {
    if (error !== null) errorRef.current?.scrollIntoView({ block: 'nearest' });
  }, [error]);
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
        <Button variant="primary" icon="upload" onClick={onChoose}>
          Choose a picture
        </Button>
        <KitButton onChoose={onKit} />
      </div>
      {error !== null && (
        <p ref={errorRef} className="k-field__error empty__error" role="alert">
          {error}
        </p>
      )}
      <h2 className="empty__examples-title">Or start from an example</h2>
      <p className="empty__examples-line">
        Where there are two pictures, the blocks form the small one and cast the large one.
      </p>
      <div className="empty__examples">
        {EXAMPLES.map((example) => (
          <button
            key={example.name}
            type="button"
            className="example"
            onClick={(): void => {
              onExample(example);
            }}
          >
            <ExampleThumb example={example} />
            <span className="example__name">{example.name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
