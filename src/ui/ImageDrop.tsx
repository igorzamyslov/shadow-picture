/** A picture input: drop a file or click to pick one, with a thumbnail. */

import { type JSX, type DragEvent, useCallback, useRef, useState } from 'react';

export interface ImageDropProps {
  readonly label: string;
  readonly hint: string;
  readonly previewUrl: string | null;
  readonly onFile: (file: File) => void;
  readonly onClear?: () => void;
}

export function ImageDrop({ label, hint, previewUrl, onFile, onClear }: ImageDropProps): JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null);
  const [hovering, setHovering] = useState(false);

  const handleDrop = useCallback(
    (event: DragEvent<HTMLDivElement>): void => {
      event.preventDefault();
      setHovering(false);
      const file = event.dataTransfer.files[0];
      if (file) onFile(file);
    },
    [onFile],
  );

  const handleDragOver = useCallback((event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    setHovering(true);
  }, []);

  const handleDragLeave = useCallback((): void => {
    setHovering(false);
  }, []);

  return (
    <div className="image-drop">
      <div className="image-drop__label">
        <span>{label}</span>
        {previewUrl && onClear && (
          <button type="button" className="icon-btn" aria-label={`Clear ${label.toLowerCase()}`} onClick={onClear}>
            ×
          </button>
        )}
      </div>
      <div
        className={`image-drop__zone${hovering ? ' image-drop__zone--active' : ''}`}
        onDrop={handleDrop}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onClick={(): void => inputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(event): void => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            inputRef.current?.click();
          }
        }}
      >
        {previewUrl ? (
          <img src={previewUrl} alt={`${label} preview`} className="image-drop__preview" />
        ) : (
          <p className="image-drop__hint">{hint}</p>
        )}
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          onChange={(event): void => {
            const file = event.target.files?.[0];
            if (file) onFile(file);
            // Reset so the same file can be re-picked.
            event.target.value = '';
          }}
        />
      </div>
    </div>
  );
}
