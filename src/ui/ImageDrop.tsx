/**
 * A picture field. Empty: a dashed drop area with "Choose a file". Set: the picture as it was given
 * beside the black-and-white version the solver sees, with Change (and Remove, where the picture is
 * optional), and under them how it is read: how much of it counts as dark, which the second
 * thumbnail follows while the slider moves, and which way round. A drop here goes to this field; a drop
 * anywhere else on the page is the main picture (App). `data-drop` names the field, so the page's
 * drop message can say where a file held over it will go. A file that is not a picture says so.
 */

import { type DragEvent, type JSX, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { dragHasFiles, pictureFrom } from '../io/imageLoader';
import { BackTo, CheckRow, Slider } from './Fields';
import { THRESHOLD } from './fieldRules';
import { Button } from './kit/Button';
import { Icon } from './kit/icons';
import { type Look } from './prepare';
import { kitFrom } from './project';
import { percent } from './words';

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
  readonly look: Look;
  /** The threshold in use, whoever chose it. */
  readonly threshold: number;
  /** There are empty margins that are cut off, or would be. */
  readonly hasMargins: boolean;
}

export interface ImageDropProps {
  /** The field's name, read with every control ("Picture", "Silhouette"). */
  readonly label: string;
  /** What a drop here is used as; the page's drop message reads it. */
  readonly kind: 'picture' | 'silhouette';
  readonly hint: string;
  readonly picture: PictureView | null;
  readonly onFile: (file: File) => void;
  readonly onLook: (look: Look) => void;
  readonly onInvert: (invert: boolean) => void;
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
  onLook,
  onInvert,
  onClear,
  onReject,
  error,
}: ImageDropProps): JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [hovering, setHovering] = useState(false);
  /** The threshold under the finger, while the slider moves. */
  const [preview, setPreview] = useState<number | null>(null);
  const choose = (): void => inputRef.current?.click();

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
                src={preview === null ? picture.maskUrl : picture.maskUrlAt(preview)}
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
          <div className="k-field">
            <Slider
              label="What counts as dark"
              value={picture.threshold}
              {...THRESHOLD}
              step={1}
              ends={['less', 'more']}
              format={(v): string =>
                picture.look.threshold === 'auto' && preview === null
                  ? 'Automatic'
                  : percent(v / THRESHOLD.max)
              }
              onPreview={setPreview}
              onCommit={(threshold): void => {
                onLook({ ...picture.look, threshold });
              }}
            />
            {picture.look.threshold !== 'auto' && (
              <BackTo
                words="automatic"
                name={`what counts as dark in the ${lower}`}
                onBack={(): void => {
                  onLook({ ...picture.look, threshold: 'auto' });
                }}
              />
            )}
          </div>
          <div className="pic__checks">
            <CheckRow
              label={`Invert the ${lower}`}
              checked={picture.look.invert}
              onChange={onInvert}
            />
            {picture.hasMargins && (
              <CheckRow
                label={`Keep the ${lower}'s own margins`}
                checked={picture.look.keepMargins}
                onChange={(keepMargins): void => {
                  onLook({ ...picture.look, keepMargins });
                }}
              />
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
