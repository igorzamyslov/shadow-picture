/**
 * A picture field. Set: the picture as it was given beside the black-and-white version the solver
 * sees, with its name and Change (and Remove, where the picture is optional). Not set: one button to
 * add it. A drop here goes to this field; a drop anywhere else on the page is the main picture
 * (App). `data-drop` names the field, so the page's drop message can say where a file held over it
 * will go. A file that is not a picture says so.
 */

import { type DragEvent, type JSX, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { dragHasFiles, pictureFrom } from '../io/imageLoader';
import { Button } from './kit/Button';
import { type Look } from './prepare';
import { kitFrom } from './project';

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
  /** The same at another threshold. */
  readonly maskUrlAt: (threshold: number) => string;
  /** One colour all over: there is nothing to choose about how it is read. */
  readonly blank: boolean;
  readonly look: Look;
  /** The threshold in use, whoever chose it. */
  readonly threshold: number;
}

export interface ImageDropProps {
  /** The field's name, read with every control ("Picture", "Silhouette"). */
  readonly label: string;
  /** What a drop here is used as; the page's drop message reads it. */
  readonly kind: 'picture' | 'silhouette';
  readonly picture: PictureView | null;
  /** Ask for a file. */
  readonly onChoose: () => void;
  readonly onFile: (file: File) => void;
  readonly onClear?: () => void;
  /** A file dropped here that is not a picture. */
  readonly onReject: (message: string) => void;
}

export function ImageDrop({
  label,
  kind,
  picture,
  onChoose,
  onFile,
  onClear,
  onReject,
}: ImageDropProps): JSX.Element {
  const rootRef = useRef<HTMLDivElement>(null);
  const [hovering, setHovering] = useState(false);

  const onDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    setHovering(false);
    // A kit is opened wherever it is dropped: the page takes it.
    if (kitFrom(event.dataTransfer)) return;
    // This field's own drop: the page-wide one must not also take it.
    event.stopPropagation();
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
            <Button
              variant="secondary"
              title={
                kind === 'picture' ? 'Another picture, or a kit you downloaded here' : undefined
              }
              onClick={onChoose}
            >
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
          <Button variant="secondary" icon="image" onClick={onChoose}>
            Add a {lower}
          </Button>
          <p className="opt-hint">
            A second picture for the blocks themselves to form, seen with the lamp off.
          </p>
        </div>
      )}
    </div>
  );
}
