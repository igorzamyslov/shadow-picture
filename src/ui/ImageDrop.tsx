/**
 * A picture field. Empty: a dashed drop area with "Choose a file". Set: the picture as it was given
 * beside the black-and-white version the solver sees, so the threshold's effect is in sight, with
 * Change (and Remove, where the picture is optional). A drop here goes to this field; a drop
 * anywhere else on the page is the main picture (App).
 */

import { type DragEvent, type JSX, useRef, useState } from 'react';
import { dragHasFiles, pictureFrom } from '../io/imageLoader';
import { Button } from './kit/Button';
import { Icon } from './kit/icons';

export interface PictureView {
  readonly name: string;
  /** The picture as given (transparency flattened). */
  readonly originalUrl: string;
  /** The mask the solver sees (threshold applied, inverted if asked). */
  readonly maskUrl: string;
}

export interface ImageDropProps {
  /** The field's name, read with every control ("Picture", "Silhouette"). */
  readonly label: string;
  readonly hint: string;
  readonly picture: PictureView | null;
  readonly onFile: (file: File) => void;
  readonly onClear?: () => void;
  /** A problem reading the last file, shown under the field. */
  readonly error?: string | null;
}

export function ImageDrop({ label, hint, picture, onFile, onClear, error }: ImageDropProps): JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null);
  const [hovering, setHovering] = useState(false);
  const choose = (): void => inputRef.current?.click();

  const onDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    // This field's own drop: the page-wide one must not also take it.
    event.stopPropagation();
    setHovering(false);
    const file = pictureFrom(event.dataTransfer);
    if (file) onFile(file);
  };
  const onDragOver = (event: DragEvent<HTMLDivElement>): void => {
    if (!dragHasFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    setHovering(true);
  };
  const lower = label.toLowerCase();

  return (
    <div
      className="pic"
      data-hover={hovering ? 'true' : undefined}
      onDrop={onDrop}
      onDragOver={onDragOver}
      onDragLeave={(): void => {
        setHovering(false);
      }}
    >
      {picture ? (
        <>
          <div className="pic__pair">
            <figure className="pic__thumb">
              <img src={picture.originalUrl} alt={`${label} as given`} />
              <figcaption>As given</figcaption>
            </figure>
            <figure className="pic__thumb">
              <img src={picture.maskUrl} alt={`${label} in black and white, as the blocks will cast it`} />
              <figcaption>As a shadow</figcaption>
            </figure>
          </div>
          <div className="pic__bar">
            <span className="pic__name ellipsis" title={picture.name}>
              {picture.name}
            </span>
            <Button variant="secondary" onClick={choose}>
              Change<span className="visually-hidden"> {lower}</span>
            </Button>
            {onClear && (
              <Button variant="quiet" onClick={onClear}>
                Remove<span className="visually-hidden"> {lower}</span>
              </Button>
            )}
          </div>
        </>
      ) : (
        <div className="pic__empty">
          <Icon name="upload" size={20} />
          <p className="pic__hint">{hint}</p>
          <Button variant="secondary" onClick={choose}>
            Choose a file<span className="visually-hidden"> for the {lower}</span>
          </Button>
        </div>
      )}
      {error && (
        <p className="k-field__error" role="alert">
          {error}
        </p>
      )}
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
          // Reset so the same file can be picked again.
          event.target.value = '';
        }}
      />
    </div>
  );
}
