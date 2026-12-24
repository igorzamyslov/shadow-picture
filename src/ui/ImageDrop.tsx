/**
 * A picture field. Empty: a dashed drop area with "Choose a file". Set: the picture as it was given
 * beside the black-and-white version the solver sees, so the threshold's effect is in sight, with
 * Change (and Remove, where the picture is optional). A drop here goes to this field; a drop
 * anywhere else on the page is the main picture (App). `data-drop` names the field, so the page's
 * drop message can say where a file held over it will go. A file that is not a picture says so.
 */

import { type DragEvent, type JSX, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { dragHasFiles, pictureFrom } from '../io/imageLoader';
import { Button } from './kit/Button';
import { Icon } from './kit/icons';

/** What a drop of anything but a picture says. */
export const NOT_A_PICTURE = "That isn't a picture. Use a PNG, JPEG, GIF or WebP file.";

export interface PictureView {
  readonly name: string;
  /** The picture as given, transparency kept. */
  readonly originalUrl: string;
  /** The picture has see-through parts: drawn on a chequered ground, where any colour shows. */
  readonly seeThrough: boolean;
  /** The mask the solver sees (threshold applied, inverted if asked). */
  readonly maskUrl: string;
}

export interface ImageDropProps {
  /** The field's name, read with every control ("Picture", "Silhouette"). */
  readonly label: string;
  /** What a drop here is used as; the page's drop message reads it. */
  readonly kind: 'picture' | 'silhouette';
  readonly hint: string;
  readonly picture: PictureView | null;
  readonly onFile: (file: File) => void;
  readonly onClear?: () => void;
  /** A file dropped here that is not a picture. */
  readonly onReject: (message: string) => void;
  /** A problem reading the last file, shown under the field. */
  readonly error?: string | null;
}

export function ImageDrop({
  label,
  kind,
  hint,
  picture,
  onFile,
  onClear,
  onReject,
  error,
}: ImageDropProps): JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [hovering, setHovering] = useState(false);
  const choose = (): void => inputRef.current?.click();

  const onDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    // This field's own drop: the page-wide one must not also take it.
    event.stopPropagation();
    setHovering(false);
    const file = pictureFrom(event.dataTransfer);
    if (file) onFile(file);
    else onReject(NOT_A_PICTURE);
  };
  const onDragOver = (event: DragEvent<HTMLDivElement>): void => {
    if (!dragHasFiles(event.dataTransfer)) return;
    event.preventDefault();
    setHovering(true);
  };
  const lower = label.toLowerCase();
  const clear = (): void => {
    if (!onClear) return;
    flushSync(onClear);
    // Remove goes with the picture: the keyboard moves to the button that takes a new one.
    rootRef.current?.querySelector<HTMLElement>('.pic__empty button')?.focus();
  };

  return (
    <div
      ref={rootRef}
      className="pic"
      data-drop={kind}
      data-hover={hovering ? 'true' : undefined}
      onDrop={onDrop}
      onDragOver={onDragOver}
      onDragLeave={(event): void => {
        // Moving onto a child is not leaving the field.
        const to = event.relatedTarget;
        if (!(to instanceof Node && event.currentTarget.contains(to))) setHovering(false);
      }}
    >
      {picture ? (
        <>
          <div className="pic__pair">
            <figure className="pic__thumb">
              <img
                src={picture.originalUrl}
                alt={`${label} as given`}
                data-see-through={picture.seeThrough ? 'true' : undefined}
              />
              <figcaption>As given</figcaption>
            </figure>
            <figure className="pic__thumb">
              <img
                src={picture.maskUrl}
                alt={`${label} in black and white, as the blocks will cast it`}
              />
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
              <Button variant="quiet" onClick={clear}>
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
